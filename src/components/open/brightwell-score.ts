/**
 * The Brightwell score /open shows: its one place in code. A new locked run that ships changes every field together.
 * Source: evals/system-evals/2026-12-29-trademark-guide.md (locked run 2, the newest at the relevance floor that ships).
 */
export const BRIGHTWELL_SCORE = {
  passed: 116,
  questions: 120,
  /** Misses where it answered a question it must refuse: bw117, from documents its asker may read. */
  answeredMustRefuse: 1,
  /** Words, not ISO: it's printed as it is. */
  measuredOn: "29 December 2026",
  source: "evals/system-evals/2026-12-29-trademark-guide.md",
} as const;
