/**
 * Where a file of the speech model is kept in the documents' bucket (SOURCES). Company documents live under `uploads/`
 * and `connectors/` (src/lib/store/originals.ts) and are only ever found by a key D1 holds, so nothing takes these for
 * one. Node runs this file as it is (scripts/dictation-model.mjs), so it imports nothing.
 */
export const dictationModelKey = (version: string, name: string): string => `dictation-model/${version}/${name}`;
