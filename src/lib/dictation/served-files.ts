import { DICTATION_MODEL_FILES, isModelFile, type ModelFile } from "./model";
import { DICTATION_MODEL_PAPERS } from "./papers";

export type ServedFile = Pick<ModelFile, "bytes" | "sha256"> & { contentType: string; disposition: "attachment" | "inline" };

/** What the model's route may answer with: its files, and its licence and notice to read. Null for any other name. */
export function servedFile(name: string): ServedFile | null {
  if (isModelFile(name)) {
    return { ...DICTATION_MODEL_FILES[name], contentType: "application/octet-stream", disposition: "attachment" };
  }
  if (Object.hasOwn(DICTATION_MODEL_PAPERS, name)) {
    const paper = DICTATION_MODEL_PAPERS[name as keyof typeof DICTATION_MODEL_PAPERS];
    return { ...paper, contentType: "text/plain; charset=utf-8", disposition: "inline" };
  }
  return null;
}
