// Dictation's worker: it keeps the model's files, loads the model and turns clips into text, so none of that ever holds
// up typing or the voice trace. The sound arrives here from the page and goes nowhere else.
import * as ort from "onnxruntime-web/wasm";

import {
  DICTATION_MODEL_BYTES,
  DICTATION_MODEL_FILES,
  DICTATION_MODEL_VERSION,
  modelFilePath,
  type ModelFileName,
} from "@/lib/dictation/model";

import type { EngineFault } from "./engine";
import { loadFault, startFault, textFault } from "./faults";
import { readTables } from "./features";
import { bytesHere, download, DownloadStopped, filesReady, type Folder } from "./model-files";
import { findFolder, openFolder, removeVersions } from "./opfs";
import { readTokenizer } from "./tokens";
import { transcribe, type OrtSession, type SpeechModel } from "./transcribe";
import { unpack } from "./unpack";

export type ToWorker =
  | { type: "check" }
  | { type: "download" }
  /** Stops a download and keeps what arrived (the connection was lost). */
  | { type: "pause" }
  /** Stops a download and deletes what arrived. */
  | { type: "remove" }
  | { type: "load" }
  | { type: "transcribe"; id: number; audio: Float32Array<ArrayBuffer> };

export type FromWorker =
  | { type: "checked"; ready: boolean; bytes: number }
  | { type: "check-failed"; error: string }
  | { type: "bytes"; bytes: number }
  | { type: "downloaded" }
  | { type: "stopped"; reason: "space" | "server" | "paused" | "removed" | "memory" | "unable" }
  | { type: "loaded" }
  | { type: "load-failed"; fault: EngineFault; error: string }
  /** `ms`: how long the model took. */
  | { type: "text"; id: number; text: string; ms: number }
  | { type: "text-failed"; id: number; fault: EngineFault; error: string };

const say = (message: FromWorker) => postMessage(message);
/** More threads than this gain little, and a laptop needs the rest for the page. */
const THREADS = 4;
const LOCK = "useful-brain-speech-model";

// ---------- the runtime ----------

/** Copied from the package by the build (scripts/copy-dictation-runtime.mjs), under the version it's from. */
const runtimeFile = (end: "mjs" | "wasm"): string =>
  `${self.location.origin}/dictation/${ort.env.versions.web}/ort-wasm-simd-threaded.${end}`;

/** The smallest model there is, one number in and the same one out (63 bytes): it runs only if the runtime does. */
const PROBE = Uint8Array.of(
  8,
  8,
  58,
  55,
  10,
  16,
  10,
  1,
  120,
  18,
  1,
  121,
  34,
  8,
  73,
  100,
  101,
  110,
  116,
  105,
  116,
  121,
  18,
  1,
  103,
  90,
  15,
  10,
  1,
  120,
  18,
  10,
  10,
  8,
  8,
  1,
  18,
  4,
  10,
  2,
  8,
  1,
  98,
  15,
  10,
  1,
  121,
  18,
  10,
  10,
  8,
  8,
  1,
  18,
  4,
  10,
  2,
  8,
  1,
  66,
  2,
  16,
  13,
);

class Failed extends Error {
  constructor(
    readonly fault: EngineFault,
    cause: unknown,
  ) {
    super(String(cause), { cause });
  }
}

const answers = (path: string): Promise<boolean> =>
  fetch(path).then(
    (response) => response.ok,
    () => false,
  );

let runtime: Promise<void> | null = null;
/** Starts the runtime, once. It comes before the download, so a browser that can't run the model fetches 15 MB, not 284. */
function startRuntime(): Promise<void> {
  runtime ??= (async () => {
    ort.env.wasm.wasmPaths = { mjs: runtimeFile("mjs"), wasm: runtimeFile("wasm") };
    // Threads need shared memory, which the browser gives only to an isolated page (src/proxy.ts). Others get one.
    ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(THREADS, navigator.hardwareConcurrency) : 1;
    try {
      const session = await ort.InferenceSession.create(PROBE, { executionProviders: ["wasm"] });
      await session.run({ x: new ort.Tensor("float32", Float32Array.of(1), [1]) });
      await session.release();
    } catch (error) {
      const reachable = (await answers(runtimeFile("mjs"))) && (await answers(runtimeFile("wasm")));
      throw new Failed(startFault(error, reachable), error);
    }
  })();
  return runtime;
}

// ---------- the files ----------

let going: AbortController | null = null;

/** Deletes what's here, unless another tab is downloading into it. */
async function removeFiles(): Promise<void> {
  await navigator.locks.request(LOCK, { ifAvailable: true }, async (lock) => {
    if (lock) await removeVersions(null);
  });
}

async function drop(): Promise<void> {
  try {
    await removeFiles();
  } catch (error) {
    console.error(error); // The files stay, and the next setup carries on from them.
  }
  say({ type: "stopped", reason: "removed" });
}

