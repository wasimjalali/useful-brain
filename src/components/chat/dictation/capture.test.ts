// The microphone itself, with a browser's audio parts that do what a test says: whatever happens, it's turned off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { capture, type CaptureEvents } from "./capture";

const RATE = 16_000;
const tracks = [
  { stop: vi.fn(), onended: null as (() => void) | null },
  { stop: vi.fn(), onended: null as (() => void) | null },
];
const close = vi.fn(async () => {});
let addModule: () => Promise<void>;
let port: { onmessage: ((e: { data: Float32Array }) => void) | null };

beforeEach(() => {
  vi.clearAllMocks();
  addModule = async () => {};
  port = { onmessage: null };
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: async () => ({ getTracks: () => tracks }) } });
  vi.stubGlobal(
    "AudioContext",
    class {
      sampleRate = RATE;
      audioWorklet = { addModule: () => addModule() };
      createMediaStreamSource = () => ({ connect: () => {} });
      resume = async () => {};
      close = close;
    },
  );
  vi.stubGlobal(
    "AudioWorkletNode",
    class {
      port = port;
    },
  );
  vi.stubGlobal("URL", { createObjectURL: () => "blob:x", revokeObjectURL: () => {} });
});
afterEach(() => vi.unstubAllGlobals());

const off = () => tracks.every((t) => t.stop.mock.calls.length > 0);
const say = (seconds: number, loudness: number) =>
  port.onmessage!({ data: new Float32Array(Math.round(seconds * RATE)).fill(loudness) });

/** Starts a recording and writes down what it hands over, in seconds: "piece 1.0", "pause 1.4", "piece 1.4 same". */
async function record(events: Partial<CaptureEvents> = {}) {
  const log: string[] = [];
  const seconds = (audio: Float32Array) => (audio.length / RATE).toFixed(1);
  const recording = await capture({
    onPiece: (audio, same) => log.push(`piece ${seconds(audio)}${same ? " same" : ""}`),
    onPause: (audio) => log.push(`pause ${seconds(audio)}`),
    onEnd: () => {},
    ...events,
  });
  return { recording, log };
}

describe("capture", () => {
  it("turns the microphone off when the recorder cannot start", async () => {
    addModule = async () => {
      throw new Error("no worklet");
    };
    await expect(record()).rejects.toThrow("no worklet");
    expect(off()).toBe(true);
  });
  it("hands over what was said at the end, with the microphone off, and closes once however often it is told", async () => {
    const { recording, log } = await record();
    say(1, 0.2);
    expect(off()).toBe(false);
    await recording.stop();
    expect(off()).toBe(true);
    expect(log).toEqual(["piece 1.0"]);
    recording.drop();
    expect(close).toHaveBeenCalledTimes(1);
  });
  it("hands over nothing for silence, or when it is dropped", async () => {
    const silent = await record();
    say(1, 0);
    await silent.recording.stop();
    const dropped = await record();
    say(1, 0.2);
    dropped.recording.drop();
    expect(off()).toBe(true);
    expect([...silent.log, ...dropped.log]).toEqual([]);
  });
  it("says when the microphone goes away", async () => {
    const onEnd = vi.fn();
    await record({ onEnd });
    tracks[0].onended!();
    expect(onEnd).toHaveBeenCalledTimes(1);
  });
  it("hands over the piece so far at a short pause, and says when nothing was said after it", async () => {
    const { recording, log } = await record();
    say(1, 0.2);
    say(0.6, 0);
    await recording.stop();
    expect(log).toEqual(["pause 1.4", "piece 1.6 same"]);
  });
  it("counts a voice after the pause as new, however short", async () => {
    const { recording, log } = await record();
    say(1, 0.2);
    say(0.5, 0);
    say(0.01, 0.2);
    await recording.stop();
    expect(log).toEqual(["pause 1.4", "piece 1.5"]);
  });
  it("keeps the voice that follows a cut in the middle of speech, even when silence follows it", async () => {
    const { recording, log } = await record();
    // Thirty seconds without a pause: cut at the quietest moment, 27 s in. The last three seconds are still speech.
    say(27, 0.2);
    say(0.02, 0.05);
    say(2.98, 0.2);
    say(0.1, 0);
    await recording.stop();
    expect(log).toEqual(["piece 27.0", "piece 3.1"]);
  });
});
