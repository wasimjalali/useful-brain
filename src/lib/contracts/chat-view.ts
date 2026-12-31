/** View-model types for the chat answer and evidence components. Presentational only. */

/** A validated paragraph. `citations` are the validated citation numbers for this paragraph. */
export type AnswerParagraphView = {
  text: string;
  citations: number[];
  /** Citation number to the number its chip shows (order of first citation). */
  display?: Record<number, number>;
  /** The answer's citation numbers whose source is hidden, each with the sentence that stands in its place. */
  hidden?: Record<number, string>;
};

export type SourceRefView = {
  n: number;
  /** Shown number. `n` stays the key. */
  display?: number;
  document: string;
  /** Groups the sources row by document; two documents can share a title. */
  documentId?: string;
  section: string;
  /** The source is hidden: `document` says why, and there's nothing to open. */
  hidden?: true;
};

export type SuggestionView = {
  question: string;
  department: string;
};

export type { FeedbackReason, FeedbackValue } from "./chat";

/** Character range inside a passage that the answer relied on. */
export type HighlightRange = { start: number; end: number };

export type CitedPassageView = {
  n: number;
  /** Shown number. `n` stays the key. */
  display?: number;
  chunkId: string;
  document: string;
  section: string;
  text: string;
  highlights?: HighlightRange[];
  /** The source is hidden: `document` says why, and there's nothing to open. */
  hidden?: true;
};

export type RetrievedPassageView = {
  rank: number;
  chunkId: string;
  /** The document it comes from, to open it; null when the snapshot doesn't name one. */
  documentId: string | null;
  document: string;
  section: string;
  cited: boolean;
  /** Admin-only. */
  rerankScore?: number | null;
};

/** A span of a section's text a citation relied on, as offsets into `text`. */
export type ReaderMarkView = {
  start: number;
  end: number;
  citation: number;
  /** Shown number for `citation`. */
  display?: number;
};

/** A document section: its Markdown text and the spans the answer relied on. */
export type ReaderSectionView = {
  heading: string;
  text: string;
  marks: ReaderMarkView[];
};

export type ReaderDocumentView = {
  title: string;
  version: string;
  /** The effective date for the details list, "Not set" without one. */
  effective: string;
  /** The live version's effective date, only when the answer the reader came from used a version with another. */
  effectiveNow?: string;
  reviewBy: string;
  reviewOverdue: boolean;
  readableBy: { label: string; everyone: boolean };
  owner: string;
  /** The file it was indexed from, shown whole in the expanded reader's details. */
  fileName: string;
  /** Where its original file downloads from; absent when none is stored. */
  originalHref?: string;
  /** Admins only: the chunks the live version is indexed as. */
  chunkCount?: number;
  sections: ReaderSectionView[];
};

export type ApprovalCardView =
  | { status: "pending"; tool: string; args: Array<[label: string, value: string]> }
  | {
      status: "done";
      ticketId: string;
      priority: string;
      customer: string;
      subject: string;
      createdAt: number;
    }
  | { status: "denied" }
  | { status: "expired" };
