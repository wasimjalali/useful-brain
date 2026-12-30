/**
 * The speech model's licence and notice (Apache 2.0, section 4): whoever gets the model gets these. They're served
 * beside it and aren't part of the browser's download. Node runs this file as it is (scripts/dictation-model.mjs), so
 * it imports nothing.
 */
export const DICTATION_MODEL_PAPERS = {
  LICENSE: { source: "LICENSE", bytes: 11_358, sha256: "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30" },
  "NOTICE.md": { source: "NOTICE.md", bytes: 1_047, sha256: "04a97d8d67c65624225f57f43a505157ec20eb997070364bc628c118c76ce374" },
} as const;

/** Where a signed-in person reads each one. Both open as plain text. */
export const DICTATION_LICENSE_PATH = "/api/dictation/model/LICENSE";
export const DICTATION_NOTICE_PATH = "/api/dictation/model/NOTICE.md";
