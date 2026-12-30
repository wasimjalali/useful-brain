// The app's engine: the speech model in a worker on this computer. One for the whole page, so a download outlives the
// composer that started it. The sound goes from the microphone to the worker and nowhere else.
import { DICTATION_MODEL_BYTES } from "@/lib/dictation/model";

import { capture, RATE } from "./capture";
import type { FromWorker, ToWorker } from "./dictation.worker";
import {
  DictationFailed,
  type DictationEngine,
  type Listening,
  type ListeningEvents,
  type ModelState,
  type ModelStatus,
} from "./engine";
import { finishTimeout, LOAD_LIMIT_MS, timeLeft } from "./rules";

/** The part of a Worker this uses (a fake one in the tests). */
export interface WorkerLike {
  onmessage: ((e: MessageEvent<FromWorker>) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
  postMessage(message: ToWorker, transfer?: Transferable[]): void;
  terminate(): void;
}

export interface DeviceEngineDeps {
  startWorker: () => WorkerLike;
  capture: typeof capture;
  now: () => number;
}

const DEPS: DeviceEngineDeps = {
  startWorker: () =>
    new Worker(new URL("./dictation.worker.ts", import.meta.url), { type: "module", name: "dictation" }),
  capture,
  now: () => performance.now(),
};

/** The download rate is smoothed over about this long. */
const RATE_MS = 1000;
/** The loaded model holds about 700 MB. It goes when nobody has used it for this long, sooner in a tab at the back. */
const IDLE_MS = 5 * 60_000;
const HIDDEN_MS = 60_000;
/** A pause is transcribed ahead of Finish only when that takes under this long: the model does one clip at a time. */
const AHEAD_MS = 800;
/** How long a second of sound takes the model, until a clip has been timed: on four threads, and on one. */
const COST_THREADS = 0.15;
const COST_ONE = 0.4;

const why = (error: DictationFailed): ModelState =>
  error.fault === "unable" ? "unable" : error.fault === "damaged" ? "none" : "failed";

export function makeDeviceEngine(deps: DeviceEngineDeps = DEPS): DictationEngine {
  let worker: WorkerLike | null = null;
  let status: ModelStatus = { state: "none", share: 0, left: "" };
  const listeners = new Set<() => void>();
  let checked: Promise<void> | null = null;
  /** The question to the worker that `checked` waits for, until it's answered. */
  let asked: { done: () => void; failed: (e: Error) => void } | null = null;
  let loaded: { promise: Promise<void>; done: () => void; failed: (e: Error) => void; here: boolean } | null = null;
  const texts = new Map<number, { done: (text: string) => void; failed: (e: Error) => void; seconds: number }>();
  let nextId = 0;
  let secondsWaiting = 0;
  let cost: number | null = null;
  let talking = 0;
  let idle: ReturnType<typeof setTimeout> | undefined;
  let rate = 0;
  let last = { at: 0, bytes: 0 };

  const set = (change: Partial<ModelStatus>) => {
    status = { ...status, ...change };
    for (const changed of listeners) changed();
  };
  const post = (message: ToWorker, transfer?: Transferable[]) => {
    if (!worker) {
      worker = deps.startWorker();
      worker.onmessage = ({ data }) => hear(data);
      worker.onerror = (e) => end(new DictationFailed("stopped", e.message || "The dictation worker failed."));
    }
    worker.postMessage(message, transfer);
    rest();
  };
  /** Ends the worker, and fails what was waiting on it. What needs one next starts a fresh one. */
  const retire = (error: Error) => {
    if (worker) worker.onmessage = worker.onerror = null;
    worker?.terminate();
    worker = null;
    clearTimeout(idle);
    loaded?.failed(error);
    loaded = null;
    for (const waiting of texts.values()) waiting.failed(error);
    texts.clear();
    if (asked) {
      asked.failed(error);
      asked = checked = null;
    }
  };
  const end = (error: Error) => {
    retire(error);
    if (status.state === "down" || status.state === "open") set({ state: "failed" });
  };

  // ---------- letting go of the memory ----------

  const busy = () =>
    talking > 0 ||
    texts.size > 0 ||
    asked !== null ||
    (loaded !== null && !loaded.here) ||
    status.state === "down" ||
    status.state === "open";
  /** Starts the wait after which the worker, and the model in it, goes. It comes back when it's needed. */
  function rest(): void {
    clearTimeout(idle);
    idle = setTimeout(
      () => {
        if (busy()) rest();
        else retire(new Error("The dictation model was put away."));
      },
      typeof document !== "undefined" && document.hidden ? HIDDEN_MS : IDLE_MS,
    );
  }
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
      if (worker) rest();
    });
  }

  // ---------- the model ----------

  const measure = (bytes: number) => {
    const at = deps.now();
    const ms = at - last.at;
    if (ms <= 0) return;
    const fresh = Math.max(0, ((bytes - last.bytes) / ms) * 1000);
    rate = rate === 0 ? fresh : rate + (fresh - rate) * Math.min(1, ms / RATE_MS);
    last = { at, bytes };
  };

  function hear(message: FromWorker): void {
    switch (message.type) {
      case "checked":
        set({ state: message.ready ? "ready" : "none", share: message.bytes / DICTATION_MODEL_BYTES });
        asked?.done();
        asked = null;
        return;
      case "check-failed":
        end(new Error(message.error));
        return;
      case "bytes":
        if (status.state !== "down") return; // Sent before the worker heard Cancel.
        measure(message.bytes);
        set({
          share: message.bytes / DICTATION_MODEL_BYTES,
          left: timeLeft(DICTATION_MODEL_BYTES - message.bytes, rate),
        });
        return;
      case "downloaded":
        if (status.state !== "down") return;
        set({ state: "open", share: 1 });
        // Cancelled while it loaded: the answer isn't theirs any more.
        void load().then(
          () => status.state === "open" && set({ state: "ready" }),
          () => status.state === "open" && set({ state: "failed" }),
        );
        return;
      case "stopped": {
        const { reason } = message;
        // They cancelled, then asked again while the files were still going.
        const again = reason === "removed" && status.state === "down";
        if (again) set({ share: 0 });
        else if (reason === "removed") set({ state: "none", share: 0 });
        else
          set({
            state:
              reason === "space" ? "full" : reason === "paused" ? "offline" : reason === "unable" ? "unable" : "failed",
          });
        // A runtime that failed to start once never does in the same worker.
        retire(new Error("The dictation download stopped."));
        // The connection came back while the worker was still stopping.
        if (again || (reason === "paused" && navigator.onLine)) begin();
        return;
      }
      case "loaded":
        if (loaded) loaded.here = true;
        loaded?.done();
        return;
      case "load-failed": {
        const error = new DictationFailed(message.fault, message.error);
        // Damaged files are gone by now. No memory, or no connection, may be over by the next try.
        if (error.fault === "damaged" || error.fault === "unable" || status.state === "open") {
          set({ state: why(error), ...(error.fault === "damaged" && { share: 0 }) });
        }
        retire(error);
        return;
      }
      case "text":
      case "text-failed": {
        const waiting = texts.get(message.id);
        texts.delete(message.id);
        if (message.type === "text") {
          if (waiting) cost = message.ms / 1000 / waiting.seconds;
          waiting?.done(message.text);
          return;
        }
        // A runtime that crashed or ran out of memory never recovers. The next clip starts a fresh one.
        const error = new DictationFailed(message.fault, message.error);
        waiting?.failed(error);
        retire(error);
      }
    }
  }

  function load(): Promise<void> {
    if (!loaded) {
      let done!: () => void;
      let failed!: (e: Error) => void;
      const promise = new Promise<void>((resolve, reject) => {
        done = resolve;
        failed = reject;
      });
      promise.catch(() => {}); // Whoever waits hears it; a failure nobody waits for yet is asked for again.
      loaded = { promise, done, failed, here: false };
      post({ type: "load" });
    }
    return loaded.promise;
  }

  function begin(): void {
    if (!navigator.onLine) {
      set({ state: "offline" });
      return;
    }
    rate = 0;
    last = { at: deps.now(), bytes: status.share * DICTATION_MODEL_BYTES };
    set({ state: "down", left: timeLeft(DICTATION_MODEL_BYTES - last.bytes, 0) });
    post({ type: "download" });
  }
  if (typeof window !== "undefined") {
    window.addEventListener("offline", () => {
      if (status.state === "down") post({ type: "pause" });
    });
    window.addEventListener("online", () => {
      if (status.state === "offline") begin();
    });
  }

  // ---------- the text ----------

  const transcribe = (audio: Float32Array<ArrayBuffer>): Promise<string> => {
    const id = nextId;
    nextId += 1;
    const seconds = audio.length / RATE;
    const text = new Promise<string>((done, failed) => texts.set(id, { done, failed, seconds }));
    secondsWaiting += seconds;
    // `finish` reads it, failure and all; a cancelled recording never does.
    const settled = () => {
      secondsWaiting -= seconds;
    };
    text.then(settled, settled);
    void load(); // Already here, unless its worker has gone since.
    post({ type: "transcribe", id, audio }, [audio.buffer]);
    return text;
  };
  /** `work`, or its failure once `ms` have passed: the worker is stuck then, so it goes. */
  const within = async <T>(ms: number, fault: "loading" | "slow", work: Promise<T>): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        const error = new DictationFailed(fault, "The dictation model took too long.");
        reject(error);
        end(error);
      }, ms);
    });
    try {
      return await Promise.race([work, late]);
    } finally {
      clearTimeout(timer);
    }
  };
  /** Whether a pause is worth transcribing before Finish: nothing else waits, and it's done before anyone could notice. */
  const worthAhead = (seconds: number): boolean => {
    const each = cost ?? (globalThis.crossOriginIsolated ? COST_THREADS : COST_ONE);
    return loaded?.here === true && texts.size === 0 && seconds * each * 1000 < AHEAD_MS;
  };

  return {
    ready() {
      if (!checked) {
        checked = new Promise<void>((done, failed) => {
          asked = { done, failed };
        });
        post({ type: "check" });
      }
      return checked;
    },
    warm() {
      if (status.state === "ready") void load();
    },
    status: () => status,
    subscribe(changed) {
      listeners.add(changed);
      return () => {
        listeners.delete(changed);
      };
    },
    download() {
      // Without this the browser may delete the files when the disk fills up. It may say no; the model still works.
      void navigator.storage.persist().catch(() => false);
      begin();
    },
    cancelDownload() {
      // At once: what the worker said before it reads this no longer counts.
      set({ state: "none", share: 0 });
      post({ type: "remove" });
    },
    async listen({ onEnd, onFail }: ListeningEvents): Promise<Listening> {
      const pieces: Promise<string>[] = [];
      let ahead: Promise<string> | null = null;
      const sound = await deps.capture({
        onPiece(audio, sameAsPause) {
          pieces.push(sameAsPause && ahead ? ahead : transcribe(audio));
          ahead = null;
        },
        onPause(audio) {
          ahead = worthAhead(audio.length / RATE) ? transcribe(audio) : null;
        },
        onEnd,
      });
      talking += 1;
      let over = false;
      const stopped = () => {
        if (!over) talking -= 1;
        over = true;
        if (worker) rest();
      };
      // The model loads while they talk. If it can't load, they hear it now and not after a minute.
      load().catch((error: unknown) => {
        if (!over) onFail(error);
      });
      return {
        level: sound.level,
        cancel() {
          stopped();
          sound.drop();
        },
        async finish() {
          stopped();
          await sound.stop();
          if (pieces.length === 0) return "";
          const said = Promise.all(pieces);
          // Pieces fail with the model, so `said` settles in time when there's no load to wait for.
          await within(LOAD_LIMIT_MS, "loading", Promise.race([said, ...(loaded ? [loaded.promise] : [])]));
          const texts = await within(finishTimeout(secondsWaiting), "slow", said);
          return texts.filter((t) => t !== "").join(" ");
        },
      };
    },
  };
}
