// The tests' engine: a real microphone question, then a scripted voice, one text and a scripted download. The app never
// uses it: only the tests and /design-check/dictation, a page a production build doesn't have.
import { capture } from "./capture";
import { DictationFailed, type DictationEngine, type EngineFault, type ModelStatus } from "./engine";
import { closeMicrophone, openMicrophone } from "./microphone";

export interface DictationScript {
  /** `none` starts at the first-use question. */
  model?: "ready" | "none" | "unable";
  /** How long the download takes. */
  downloadMs?: number;
  /** How long the model takes to load after that. */
  loadMs?: number;
  /** How long the text takes after Finish. */
  finishMs?: number;
  /** What was said. */
  text?: string;
  /** Finish fails with this. "error" is one without a name. */
  fails?: EngineFault | "error";
  /** The model can't load, told this long after the press. */
  loadFails?: { afterMs: number; fault: EngineFault };
  /** A microphone that hears nothing. */
  silent?: boolean;
  /** Records with the app's own recorder (capture.ts), and gives the text only if a sound came through it. */
  recorder?: boolean;
  /** Stops the download at this share, once. `none`: the files turned out damaged, and are gone. */
  stopAt?: { share: number; as: "failed" | "full" | "unable" | "none" };
}

declare global {
  interface Window {
    /** What a test asks of it, set before the page loads. */
    __dictation?: DictationScript;
  }
}

const TEXT = "What does section seven point three b of the data retention policy say?";
const TICK_MS = 50;
/** The voice starts this long after the press, as a person does. */
const VOICE_AFTER_MS = 700;

export function makeScriptedEngine(script: DictationScript = window.__dictation ?? {}): DictationEngine {
  let status: ModelStatus = { state: script.model ?? "ready", share: 0, left: "" };
  const listeners = new Set<() => void>();
  const set = (change: Partial<ModelStatus>) => {
    status = { ...status, ...change };
    for (const changed of listeners) changed();
  };
  let stopAt = script.stopAt;
  let timer: ReturnType<typeof setInterval> | undefined;

  const run = () => {
    clearInterval(timer);
    if (!navigator.onLine) {
      set({ state: "offline" });
      return;
    }
    set({ state: "down", left: "about 10 seconds left" });
    timer = setInterval(() => {
      const share = Math.min(1, status.share + TICK_MS / (script.downloadMs ?? 2000));
      if (stopAt && share >= stopAt.share) {
        clearInterval(timer);
        set({ state: stopAt.as, share: stopAt.as === "none" ? 0 : stopAt.share });
        stopAt = undefined;
      } else if (share < 1) set({ share });
      else {
        clearInterval(timer);
        set({ state: "open", share: 1 });
        setTimeout(() => {
          if (status.state === "open") set({ state: "ready" });
        }, script.loadMs ?? 300);
      }
    }, TICK_MS);
  };
  window.addEventListener("offline", () => {
    if (status.state !== "down") return;
    clearInterval(timer);
    set({ state: "offline" });
  });
  window.addEventListener("online", () => {
    if (status.state === "offline") run();
  });

  return {
    ready: async () => {},
    warm: () => {},
    status: () => status,
    subscribe(changed) {
      listeners.add(changed);
      return () => {
        listeners.delete(changed);
      };
    },
    download: run,
    cancelDownload() {
      clearInterval(timer);
      set({ state: "none", share: 0 });
    },
    async listen({ onEnd, onFail }) {
      if (script.recorder) {
        let heard = false;
        const onPiece = () => {
          heard = true;
        };
        const sound = await capture({ onPiece, onPause() {}, onEnd });
        return {
          level: sound.level,
          cancel: sound.drop,
          async finish() {
            await sound.stop();
            return heard ? (script.text ?? TEXT) : "";
          },
        };
      }
      const stream = await openMicrophone();
      for (const track of stream.getTracks()) track.onended = onEnd;
      const from = performance.now();
      let failing: ReturnType<typeof setTimeout> | undefined;
      if (script.loadFails) {
        const { afterMs, fault } = script.loadFails;
        failing = setTimeout(() => onFail(new DictationFailed(fault, "scripted")), afterMs);
      }
      const close = () => {
        clearTimeout(failing);
        closeMicrophone(stream);
      };
      return {
        level() {
          const t = performance.now() - from - VOICE_AFTER_MS;
          return script.silent || t < 0
            ? 0
            : 0.35 + 0.5 * Math.abs(Math.sin(t / 130)) * Math.abs(Math.sin(t / 470 + 1));
        },
        cancel: close,
        async finish() {
          close();
          await new Promise((resolve) => setTimeout(resolve, script.finishMs ?? 200));
          if (script.fails === "error") throw new Error("scripted failure");
          if (script.fails) throw new DictationFailed(script.fails, "scripted failure");
          return script.silent ? "" : (script.text ?? TEXT);
        },
      };
    },
  };
}
