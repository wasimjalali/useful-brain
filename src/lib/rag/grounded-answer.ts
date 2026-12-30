export type CitedRetrievalResult = {
  rank: number;
  score: number;
  chunkId: string;
  source: string;
  section: string;
  text: string;
  tokenEstimate: number;
  citationLabel: string;
  documentId?: string | null;
  vectorScore?: number | null;
  keywordScore?: number | null;
  fusedScore?: number | null;
  rerankScore?: number | null;
};

type GroundedAnswerParagraph = {
  text: string;
  citations: string[];
  /** Host-typed paragraph (see ACTION_NOTE_TEXT, MISSING_PART_TEXT, ticketDetailsText and worked-out.ts); absent on quoted paragraphs. */
  kind?: "action_note" | "missing_part" | "ticket_details" | "worked_out";
};

type StructuredGroundedAnswer = {
  answerType: "grounded" | "insufficient_evidence";
  paragraphs: GroundedAnswerParagraph[];
};

export type GroundedAnswerResponse = {
  question: string;
  answer: string;
  answerModel: string;
  structuredAnswer: StructuredGroundedAnswer;
  retrieval: {
    embeddingModel: string;
    embeddingDimensions: number;
    results: CitedRetrievalResult[];
  };
  conversationId?: string;
  assistantMessageId?: string;
  corpusGenerationId?: string | null;
  retrievalConfigVersion?: string | null;
  promptVersion?: string;
  /** Searches this turn whose vector channel failed and ran keyword-only. */
  vectorDegradedCount?: number;
  /** Quote-extraction calls this turn that ran out of completion budget before answering. */
  extractionTruncatedCount?: number;
  /** Chat calls that failed (a rate limit, say) behind an answer that was still given. */
  failedModelCalls?: number;
  /** A search failed behind an answer that kept the facts the others found. */
  searchFailed?: true;
  /** Why an insufficient-evidence answer was kept despite retrieved evidence. */
  refusalReason?: string;
  /** Unsaved turns only: why this answer is a refusal (`turn-reasons.ts`), for an eval. A stored turn keeps it in D1. */
  turnReason?: string;
  /** The search limit blocked at least one search. */
  searchCapped?: true;
  /** Unsaved turns only: the paragraphs shown before the answer was finished, and how long after the turn began. */
  earlyParagraphs?: Array<{ text: string; citations: string[]; afterMs: number }>;
  /** Loopback-only retrieval principal this turn was scoped to, when assumed. */
  assumedPrincipal?: { userId: string; roles: string[]; departments: string[] };
};