async function bring(): Promise<void> {
  if (going) return;
  const controller = new AbortController();
  going = controller;
  try {
    await startRuntime();
    controller.signal.throwIfAborted();
    const folder = await openFolder(DICTATION_MODEL_VERSION);
    // One tab downloads. Another one waits here, then finds the files in place.
    await navigator.locks.request(LOCK, { signal: controller.signal }, async () => {
      const { quota, usage } = await navigator.storage.estimate();
      const missing = DICTATION_MODEL_BYTES - (await bytesHere(DICTATION_MODEL_FILES, folder));
      if (quota !== undefined && usage !== undefined && quota - usage < missing) throw new DownloadStopped("space");
      await download({
        files: DICTATION_MODEL_FILES,
        folder,
        fetch: (...a) => fetch(...a),
        signal: controller.signal,
        pathOf: (name) => modelFilePath(name as ModelFileName),
        onBytes: (bytes) => say({ type: "bytes", bytes }),
      });
      await removeVersions(DICTATION_MODEL_VERSION);
    });
    say({ type: "downloaded" });
  } catch (error) {
    if (controller.signal.aborted) {
      if (controller.signal.reason === "remove") await drop();
      else say({ type: "stopped", reason: "paused" });
    } else if (error instanceof DownloadStopped) {
      console.error(error);
      say({ type: "stopped", reason: error.reason });
    } else if (error instanceof Failed && (error.fault === "unable" || error.fault === "memory")) {
      console.error(error);
      say({ type: "stopped", reason: error.fault });
    } else if (!navigator.onLine) {
      // The connection was lost. The page carries on once it's back.
      say({ type: "stopped", reason: "paused" });
    } else {
      console.error(error);
      say({ type: "stopped", reason: "server" });
    }
  } finally {
    going = null;
  }
}

// ---------- the model ----------

async function session(folder: Folder, name: "encoder" | "bridge" | "decoder"): Promise<OrtSession> {
  const { unpacked } = DICTATION_MODEL_FILES[`${name}.bin`];
  const weights = await unpack((await folder.read(`${name}.bin`)).stream(), unpacked);
  const graph = new Uint8Array(await (await folder.read(`${name}.onnx`)).arrayBuffer());
  return ort.InferenceSession.create(graph, {
    executionProviders: ["wasm"],
    // The graph names its weights file itself.
    externalData: [{ path: "model.onnx.data", data: weights }],
  }) as Promise<OrtSession>;
}

async function load(): Promise<SpeechModel> {
  await startRuntime();
  try {
    const folder = await openFolder(DICTATION_MODEL_VERSION);
    // One at a time: each holds its unpacked weights twice while it loads.
    const encoder = await session(folder, "encoder");
    const bridge = await session(folder, "bridge");
    const decoder = await session(folder, "decoder");
    return {
      encoder,
      bridge,
      decoder,
      tensor: (type, data, dims) => new ort.Tensor(type, data, dims),
      tables: readTables(await (await folder.read("frontend.f32")).arrayBuffer()),
      text: readTokenizer(JSON.parse(await (await folder.read("tokenizer.json")).text())),
    };
  } catch (error) {
    const fault = loadFault(error);
    // Every file matched its hash when it came, so something changed it since. Only a fresh copy helps.
    if (fault === "damaged") await removeFiles();
    throw new Failed(fault, error);
  }
}

const faultOf = (error: unknown): EngineFault => (error instanceof Failed ? error.fault : textFault(error));

let model: Promise<SpeechModel> | null = null;
/** The clips in the order they were said: the model does one at a time. */
let queue: Promise<void> = Promise.resolve();

self.onmessage = async ({ data }: MessageEvent<ToWorker>) => {
  switch (data.type) {
    case "check":
      try {
        const folder = await findFolder(DICTATION_MODEL_VERSION);
        say({
          type: "checked",
          ready: folder !== null && (await filesReady(DICTATION_MODEL_FILES, folder)),
          bytes: folder === null ? 0 : await bytesHere(DICTATION_MODEL_FILES, folder),
        });
      } catch (error) {
        say({ type: "check-failed", error: String(error) });
      }
      return;
    case "download":
      return bring();
    case "pause":
      going?.abort("pause");
      return;
    case "remove":
      if (going) {
        going.abort("remove");
        return;
      }
      return drop();
    case "load":
      try {
        await (model ??= load());
        say({ type: "loaded" });
      } catch (error) {
        console.error(error);
        say({ type: "load-failed", fault: faultOf(error), error: String(error) });
      }
      return;
    case "transcribe":
      queue = queue.then(async () => {
        try {
          if (!model) throw new Error("The dictation model is not loaded.");
          const speech = await model;
          const from = performance.now();
          const text = await transcribe(speech, data.audio);
          say({ type: "text", id: data.id, text, ms: performance.now() - from });
        } catch (error) {
          say({ type: "text-failed", id: data.id, fault: faultOf(error), error: String(error) });
        }
      });
  }
};
