import type { FeedbackReason } from "./chat";
import type { QuestionLimit } from "./question-limits";
import type { RequestOutcome } from "./document-requests";
import type { DocumentDates, DocumentReaders } from "./library";
import type { UploadReaders } from "./sources";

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
  /** Of those, the ones who asked it about a file of their own. Nothing else is said of the file: no admin sees it. */
  withFile: number;
  /** Open requests: exactly what closing the question resolves. */
  requestIds: string[];
  /** Down votes, one per person, by the reason they gave. */
  votes: { reason: FeedbackReason | null; people: number }[];
  lastAt: number;
  /** The document the bad answers cited most, when this admin can read it. */
  document: ToFixDocument | null;
  /** The open draft holds a new version of that document, which may be the fix. */
  rewritten: boolean;
  /** A fix for it is in the open draft. */
  waiting: boolean;
  /** Every person on it asked for it and got a whole answer since. It stays until an admin closes it. */
  answeredSince: boolean;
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

/** One of two passages that can't both be right. */
export type ConflictSideView = {
  document: ToFixDocument;
  /** When the document took effect, if it says: often what settles which one is right. */
  effectiveDate: string | null;
  section: string;
  text: string;
  /** Where in `text` the words that clash are. */
  start: number;
  end: number;
};

/** Two documents that disagree. It's gone once either passage changes. */
export type ToFixConflict = {
  kind: "conflict";
  id: string;
  /** One line naming what differs. */
  difference: string;
  a: ConflictSideView;
  b: ConflictSideView;
  /** Different people an answer cited one of them to: the higher of the two. */
  people: number;
  foundAt: number;
};

export type ToFixItem = ToFixQuestion | ToFixOverdue | ToFixConflict;

/** This admin's newest check for documents that disagree. It compared only what they can read. */
export type ConflictCheck = {
  status: "running" | "done" | "failed";
  /** When it ended, or started while it runs. */
  at: number;
  /** Some passages weren't compared. */
  partial: boolean;
};

/** POST /admin/to-fix/check: compares a draft's new documents with the rest, or the whole library (null). */
export type StartCheckBody = { draftId: string | null };
export type StartCheckResponse = { check: ConflictCheck };

/** GET /admin/to-fix/draft-check?draft=...: what the check of an open draft found, before anyone promotes it. */
export type DraftCheckResponse = {
  /** Null: not checked since the draft last changed. */
  check: ConflictCheck | null;
  conflicts: ToFixConflict[];
};

/** POST /admin/to-fix/not-a-conflict: puts the pair aside until either passage changes. */
export type NotAConflictBody = { id: string };
export type NotAConflictResponse = { ok: true };

/** GET /admin/to-fix. Only what this admin can read is listed or counted. */
export type ToFixResponse = {
  generatedAt: number;
  /** The ones that affect most people first, then those whose fix waits in the draft. */
  items: ToFixItem[];
  /** A draft is open: a fix joins it, and readers see it once it's promoted. */
  draftOpen: boolean;
  /** False in the public demo, where nothing shared can change. */
  canAct: boolean;
  check: ConflictCheck | null;
};

/** GET /admin/to-fix/summary: problems with no fix on its way. */
export type ToFixSummaryResponse = { questions: number; documents: number; conflicts: number };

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

/** A passage a draft or a fix rests on. The admin may read it: nothing else is ever shown or sent to the model. */
export type FixSource = {
  documentId: string;
  title: string;
  section: string;
  text: string;
  /** Who can read the document, to warn when a new one would reach more people. */
  readers: DocumentReaders;
  /** It's in the open draft, so there's no live document to open yet. */
  inDraft?: true;
};

/** A document that changed since a question was last asked, so it may answer it now. */
export type RecentChange = {
  /** The upload or synced file that brought the change. */
  fileId: string;
  documentId: string;
  title: string;
  fileName: string;
  /** When it went live. Null: it's in the open draft. */
  liveAt: number | null;
  /** Of the people the question affects, how many can read it: the ones who'd be told. */
  readable: number;
};

/** POST /admin/to-fix/changes: the documents a question can be marked as fixed by, those in the draft first. */
export type RecentChangesBody = { question: string };
export type RecentChangesResponse = { people: number; changes: RecentChange[] };

/** POST /admin/to-fix/fixed: says one of them answers the question, wherever the fix was made. */
export type MarkFixedBody = { question: string; fileId: string };
/** `live`: the document is live, so people are told now. Otherwise once the draft is promoted. */
export type MarkFixedResponse = { ok: true; live: boolean };

/** POST /admin/to-fix/draft: a first draft of a document that answers the question. */
export type DraftAnswerBody = { question: string; askedAfter: string | null };
export type DraftAnswerResponse = {
  title: string;
  /** Markdown paragraphs with "[1]" labels into `sources` and "[Fill in: ...]" where a fact is missing. */
  body: string;
  sources: FixSource[];
  /**
   * Restricted documents the model read for it, cited or not: a title or a blank can give one away without citing it.
   * The readers start from these, and wider ones get a warning.
   */
  restricted: { title: string; readers: DocumentReaders }[];
  /** What each person who asked can read by, with no names: how many of them the chosen readers reach. */
  askers: { roles: string[]; departments: string[] }[];
  /** A daily question limit is used up, so the model wrote none of this. */
  overLimit?: QuestionLimit;
};

export const ANSWER_TITLE_MAX = 120;
export const ANSWER_BODY_MAX = 20_000;
/** New wording can add as much to the words it replaces, which can be a whole long document. */
export const fixMax = (before: string) => before.length + ANSWER_BODY_MAX;

/** POST /admin/to-fix/answer: the edited draft, as a new Markdown document in the open draft. */
export type AddAnswerBody = {
  question: string;
  title: string;
  body: string;
  readers: UploadReaders;
  dates: DocumentDates;
  idempotencyKey: string;
};
export type FixAddedResponse = { ok: true; generationId: string; documentId: string };

/**
 * How a document can be corrected: a text file here ("edit"), another format with a corrected file ("upload"), a synced
 * one where it comes from ("source").
 */
export type FixRoute = "edit" | "upload" | "source";

/** The document to correct, and the problem behind it: a question with a bad answer, or a disagreement (its id). */
export type FixTarget = { documentId: string } & ({ question: string; conflictId: null } | { question: null; conflictId: string });

/** POST /admin/to-fix/suggest: new wording for the passage behind the problem. */
export type SuggestFixBody = FixTarget;
export type SuggestFixResponse = {
  document: { id: string; title: string; fileName: string };
  /** The live version this is about. Saving sends it back: a document that changed since is refused, not overwritten. */
  version: string;
  route: FixRoute;
  section: string;
  /** The words the live document has, and where they start in its text. */
  before: string;
  at: number;
  /** What they'd say instead, with "[Fill in: ...]" where a fact is missing. Equal to `before` when nothing better is known. */
  after: string;
  sources: FixSource[];
  /** Titles of documents the model read for it that some of this document's readers can't read. */
  tooWide: string[];
  /** A daily question limit is used up, so the model suggested nothing. */
  overLimit?: QuestionLimit;
};

/** POST /admin/to-fix/fix: the accepted wording, as a new version of a text document in the open draft. */
export type AddFixBody = SuggestFixBody & { version: string; at: number; before: string; after: string; idempotencyKey: string };

/** POST /admin/to-fix/replacement: a corrected file for a document that can't be edited here. Its bytes follow. */
export type ReplacementBody = SuggestFixBody & {
  version: string;
  file: { name: string; size: number };
  idempotencyKey: string;
};
export type ReplacementResponse = FixAddedResponse & { batchId: string; fileId: string };
