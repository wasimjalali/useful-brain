/** Wire contracts for Sources, uploads and the draft pipeline (admin only). */

import type { DocumentDates, DocumentReaders, DocumentResponse } from "./library";

export type UploadReaders =
  | { kind: "everyone" }
  | { kind: "departments"; names: string[] }
  | { kind: "roles"; names: string[] };

/** The one upload size limit: the upload dialog, the web PUT route, Brain and ingestion all check it. */
export const UPLOAD_MAX_BYTES = 25 * 1024 * 1024;
/** The file types an upload takes, lower case and without the dot. */
export const UPLOAD_EXTENSIONS = ["pdf", "docx", "xlsx", "csv", "png", "jpg", "jpeg", "webp", "md", "markdown", "txt"] as const;

export type UploadRequest = {
  readers: UploadReaders;
  idempotencyKey: string;
  files: { name: string; size: number }[];
  /** One pair for the whole batch. Absent: no dates. */
  dates?: DocumentDates;
  /**
   * For files that replace a document with dates: `keep` leaves each such document its own old pair, `replace` gives it
   * the batch's (which clears them when the batch has none). Without it, an upload that would change such dates is
   * answered with `UploadDatesNeeded` and creates nothing.
   */
  replacedDates?: ReplacedDatesChoice;
};

export type ReplacedDatesChoice = "keep" | "replace";

export type UploadCreated = {
  batchId: string;
  files: { id: string; name: string }[];
};

/** Nothing was created: these files replace documents whose dates (given here) differ from the batch's. */
export type UploadDatesNeeded = { datesNeeded: ({ name: string } & DocumentDates)[] };

/** `POST /admin/uploads`. Ask, then send the same request again with `replacedDates`. */
export type UploadResponse = UploadCreated | UploadDatesNeeded;

export type UploadStage = "parsing" | "chunking" | "embedding" | "ready" | "failed";

/** Closed set. The human message for each code lives in src/lib/ingest/error-codes.ts. */
export const UPLOAD_ERROR_CODES = [
  "UNSUPPORTED_FORMAT",
  "FILE_TOO_LARGE",
  "EMPTY_FILE",
  "NO_TEXT",
  "TOO_MANY_PAGES",
  "IMAGE_TOO_LARGE",
  "PAGE_TOO_HEAVY",
  "PAGE_UNREADABLE",
  "TEXT_TOO_LARGE",
  "ARCHIVE_TOO_LARGE",
  "CORRUPT_FILE",
  "TIMED_OUT",
  "INDEX_UNAVAILABLE",
  "MODELS_UNAVAILABLE",
  "DRAFT_CLOSED",
  "NOT_RECEIVED",
  "READ_FAILED",
  "INTERNAL",
] as const;
export type UploadErrorCode = (typeof UPLOAD_ERROR_CODES)[number];

export type UploadStatus = {
  batchId: string;
  files: {
    id: string;
    name: string;
    stage: UploadStage;
    errorMessage?: string;
  }[];
};

export type UploadFileAccepted = { ok: true; stage: "parsing" };

export type DraftState =
  | "building"
  | "checking"
  | "checks_passed"
  | "checks_failed"
  | "checks_paused"
  | "failed";

export type SourcesActive = {
  id: string;
  promotedAt: number;
  documents: number;
  chunks: number;
  retrieval: "hybrid" | "keyword";
};

export type SourcesDraft = {
  id: string;
  kind: "upload" | "reindex";
  state: DraftState;
  /** Goes up with every change added to the draft. Promote and discard name the one the admin saw. */
  revision: number;
  embeddedChunks: number;
  totalChunks: number;
  /** Files added or replaced. A re-index: every document. */
  documents: number;
  /** Documents an admin deleted, and ones they gave new readers or dates. */
  removed: number;
  changed: number;
  failedFiles: number;
  checks?: {
    reconciled: boolean;
    aclLeaks: number;
    /** Null where the Brightwell questions aren't asked, as on a company's own install. */
    liveRecall: number | null;
    /** Documents searched for by their own title, and how many didn't come up. Null when none were searched for. */
    titleSearch: { searched: number; missed: number } | null;
    errorCode: string | null;
  };
  /** The checks failed because the search index hadn't caught up: they can run again without rebuilding. */
  canRerunChecks: boolean;
  /** Its checks have run for over 10 minutes: a service didn't answer, so they wait and try again by themselves. */
  slowChecks?: true;
};

