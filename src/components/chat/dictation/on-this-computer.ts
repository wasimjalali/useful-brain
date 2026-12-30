// What the composer asks the browser before anything of dictation loads. In the chat page's first load, so it stays small.

/** The model's folder in the browser's own file storage. */
export const MODEL_ROOT = "speech-model";

/** Whether this browser has the parts dictation needs. Whether the speech model starts is found out before the download. */
export const canDictate = (): boolean =>
  typeof WebAssembly === "object" &&
  typeof Worker === "function" &&
  typeof AudioWorkletNode === "function" &&
  typeof DecompressionStream === "function" &&
  typeof navigator.storage?.getDirectory === "function" &&
  typeof navigator.mediaDevices?.getUserMedia === "function" &&
  "locks" in navigator;

/** Whether someone set dictation up here, all or part of the way. */
export async function modelKept(): Promise<boolean> {
  try {
    await (await navigator.storage.getDirectory()).getDirectoryHandle(MODEL_ROOT);
    return true;
  } catch {
    // Not there, or storage this browser won't open (a private window): nothing to load early. A press says what's wrong.
    return false;
  }
}

/** A model loaded ahead of a press takes about 1 GB for a while: not on a computer with 4 GB or less. */
export const roomToWarm = (): boolean => ((navigator as { deviceMemory?: number }).deviceMemory ?? 8) > 4;
