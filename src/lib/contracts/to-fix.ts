import type { FeedbackReason } from "./chat";
import type { RequestOutcome } from "./document-requests";

/** How far back To fix looks for questions with no answer, down votes and who read a document. */
export const TO_FIX_DAYS = 30;
/** The most problems one page lists, the ones that affect most people. */
export const TO_FIX_MAX = 100;

/** A document an admin can read, as To fix names it. */
export type ToFixDocument = {
  id: string;
  title: string;
  fileName: string;
  /** It comes from a connector: it's corrected at its source, then synced. */
  synced: boolean;
  /** The open draft already changes it, so nothing else can until the draft goes live or is discarded. */
  inDraft: boolean;
};

/** One question people got no answer to, asked an admin about, or got a bad answer to. */
export type ToFixQuestion = {
  kind: "question";
  id: string;
  /** The newest wording first. */
  wordings: string[];
  /** What was asked just before it in each chat, the newest first. */
  askedAfter: string[];
  /** Different people it affects, counted once each. */
  people: number;
  /** Of those, the ones who got no answer or sent a request. */
  noAnswer: number;
  /** Open requests: exactly what closing the question resolves. */
  requestIds: string[];
  /** Down votes, one per person, by the reason they gave. */
  votes: { reason: FeedbackReason | null; people: number }[];
  lastAt: number;
  /** The document the bad answers cited most, when this admin can read it. */
  document: ToFixDocument | null;
  /** A fix for it is in the open draft. */
  waiting: boolean;
};

/** A document past its Review by date. */
export type ToFixOverdue = {
  kind: "overdue";
  id: string;
  document: ToFixDocument;
  reviewBy: string;
  /** Different people an answer cited it to. */
  people: number;
};

export type ToFixItem = ToFixQuestion | ToFixOverdue;

/** GET /admin/to-fix. Only what this admin can read is listed or counted. */
export type ToFixResponse = {
  generatedAt: number;
  /** The ones that affect most people first, then those whose fix waits in the draft. */
  items: ToFixItem[];
  /** A draft is open: a fix joins it, and readers see it once it's promoted. */
  draftOpen: boolean;
  /** False in the public demo, where nothing shared can change. */
  canAct: boolean;
};

/** GET /admin/to-fix/summary: problems with no fix on its way. */
export type ToFixSummaryResponse = { questions: number; documents: number };

/**
 * POST /admin/to-fix/close. Answered and declined resolve the named requests, and the people who sent them see it.
 * Dismissed is for a question nobody requested, and tells nobody. Each also puts aside what was asked up to `through`.
 */
export type CloseQuestionBody = {
  question: string;
  requestIds: string[];
  outcome: RequestOutcome | "dismissed";
  through: number;
};
/** False: another admin closed it first. */
export type CloseQuestionResponse = { closed: boolean };