export type SourcesDocument = {
  id: string;
  title: string;
  fileName: string;
  department: string | null;
  readers: DocumentReaders;
  chunks: number;
  updatedAt: number;
  status: "active" | "draft" | "failed";
  errorMessage?: string;
  /** The repository or Drive folder a synced document came from. Absent for uploads. */
  source?: string;
  /** The page of a Drive file, to open its original. */
  sourceUrl?: string;
  /** An active document an admin can remove or give new readers through the draft: not private, not synced. */
  changeable?: boolean;
  /** A file of the open draft whose text has been read and holds something to search, so it can be opened before the draft goes live. */
  draftReady?: boolean;
  /** What the open draft does to this active document. `readers` covers its dates too. */
  pendingChange?: "remove" | "readers";
} & DocumentDates;

/** A generation that was live before. The last ones are kept, so readers can be pointed back at them. */
export type PastGeneration = {
  id: string;
  /** When it last went live. Null when that predates the record. */
  promotedAt: number | null;
  /** When another generation replaced it. */
  replacedAt: number;
  /** True once its documents were deleted to save space: it can't be rolled back to any more. */
  emptied: boolean;
  /** How many it holds, or held before it was emptied. */
  documents: number;
  /** 0 once emptied. */
  chunks: number;
  /** Who made it live, when recorded. */
  promotedBy: string | null;
  /** Documents it holds that the live generation doesn't: rolling back brings them back. */
  comesBack: number;
  /** Documents whose readers differ from the live generation's: rolling back restores the old ones. */
  readersChanged: number;
};

export type DraftHistoryEntry = {
  id: string;
  kind: "upload" | "reindex";
  createdAt: number;
  closedAt: number;
  outcome: "promoted" | "discarded" | "failed";
  /** Why the draft failed, when it did (an upload error code or DISCARDED). */
  errorCode: string | null;
  /** The code its checks failed with, kept after a discard. */
  checksErrorCode: string | null;
};

export type SyncHistoryEntry = {
  id: string;
  provider: "github" | "drive";
  /** GitHub's owner/repo, or the Drive folder's name. */
  name: string;
  status: "queued" | "running" | "succeeded" | "no_changes" | "failed";
  errorCode: string | null;
  /** The Drive item a Drive error is about. */
  errorItem: string | null;
  /** Files a Drive folder's newest sync left out. Only the newest one's are kept, so it's 0 on any other. */
  skipped: number;
  createdAt: number;
  finishedAt: number | null;
};

export type SourcesResponse = {
  active: SourcesActive | null;
  draft: SourcesDraft | null;
  documents: SourcesDocument[];
  /** Newest first. */
  pastGenerations: PastGeneration[];
  /** Closed drafts and connector syncs, newest first. */
  history: { drafts: DraftHistoryEntry[]; syncs: SyncHistoryEntry[] };
};

/** `GET /admin/sources/summary` (admin only): the active generation alone, for pages that list nothing. */
export type SourcesSummaryResponse = Pick<SourcesResponse, "active">;

/** `GET /admin/drafts/:id/documents/:documentId`. An admin who isn't among the file's readers learns only that. */
export type DraftDocumentResponse = { readable: true; document: DocumentResponse } | { readable: false };

export type DraftActionResponse = { ok: true; generationId: string };
export type ReindexResponse = { ok: true; generationId: string };
/** `dates`: the ones the change gives the document, when it sets them. */
export type DocumentChangeResponse = { ok: true; generationId: string; actionId: string; dates?: DocumentDates };
export type RollbackResponse = { ok: true; generationId: string };
/** `dates` sets both dates (null clears one). Absent: the document keeps the dates it has. */
export type DocumentReadersRequest = { readers: UploadReaders; dates?: DocumentDates };
