/** Everything that decides what the detector flags. Change a value or a prompt only with a measured eval, and give it a new version. */
export type ConflictDetectorConfig = {
  version: string;
  /** Neighbours asked for per passage, from other documents. */
  neighbours: number;
  /** Cosine similarity below which two passages aren't compared. */
  similarityFloor: number;
  /** Most passage pairs one scan screens: every passage's closest neighbour first, then the second. This caps what a scan costs. */
  maxPairs: number;
  /** Passage pairs in one screening call. */
  pairsPerCall: number;
  screenMaxTokens: number;
  /** Clauses shown on either side of a flagged one. */
  clausesAround: number;
  verifyMaxTokens: number;
  /** Verdicts a conflict needs, all of them agreeing. The second one sees the two sides swapped. */
  votes: 1 | 2;
  /** Model calls in flight at once. */
  concurrency: number;
};

export const CONFLICT_DETECTOR: ConflictDetectorConfig = {
  version: "conflicts-v4",
  // v4 is v3's values, measured again with Cohere Embed 5 Fast (evals/results/2027-01-01-openrouter-models.md). The new
  // model picks other neighbours, so it has a version of its own and every pair is read afresh. Every floor missed the
  // bar, which was to lose no known clash: one is now a 6th neighbour, and no floor brings it back. Accepted, as our
  // notes call that one debatable: all 24 of the tuning set and Brightwell's 4 real ones stay.
  neighbours: 4,
  similarityFloor: 0.5,
  maxPairs: 1600,
  pairsPerCall: 8,
  screenMaxTokens: 1500,
  clausesAround: 5,
  verifyMaxTokens: 1000,
  votes: 2,
  concurrency: 6,
};
