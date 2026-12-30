// Records the microphone from the moment it opens, and hands over each finished piece at a pause (pauses.ts), so it can
// be transcribed while the person talks on. The sound stays in this page's memory until it's handed over or dropped.
import { captureNode } from "./capture-worklet";
import { closeMicrophone, openMicrophone } from "./microphone";
import { BLOCK_SECONDS, makePauses, SILENCE } from "./pauses";

export const RATE = 16_000;
/** A piece shorter than this is a click, not a word. */
const MIN_SECONDS = 0.3;
/** Quiet for this long, the person may be done: what they said so far is handed over ahead of the end. */
const PAUSE_BLOCKS = Math.round(0.4 / BLOCK_SECONDS);

type Audio = Float32Array<ArrayBuffer>;

export interface CaptureEvents {
  /**
   * A finished piece, in the order they were said. Silent ones are left out. `sameAsPause`: nothing was said since the
   * last `onPause`, so its text is this piece's too.
   */
  onPiece(audio: Audio, sameAsPause: boolean): void;
  /** The piece so far, at a short pause. They may well go on. */
  onPause(audio: Audio): void;
  /** The microphone went away. */
  onEnd(): void;
}

export interface Capture {
  level(): number;
  /** Turns the microphone off and hands over the last piece. */
  stop(): Promise<void>;
  /** Turns the microphone off and drops what's left. */
  drop(): void;
}

/** The piece at the rate the model hears, resampled by the browser. */
async function atModelRate(samples: Audio, rate: number): Promise<Audio> {
  if (rate === RATE) return samples;
  const offline = new OfflineAudioContext(1, Math.max(1, Math.round((samples.length * RATE) / rate)), RATE);
  const buffer = offline.createBuffer(1, samples.length, rate);
  buffer.copyToChannel(samples, 0);
  const source = offline.createBufferSource();
  source.buffer = buffer;
  source.connect(offline.destination);
  source.start();
  return (await offline.startRendering()).getChannelData(0) as Audio;
}

type Block = { samples: Float32Array; loud: boolean };

export async function capture({ onPiece, onPause, onEnd }: CaptureEvents): Promise<Capture> {
  const stream = await openMicrophone();
  let context: AudioContext | null = null;
  try {
    context = new AudioContext();
    const node = await captureNode(context);
    context.createMediaStreamSource(stream).connect(node);
    const { sampleRate } = context;
    const blockSize = Math.round(sampleRate * BLOCK_SECONDS);
    const pauses = makePauses();
    let held: Block[] = [];
    let block = new Float32Array(blockSize);
    let filled = 0;
    let level = 0;
    let quiet = 0;
    /** The piece so far was handed over at a pause, and nothing was said since. */
    let paused = false;
    let handed = Promise.resolve();

    /** Joins the blocks and hands them to `to` if there's a voice in them. One after the other, so they arrive in order. */
    const hand = (blocks: Block[], to: (audio: Audio) => void) => {
      const samples = new Float32Array(blocks.reduce((n, b) => n + b.samples.length, 0));
      let at = 0;
      for (const b of blocks) {
        samples.set(b.samples, at);
        at += b.samples.length;
      }
      if (!blocks.some((b) => b.loud) || samples.length < MIN_SECONDS * sampleRate) return;
      handed = handed.then(async () => to(await atModelRate(samples, sampleRate)));
    };
    const handPiece = (blocks: Block[]) => {
      const sameAsPause = paused;
      paused = false;
      hand(blocks, (audio) => onPiece(audio, sameAsPause));
    };
    const loudnessOf = (samples: Float32Array) =>
      Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / Math.max(1, samples.length));

    node.port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
      for (let from = 0; from < data.length;) {
        const take = Math.min(blockSize - filled, data.length - from);
        block.set(data.subarray(from, from + take), filled);
        filled += take;
        from += take;
        if (filled < blockSize) break;
        const loudness = loudnessOf(block);
        const loud = loudness >= SILENCE;
        // The trace's scale: -52 dB is nothing, -18 dB is full.
        level = Math.min(1, Math.max(0, (20 * Math.log10(loudness + 1e-6) + 52) / 34));
        held.push({ samples: block, loud });
        block = new Float32Array(blockSize);
        filled = 0;
        quiet = loud ? 0 : quiet + 1;
        if (loud) paused = false;
        const cut = pauses(loudness);
        if (cut > 0) {
          handPiece(held.slice(0, cut));
          held = held.slice(cut);
        } else if (quiet === PAUSE_BLOCKS && held.some((b) => b.loud)) {
          paused = true;
          hand(held, onPause);
        }
      }
    };
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      node.port.onmessage = null;
      closeMicrophone(stream);
      void context?.close();
    };
    for (const track of stream.getTracks()) track.onended = onEnd;
    // Not waited for: until this returns, nobody could turn the microphone off.
    context.resume().catch((e: unknown) => {
      if (!closed) {
        console.error(e);
        onEnd();
      }
    });
    return {
      level: () => level,
      async stop() {
        close();
        const rest = block.slice(0, filled);
        const loud = filled > 0 && loudnessOf(rest) >= SILENCE;
        if (loud) paused = false;
        handPiece([...held, { samples: rest, loud }]);
        held = [];
        await handed;
      },
      drop() {
        close();
        held = [];
      },
    };
  } catch (e) {
    closeMicrophone(stream);
    void context?.close();
    throw e;
  }
}
