// The app's engine, with a worker and a microphone that do what a test says.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DICTATION_MODEL_BYTES } from "@/lib/dictation/model";
import type { Capture, CaptureEvents } from "./capture";
import { makeDeviceEngine, type WorkerLike } from "./device-engine";
import type { FromWorker, ToWorker } from "./dictation.worker";

class FakeWorker implements WorkerLike {
  onmessage: WorkerLike["onmessage"] = null;
  onerror: WorkerLike["onerror"] = null;
  heard: ToWorker[] = [];
  ended = false;
  postMessage(message: ToWorker) {
    this.heard.push(message);
  }
  terminate() {
    this.ended = true;
  }
  say(message: FromWorker) {
    this.onmessage?.({ data: message } as MessageEvent<FromWorker>);
  }
  get last() {
    return this.heard.at(-1);
  }
}
const second = () => new Float32Array(16_000);
const quiet = { onEnd: () => {}, onFail: () => {} };

function setUp() {
  const workers: FakeWorker[] = [];
  let events: CaptureEvents | null = null;
  const sound: Capture = { level: () => 0.5, stop: vi.fn(async () => {}), drop: vi.fn() };
  let at = 0;
  const engine = makeDeviceEngine({
    startWorker: () => {
      const w = new FakeWorker();
      workers.push(w);
      return w;
    },
    capture: async (e) => {
      events = e;
      return sound;
    },
    now: () => at,
  });
  return {
    engine,
    sound,
    workers,
    worker: () => workers.at(-1)!,
    talk: (audio = second(), sameAsPause = false) => events!.onPiece(audio, sameAsPause),
    pause: (audio = second()) => events!.onPause(audio),
    pass: (ms: number) => {
      at += ms;
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("navigator", { onLine: true, storage: { persist: async () => true } });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the download", () => {
  it("asks the computer first, then says how it goes", async () => {
    const t = setUp();
    const ready = t.engine.ready();
    expect(t.worker().last).toEqual({ type: "check" });
    t.worker().say({ type: "checked", ready: false, bytes: 0 });
    await ready;
    expect(t.engine.status().state).toBe("none");

    t.engine.download();
    expect(t.worker().last).toEqual({ type: "download" });
    t.pass(1000);
    t.worker().say({ type: "bytes", bytes: DICTATION_MODEL_BYTES / 4 });
    expect(t.engine.status()).toEqual({ state: "down", share: 0.25, left: "a few seconds left" });

    t.worker().say({ type: "downloaded" });
    expect(t.engine.status().state).toBe("open");
    expect(t.worker().last).toEqual({ type: "load" });
    t.worker().say({ type: "loaded" });
    await vi.waitFor(() => expect(t.engine.status().state).toBe("ready"));
  });
  it("says why it stopped, and keeps the share it got to", () => {
    const t = setUp();
    t.engine.download();
    t.worker().say({ type: "bytes", bytes: DICTATION_MODEL_BYTES / 2 });
    t.worker().say({ type: "stopped", reason: "server" });
    expect(t.engine.status()).toMatchObject({ state: "failed", share: 0.5 });
    t.engine.download();
    expect(t.engine.status()).toMatchObject({ state: "down", share: 0.5 });
    t.worker().say({ type: "stopped", reason: "space" });
    expect(t.engine.status().state).toBe("full");
    t.engine.download();
    t.worker().say({ type: "stopped", reason: "unable" });
    expect(t.engine.status().state).toBe("unable");
    t.engine.cancelDownload();
    t.worker().say({ type: "stopped", reason: "removed" });
    expect(t.engine.status()).toMatchObject({ state: "none", share: 0 });
  });
  it("stays cancelled when the model finishes loading after Cancel", async () => {
    const t = setUp();
    t.engine.download();
    t.worker().say({ type: "downloaded" });
    t.engine.cancelDownload();
    t.worker().say({ type: "stopped", reason: "removed" });
    expect(t.worker().ended).toBe(true);
    t.worker().say({ type: "loaded" });
    await vi.advanceTimersByTimeAsync(0);
    expect(t.engine.status().state).toBe("none");
  });
  it("is cancelled at once, whatever the worker sent before it heard so", async () => {
    const t = setUp();
    t.engine.download();
    t.worker().say({ type: "downloaded" });
    t.engine.cancelDownload();
    expect(t.engine.status()).toMatchObject({ state: "none", share: 0 });
    t.worker().say({ type: "loaded" });
    await vi.advanceTimersByTimeAsync(0);
    expect(t.engine.status().state).toBe("none");

    const u = setUp();
    u.engine.download();
    u.engine.cancelDownload();
    u.worker().say({ type: "bytes", bytes: DICTATION_MODEL_BYTES });
    u.worker().say({ type: "downloaded" });
    expect(u.engine.status()).toMatchObject({ state: "none", share: 0 });
    expect(u.worker().last).toEqual({ type: "remove" });
  });
  it("starts over in a fresh worker when they ask again before the files are gone", () => {
    const t = setUp();
    t.engine.download();
    t.engine.cancelDownload();
    t.engine.download();
    t.worker().say({ type: "stopped", reason: "removed" });
    expect(t.engine.status()).toMatchObject({ state: "down", share: 0 });
    expect(t.workers).toHaveLength(2);
    expect(t.worker().heard).toEqual([{ type: "download" }]);
  });
  it("carries on at once when the connection came back while it was stopping", () => {
    const t = setUp();
    t.engine.download();
    t.worker().say({ type: "stopped", reason: "paused" });
    expect(t.engine.status().state).toBe("down");
    vi.stubGlobal("navigator", { onLine: false });
    t.worker().say({ type: "stopped", reason: "paused" });
    expect(t.engine.status().state).toBe("offline");
  });
  it.each([
    ["it cannot read this computer", (w: FakeWorker) => w.say({ type: "check-failed", error: "no storage" })],
    ["it dies before it answers", (w: FakeWorker) => w.onerror?.({ message: "no storage" } as ErrorEvent)],
  ])("says so when %s, and the next press asks a new worker", async (_, goWrong) => {
    const t = setUp();
    const first = t.engine.ready();
    goWrong(t.worker());
    await expect(first).rejects.toThrow("no storage");
    const second = t.engine.ready();
    expect(t.workers).toHaveLength(2);
    t.worker().say({ type: "checked", ready: true, bytes: DICTATION_MODEL_BYTES });
    await second;
    expect(t.engine.status().state).toBe("ready");
  });
  it("a worker that dies stops the download, and trying again starts a new one", () => {
    const t = setUp();
    t.engine.download();
    t.worker().onerror?.({ message: "out of memory" } as ErrorEvent);
    expect(t.engine.status().state).toBe("failed");
    t.engine.download();
    expect(t.workers).toHaveLength(2);
    expect(t.workers[0].ended).toBe(true);
  });
});

describe("listening", () => {
  const asked = (t: ReturnType<typeof setUp>) => t.worker().heard.filter((m) => m.type === "transcribe");
  const answer = (t: ReturnType<typeof setUp>, texts: string[], ms = 100) =>
    asked(t).forEach((m, i) => t.worker().say({ type: "text", id: m.id, text: texts[i], ms }));

  it("puts the pieces together in the order they were said", async () => {
    const t = setUp();
    const listening = await t.engine.listen(quiet);
    expect(t.worker().last).toEqual({ type: "load" });
    t.talk();
    t.talk();
    const text = listening.finish();
    t.worker().say({ type: "loaded" });
    await vi.waitFor(() => expect(t.sound.stop).toHaveBeenCalled());
    answer(t, ["What does the policy say?", "And since when?"]);
    expect(await text).toBe("What does the policy say? And since when?");
  });
  it("answers nothing for silence without waiting for the model", async () => {
    const t = setUp();
    const listening = await t.engine.listen(quiet);
    expect(await listening.finish()).toBe("");
  });
  it("gives up after the time the sound still waiting needs, ends the worker, and the next one starts fresh", async () => {
    const t = setUp();
    const listening = await t.engine.listen(quiet);
    t.worker().say({ type: "loaded" });
    t.talk(new Float32Array(16_000 * 20));
    let failed: unknown;
    listening.finish().catch((e: unknown) => {
      failed = e;
    });
    await vi.advanceTimersByTimeAsync(39_000);
    expect(failed).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(failed).toMatchObject({ fault: "slow" });
    expect(t.workers[0].ended).toBe(true);
    await t.engine.listen(quiet);
    expect(t.workers).toHaveLength(2);
  });
  it("doesn't count loading the model as time the text takes, and gives it a longer limit of its own", async () => {
    const wait = async (t: ReturnType<typeof setUp>) => {
      const listening = await t.engine.listen(quiet);
      t.talk();
      const end = vi.fn();
      void listening.finish().then(end, end);
      return end;
    };
    const slow = setUp();
    const text = await wait(slow);
    await vi.advanceTimersByTimeAsync(60_000);
    slow.worker().say({ type: "loaded" });
    await vi.advanceTimersByTimeAsync(14_000);
    expect(text).not.toHaveBeenCalled();
    answer(slow, ["Here at last."]);
    await vi.waitFor(() => expect(text).toHaveBeenCalledWith("Here at last."));

    const stuck = setUp();
    const failed = await wait(stuck);
    await vi.advanceTimersByTimeAsync(89_000);
    expect(failed).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(failed).toHaveBeenCalledWith(expect.objectContaining({ fault: "loading" }));
    expect(stuck.worker().ended).toBe(true);
  });
  it("never uses a worker again after a clip failed in it: what they say next loads the model afresh", async () => {
    const t = setUp();
    const listening = await t.engine.listen(quiet);
    t.worker().say({ type: "loaded" });
    t.talk();
    const text = listening.finish();
    const failed = expect(text).rejects.toMatchObject({ fault: "memory" });
    await vi.advanceTimersByTimeAsync(0);
    t.worker().say({ type: "text-failed", id: 0, fault: "memory", error: "memory access out of bounds" });
    await failed;
    expect(t.workers[0].ended).toBe(true);
    const again = await t.engine.listen(quiet);
    expect(t.worker().heard).toEqual([{ type: "load" }]);

    // The same while they talk: a clip sent ahead, or left from a cancelled dictation, takes only itself down.
    t.worker().say({ type: "loaded" });
    t.pause();
    t.worker().say({ type: "text-failed", id: 1, fault: "stopped", error: "unreachable" });
    t.talk(new Float32Array(32_000));
    expect(t.workers).toHaveLength(3);
    expect(t.worker().heard.map((m) => m.type)).toEqual(["load", "transcribe"]);
    const second = again.finish();
    t.worker().say({ type: "loaded" });
    await vi.advanceTimersByTimeAsync(0);
    answer(t, ["All of it."]);
    expect(await second).toBe("All of it.");
  });
  it("says at once that the model can't load, and loads it in a fresh worker next time", async () => {
    const t = setUp();
    const onFail = vi.fn();
    const listening = await t.engine.listen({ ...quiet, onFail });
    t.talk();
    t.worker().say({ type: "load-failed", fault: "memory", error: "out of memory" });
    await vi.waitFor(() => expect(onFail).toHaveBeenCalledWith(expect.objectContaining({ fault: "memory" })));
    await expect(listening.finish()).rejects.toMatchObject({ fault: "memory" });
    await t.engine.listen(quiet);
    expect(t.workers).toHaveLength(2);
    expect(t.worker().heard).toEqual([{ type: "load" }]);
  });
  it.each([
    ["damaged", "none"],
    ["unable", "unable"],
    ["memory", "ready"],
  ] as const)("a model that can't load (%s) leaves dictation %s", async (fault, state) => {
    const t = setUp();
    const ready = t.engine.ready();
    t.worker().say({ type: "checked", ready: true, bytes: DICTATION_MODEL_BYTES });
    await ready;
    t.engine.warm();
    t.worker().say({ type: "load-failed", fault, error: "x" });
    expect(t.engine.status().state).toBe(state);
  });
  it("fails the text of a worker that dies while someone talks", async () => {
    const t = setUp();
    const listening = await t.engine.listen(quiet);
    t.talk();
    t.worker().onerror?.({ message: "" } as ErrorEvent);
    await expect(listening.finish()).rejects.toMatchObject({ fault: "stopped" });
  });

  describe("ahead of Finish", () => {
    const loaded = async () => {
      const t = setUp();
      const listening = await t.engine.listen(quiet);
      t.worker().say({ type: "loaded" });
      return { t, listening };
    };
    it("uses the text of a pause when nothing was said after it", async () => {
      const { t, listening } = await loaded();
      t.pause();
      answer(t, ["Ready early."]);
      t.talk(second(), true);
      expect(await listening.finish()).toBe("Ready early.");
      expect(asked(t)).toHaveLength(1);
    });
    it("drops it when they went on", async () => {
      const { t, listening } = await loaded();
      t.pause();
      t.talk(new Float32Array(32_000));
      answer(t, ["Half a", "Half a sentence."]);
      expect(await listening.finish()).toBe("Half a sentence.");
    });
    it("waits for Finish while the model loads, while a clip waits, and when this computer is slow", async () => {
      const t = setUp();
      await t.engine.listen(quiet);
      t.pause();
      expect(asked(t)).toHaveLength(0);
      t.worker().say({ type: "loaded" });
      t.talk();
      t.pause();
      expect(asked(t)).toHaveLength(1);
      answer(t, ["One."], 900);
      t.pause();
      expect(asked(t)).toHaveLength(1);
    });
  });
});

describe("the memory", () => {
  const warm = async () => {
    const t = setUp();
    const ready = t.engine.ready();
    t.worker().say({ type: "checked", ready: true, bytes: DICTATION_MODEL_BYTES });
    await ready;
    t.engine.warm();
    t.worker().say({ type: "loaded" });
    return t;
  };
  it("loads nothing ahead when the model isn't here", async () => {
    const t = setUp();
    void t.engine.ready();
    t.worker().say({ type: "checked", ready: false, bytes: 0 });
    t.engine.warm();
    expect(t.worker().heard).toEqual([{ type: "check" }]);
  });
  it("lets go after five minutes without use, and comes back when it's needed", async () => {
    const t = await warm();
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    expect(t.worker().ended).toBe(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.worker().ended).toBe(true);
    expect(t.engine.status().state).toBe("ready");
    await t.engine.listen(quiet);
    expect(t.worker().heard).toEqual([{ type: "load" }]);
  });
  it("lets go after a minute in a tab at the back, never while someone talks", async () => {
    const t = await warm();
    const listening = await t.engine.listen(quiet);
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(t.worker().ended).toBe(false);
    listening.cancel();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.worker().ended).toBe(true);
  });
});
