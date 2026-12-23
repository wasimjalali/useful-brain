/** What a reader sees of a document, plus the full text the surrounding clauses come from. */
export type ConflictDocument = {
  documentId: string;
  title: string;
  /** YYYY-MM-DD, or null when the document has no valid date. */
  effectiveDate: string | null;
  body: string;
};

/** One chunk as our chunker makes it. `charStart` is where `content` starts in its document's body. */
export type ConflictPassage = {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  sectionHeading: string;
  content: string;
  charStart: number;
};

/** One side of a pair: the passage and the exact clause in it. `quote` is always a substring of `passage.content`. */
export type ConflictSide = {
  passage: ConflictPassage;
  quote: string;
};

export type CandidatePair = {
  a: ConflictSide;
  b: ConflictSide;
  /** How close the two passages are in meaning (the lookup's score). */
  score: number;
};

export type ModelRequest = {
  system: string;
  user: string;
  maxTokens: number;
};

/** The text of one model reply. `truncated` means it ran out of tokens, so the text can't be trusted to be whole. */
export type ModelReply = {
  text: string;
  truncated: boolean;
};

/** One call to the model. A failed call throws; it's never an empty reply. */
export type ConflictModel = (request: ModelRequest, signal?: AbortSignal) => Promise<ModelReply>;
