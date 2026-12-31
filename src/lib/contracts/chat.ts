/**
 * Chat turn contracts shared by the Brain Worker and the Next.js app.
 * Every union here is closed: a value outside it is a bug, not a new case.
 */
import type { CitedRetrievalResult } from "../answer/contract";
import type { ApprovalView } from "./approvals";
import type { ChatFileAnswer } from "./chat-files";
import type { RequestOutcome } from "./document-requests";
import type { ConversationAnswerType } from "../store/conversations";
import type { TurnStepName } from "./admin-metrics";
import type { Conversation, ChatTurn } from "../rag/chat-history";

export type { TurnFailureCode, TurnProgress } from "../cf/turn-progress";
export type { ConversationAnswerType };

export const FEEDBACK_VALUES = ["up", "down"] as const;
export type FeedbackValue = (typeof FEEDBACK_VALUES)[number];

/** Why an answer was bad. Optional, and only ever stored with a down vote. */
export const FEEDBACK_REASONS = ["wrong", "outdated", "incomplete", "missing_source"] as const;
export type FeedbackReason = (typeof FEEDBACK_REASONS)[number];

/** POST /messages/:id/feedback body: the whole vote, so a body with no reason clears one. DELETE has no body. */
export type FeedbackBody = { value: "up" } | { value: "down"; reason?: FeedbackReason };

/** PATCH /conversations/:id body, and its answer: the name as stored. */
export type ConversationTitle = { title: string };

/**
 * POST /messages/:id/request-document has no body; the question is derived server-side. `outcome`: an admin resolved
 * the request after this refusal, so nothing new was asked.
 */
export type RequestDocumentResponse = { requested: true } | { requested: false; outcome: RequestOutcome };

export type Suggestion = { text: string; department: string };
/** GET /suggestions: the whole curated pool (the client deals four at a time), all drawn from documents the caller can read. */
export type SuggestionsResponse = { suggestions: Suggestion[] };

/** A hand-set principal. Brain honours it in loopback identity mode only and ignores it in session mode. */
export type AssumedPrincipalTuple = { userId: string; roles: string[]; departments: string[] };

/**
 * POST /turns body as the app sends it. `retryOfMessageId` is the id of the
 * caller's failed assistant message; the server re-runs the saved user message
 * and ignores any `question` or `conversationId` sent with it.
 * `repeatOfMessageId` is an answered message of `conversationId`: its saved
 * question is asked again as a new turn, read against the turns before it. It
 * keeps its document until the caller's request for it is answered.
 */
export type TurnRequestBody = {
  question?: string;
  conversationId?: string;
  requestId: string;
  retryOfMessageId?: string;
  repeatOfMessageId?: string;
  /** A readable document id; retrieval is restricted to it. 404 when unreadable. */
  scopeDocumentId?: string;
  /**
   * The person's own file to ask about too, once it's ready (decision 0028). The page sends it with every question while
   * the chat's file shows: one asked without it is answered from the company's documents alone. The first question of a
   * new chat ties the file to that chat. A retry or a repeat keeps the file of its saved question, and any sent with it is
   * ignored. A file that can't be used refuses the question with FILE_GONE, and nothing is stored. Never with View as.
   */
  chatFileId?: string;
  /** Admin View as: a principals.id. Brain resolves the grants server-side. */
  assumePrincipalId?: string;
  assumePrincipal?: AssumedPrincipalTuple;
};

/**
 * POST /api/turns body and the ask action's input: the /turns fields as the
 * chat holds them, with a question always present and no conversation as null.
 */
export type AskInput = Omit<TurnRequestBody, "question" | "conversationId" | "assumePrincipal"> & {
  question: string;
  conversationId: string | null;
  assumePrincipal?: AssumedPrincipalTuple | null;
};

/** An evidence row in a stored conversation: the frozen snapshot plus its document. */
export type ChatEvidenceRow = CitedRetrievalResult & {
  documentId?: string | null;
  /** Title from the document catalog, or null when the catalog has no row. */
  documentTitle: string | null;
  /** The cited version's effective date. Null when it has none or the reader can't read that version now. */
  effectiveDate?: string | null;
  /** The live version's review date, as the reader shows: whether the document is overdue is about it as it is now. */
  reviewBy?: string | null;
  /**
   * Only this source's rank and citation label are real: it has no title, section, passage, date or id. "lost": the
   * reader can't read it any more, and a deleted document looks the same. "unchecked": their access couldn't be checked.
   */
  hidden?: "lost" | "unchecked";
};

/**
 * A document a refused question came close to, and the section of its best passage: null when it has no heading, or the
 * live document no longer has it.
 */
export type ClosestDocument = { documentId: string; title: string; section: string | null };

/** Whether an answer says only that nothing was found: the company's side when the person's own file alone had something. */
export function onlyMissing(paragraphs: Array<{ kind?: string }>): boolean {
  return paragraphs.length === 1 && paragraphs[0].kind === "missing_part";
}

/** Per-turn additions on GET /conversations/:id (completed assistant messages). */
export type ChatTurnExtras = {
  /** The request the turn was sent as. A page whose reply was lost knows its turn, and what became of it, by this. */
  requestId?: string;
  /**
   * The one document the question was asked about: only that one was searched. Sent only while the person can read it.
   */
  scopeDocumentId?: string;
  /** What the person's own file said, when the question was asked with one. Absent when it wasn't. */
  file?: ChatFileAnswer;
  /** The question was about one document, which the person can't read any more or whose access couldn't be checked. */
  scopeHidden?: true;
  /** That document's title today, when nothing was found in it and the person can still read it. */
  scopeTitle?: string;
  /** Stored answer type, never collapsed. Null for failed turns. */
  answerType: ConversationAnswerType | null;
  latencyMs: number | null;
  passagesRetrieved: number | null;
  feedback: FeedbackValue | null;
  feedbackReason?: FeedbackReason | null;
  /** An open request covers this refusal's question. */
  documentRequested: boolean;
  /**
   * How the person's request for this refusal's question ended. `refusedAgain`: this refusal came after the outcome,
   * so the outcome doesn't speak for it and the document can be requested again.
   */
  requestOutcome?: { outcome: RequestOutcome; refusedAgain: boolean };
  /**
   * A refusal's closest documents, at most three. Only ones the reader can read now, with today's titles. Absent when
   * there are none.
   */
  closestDocuments?: ClosestDocument[];
  /** The proposed action of this message, owner-only. */
  approval?: ApprovalView;
  /**
   * Cited documents whose live version no longer says what this answer took from them. Only ones the reader can read
   * now: a document that's gone or restricted is never listed. Absent when there are none.
   */
  changedDocumentIds?: string[];
  /** What the run did, from its stored trace: names and durations only. Absent when no trace was stored. */
  steps?: ChatStepsView;
};

/** A finished turn's steps for "Searched N times, M steps": no ids, scores or text. */
export type ChatStepsView = {
  searches: number;
  steps: Array<{ step: TurnStepName; durationMs: number | null }>;
};

/** The conversation's newest turn while it is still running: what a reloaded page reattaches to. */
export type RunningTurnView = {
  requestId: string;
  question: string;
  /** When the turn was stored (ms). */
  startedAt: number;
  /** The failed turn it retries, by its message id: still among the chat's turns, for the page to leave out. */
  retryOf?: string;
  /** The first of the chat's turns asked after it, by its message id: it stands above that one. None: it's the last. */
  before?: string;
};

export type ChatTurnView = ChatTurn & ChatTurnExtras;
export type ConversationView = Omit<Conversation, "turns"> & {
  turns: ChatTurnView[];
  running?: RunningTurnView | null;
};
