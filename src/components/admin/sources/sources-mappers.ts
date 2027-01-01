import { utcDayLabel } from "@/lib/format";
import { isReviewOverdue } from "@/lib/document-dates";
import { driveSyncErrorMessage } from "@/lib/contracts/drive-connector";
import { driveHref } from "@/lib/drive-href";
import { departmentLabel, roleLabel } from "@/lib/labels";
import type {
  ActiveGenerationView,
  DraftGenerationView,
  HistoryEntryView,
  PastGenerationView,
  SourceCounts,
  SourceFilter,
  SourceRowView,
} from "@/lib/contracts/admin-manage-view";
import { DRAFT_LIVE_RECALL_FLOOR } from "@/lib/ingest/draft-floors";
import { isUploadErrorCode, uploadErrorMessage } from "@/lib/ingest/error-codes";
import type {
  DraftHistoryEntry,
  PastGeneration,
  SourcesDocument,
  SourcesDraft,
  SourcesResponse,
  SyncHistoryEntry,
  UploadReaders,
} from "@/lib/contracts/sources";

function readersLabel(readers: SourcesDocument["readers"]): string {
  if (readers.kind === "everyone") return "Everyone";
  if (readers.kind === "private") return "Private";
  return readers.names.map(readers.kind === "roles" ? roleLabel : departmentLabel).join(", ");
}

/** Closed check codes (src/lib/ingest/draft-checks.ts decideChecks) to plain language. */
const CHECK_FAILURES: Record<string, string> = {
  RECONCILIATION_FAILED: "The search index doesn't match the draft.",
  ACL_LEAK: "A document would be readable by someone who shouldn't see it.",
  ACL_PARITY: "Reader rules don't match for a document in this draft.",
  RETRIEVAL_UNAVAILABLE: "Search couldn't be tested.",
  RECALL_BELOW_FLOOR: "Search quality dropped below the accepted floor.",
  NOTHING_ADDED: "No file in this draft could be added.",
  INTERNAL: "Something went wrong while building this draft. Start it again.",
};

/** The failures an admin can run the checks again for, said with what to do. */
const RERUN: Record<string, string> = {
  RECONCILIATION_FAILED: "The search index hadn't caught up with the draft. Run the checks again.",
  RETRIEVAL_UNAVAILABLE: "Search couldn't be tested. Run the checks again in a few minutes.",
};

const DOT = " · ";

/** Two decimals, rounded down (never shown better than it is); the epsilon only absorbs float noise like 0.29 * 100. */
function recallLabel(recall: number): string {
  const shown = (Math.floor(recall * 100 + 1e-9) / 100).toFixed(2);
  return `${shown} (floor ${DRAFT_LIVE_RECALL_FLOOR.toFixed(2)})`;
}

/** A document its own title doesn't bring up may still be fine, so this only says where to look. */
function missedTitles(search: { searched: number; missed: number } | null): string | null {
  if (!search || search.missed === 0) return null;
  const tried = search.searched === 1 ? "the 1 document" : `${search.missed} of the ${search.searched} documents`;
  return `Searching by title didn't bring up ${tried} we tried. That's common for scans and near-copies, so you can still promote.`;
}

/** What the draft changes, in words: "2 documents, 14 chunks", "1 deleted", "1 with new readers or dates". */
function draftSize(draft: SourcesDraft, chunks = `, ${draft.totalChunks} chunks`): string {
  const documents = `${draft.documents} ${draft.documents === 1 ? "document" : "documents"}${chunks}`;
  const parts = [
    ...(draft.removed > 0 ? [`${draft.removed} deleted`] : []),
    ...(draft.changed > 0 ? [`${draft.changed} with new readers or dates`] : []),
  ];
  // "0 documents" is only the news when nothing else changed.
  return (draft.documents > 0 || parts.length === 0 ? [documents, ...parts] : parts).join(DOT);
}

function mapDraft(draft: SourcesDraft): DraftGenerationView {
  const size = draftSize(draft);
  if (draft.state === "checking") {
    return { state: "checking", id: draft.id, summary: size, slow: draft.slowChecks };
  }
  if (draft.state === "building") {
    return {
      state: "building",
      id: draft.id,
      label: draft.kind === "reindex" ? "Re-index draft" : "Draft",
      embeddedChunks: draft.embeddedChunks,
      totalChunks: draft.totalChunks,
      summary: [
        ...(draft.totalChunks > 0 ? [`Embedding ${draft.embeddedChunks} of ${draft.totalChunks} chunks`] : []),
        draftSize(draft, ""),
        ...(draft.failedFiles > 0 ? [`${draft.failedFiles} failed`] : []),
      ].join(DOT),
    };
  }
  if (draft.state === "checks_passed") {
    const parts = [size];
    if (draft.checks) {
      if (draft.checks.reconciled) parts.push("reconciled");
      parts.push(`ACL leaks ${draft.checks.aclLeaks}`);
      if (draft.checks.liveRecall !== null) parts.push(`live recall ${recallLabel(draft.checks.liveRecall)}`);
    }
    const missed = missedTitles(draft.checks?.titleSearch ?? null);
    return { state: "checks_passed", id: draft.id, summary: parts.join(DOT), ...(missed ? { warning: missed } : {}) };
  }
  if (draft.state === "checks_paused") {
    return { state: "paused", id: draft.id, summary: "Checks are paused for today. They resume tomorrow." };
  }
  if (draft.state === "failed") {
    return { state: "checks_failed", id: draft.id, summary: "The draft couldn't be built.", canRerun: false };
  }
  const code = draft.checks?.errorCode ?? "";
  return {
    state: "checks_failed",
    id: draft.id,
    summary: (draft.canRerunChecks ? RERUN[code] : null) ?? CHECK_FAILURES[code] ?? "The checks didn't pass.",
    canRerun: draft.canRerunChecks,
  };
}

/** The readers an admin picks from, for a document's current readers. Private documents have none. */
function pickableReaders(readers: SourcesDocument["readers"]): UploadReaders | null {
  if (readers.kind === "everyone") return { kind: "everyone" };
  if (readers.kind === "departments" || readers.kind === "roles") return { kind: readers.kind, names: readers.names };
  return null;
}

const PENDING_LABEL: Record<NonNullable<SourcesDocument["pendingChange"]>, string> = {
  remove: "Removed in the draft",
  readers: "New readers or dates in the draft",
};

function mapRow(document: SourcesDocument): SourceRowView {
  const isPrivate = document.readers.kind === "private";
  return {
    id: document.id,
    title: isPrivate ? null : document.title,
    // A synced file names its repository or Drive folder, so "docs/setup.md" isn't mistaken for an upload.
    fileName: isPrivate ? null : [document.source, document.fileName].filter(Boolean).join(" · ") || null,
    originalUrl: isPrivate ? undefined : (driveHref(document.sourceUrl) ?? undefined),
    errorMessage: document.errorMessage ?? null,
    department: document.department ? departmentLabel(document.department) : "None",
    readers: readersLabel(document.readers),
    chunks: document.status === "failed" ? null : document.chunks,
    updatedLabel: utcDayLabel(document.updatedAt),
    status: document.status,
    draftReady: document.draftReady === true && !isPrivate,
    changeableReaders: document.changeable && !document.pendingChange ? pickableReaders(document.readers) : null,
    dates: { effectiveDate: document.effectiveDate, reviewBy: document.reviewBy },
    reviewOverdue: isReviewOverdue(document.reviewBy),
    pendingLabel: document.pendingChange ? PENDING_LABEL[document.pendingChange] : null,
  };
}

function liveLabel({ promotedAt, replacedAt }: PastGeneration): string {
  const until = utcDayLabel(replacedAt);
  if (promotedAt === null) return `Replaced ${until}`;
  const from = utcDayLabel(promotedAt);
  return from === until ? `Live on ${from}` : `Live ${from} to ${until}`;
}

function mapPastGeneration(generation: PastGeneration): PastGenerationView {
  return {
    id: generation.id,
    liveLabel: liveLabel(generation),
    emptied: generation.emptied,
    documents: generation.documents,
    chunks: generation.chunks,
    promotedBy: generation.promotedBy,
    comesBack: generation.comesBack,
    readersChanged: generation.readersChanged,
  };
}

/** Closed sync error codes (workers/ingestion/src/sync-job.ts) to plain language. Others show their code alone. */
const SYNC_FAILURES: Record<string, string> = {
  TOKEN_REJECTED: "GitHub rejected the token.",
  BRANCH_NOT_FOUND: "GitHub has no such branch.",
  RATE_LIMITED: "GitHub was rate limiting the token.",
  GITHUB_UNAVAILABLE: "GitHub couldn't be reached.",
  DRAFT_BUSY: "Another draft was open.",
  BASE_CHANGED: "A promotion landed while it ran.",
  DISCARDED: "Its draft was discarded.",
  TIMED_OUT: "It didn't finish within two hours.",
  CONNECTOR_REVOKED: "GitHub was disconnected.",
  SYNC_TOO_LARGE: "The repository had too many files to sync.",
  SYNC_CLOSED: "The sync had already closed.",
  KEY_UNAVAILABLE: "The connector key wasn't available.",
  TOKEN_UNREADABLE: "The stored token couldn't be read.",
  REPOSITORY_MOVED: "GitHub redirected the repository, so it may have moved.",
  DRAFT_CLOSED: "Its draft closed while it ran.",
  TREE_TRUNCATED: "GitHub cut the file list short.",
  LISTING_INVALID: "GitHub sent a file list that couldn't be read.",
  READ_FAILED: "A file couldn't be read. Sync again in a few minutes.",
  INDEX_UNAVAILABLE: "The search index couldn't be reached. Sync again in a few minutes.",
  MODELS_UNAVAILABLE: "The AI service wasn't available. Overview says why. Sync again once that's fixed.",
  NOT_RECEIVED: "A file never arrived. Sync again.",
  INTERNAL: "Something went wrong during the sync.",
};

/** Why a GitHub sync failed, for people; null for a code with no copy. Sources history and Settings both say it. */
export function syncFailureMessage(code: string): string | null {
  return Object.hasOwn(SYNC_FAILURES, code) ? SYNC_FAILURES[code] : null;
}

const DRAFT_OUTCOME: Record<DraftHistoryEntry["outcome"], { label: string; tone: HistoryEntryView["tone"] }> = {
  promoted: { label: "Promoted", tone: "success" },
  discarded: { label: "Discarded", tone: "neutral" },
  failed: { label: "Failed", tone: "danger" },
};

function mapDraftHistory(entry: DraftHistoryEntry): HistoryEntryView {
  // A discard keeps the check code that likely led to it; a failure says what failed.
  const code = entry.outcome === "failed" ? entry.errorCode : entry.checksErrorCode;
  const detail = code
    ? entry.outcome === "failed"
      ? (CHECK_FAILURES[code] ?? (isUploadErrorCode(code) ? uploadErrorMessage(code)! : null))
      : (CHECK_FAILURES[code] ?? null)
    : null;
  return {
    id: entry.id,
    title: entry.kind === "reindex" ? "Re-index" : "Upload draft",
    dateLabel: utcDayLabel(entry.closedAt),
    outcome: DRAFT_OUTCOME[entry.outcome].label,
    tone: DRAFT_OUTCOME[entry.outcome].tone,
    detail,
    code: code ?? null,
  };
}

const SYNC_OUTCOME: Record<SyncHistoryEntry["status"], { label: string; tone: HistoryEntryView["tone"] }> = {
  queued: { label: "Queued", tone: "neutral" },
  running: { label: "Running", tone: "neutral" },
  succeeded: { label: "Synced", tone: "success" },
  no_changes: { label: "No changes", tone: "neutral" },
  failed: { label: "Failed", tone: "danger" },
};

/** Settings' words for this one point at the address shown there, so here they say where that is. */
const DRIVE_FOLDER_NOT_SHARED =
  "Useful Brain can't open this folder any more. Settings, Documents shows the address to share it with again. Nothing was removed.";

/** The words Settings uses for the same sync. */
function syncDetail({ provider, errorCode, errorItem }: SyncHistoryEntry): string | null {
  if (!errorCode) return null;
  if (provider === "drive" && errorCode === "FOLDER_NOT_SHARED") return DRIVE_FOLDER_NOT_SHARED;
  return provider === "drive" ? driveSyncErrorMessage(errorCode, errorItem) : syncFailureMessage(errorCode);
}

const skippedDetail = (files: number) =>
  `${files} ${files === 1 ? "file" : "files"} didn't sync. Settings, Documents lists ${files === 1 ? "it" : "them"} with why.`;

function mapSyncHistory(entry: SyncHistoryEntry): HistoryEntryView {
  return {
    id: entry.id,
    title: entry.name,
    dateLabel: utcDayLabel(entry.finishedAt ?? entry.createdAt),
    outcome: SYNC_OUTCOME[entry.status].label,
    tone: entry.skipped > 0 ? "neutral" : SYNC_OUTCOME[entry.status].tone,
    detail: entry.skipped > 0 ? skippedDetail(entry.skipped) : syncDetail(entry),
    code: entry.errorCode,
  };
}

export type SourcesViewModel = {
  active: ActiveGenerationView;
  draft: DraftGenerationView | null;
  rows: SourceRowView[];
  counts: SourceCounts;
  pastGenerations: PastGenerationView[];
  draftHistory: HistoryEntryView[];
  syncHistory: HistoryEntryView[];
};

export function mapSources(response: SourcesResponse): SourcesViewModel {
  const { active, draft, documents } = response;
  const rows = documents.map(mapRow);
  const count = (status: SourceRowView["status"]) => rows.filter((row) => row.status === status).length;
  return {
    active: active
      ? {
          id: active.id,
          promotedLabel: utcDayLabel(active.promotedAt),
          documents: active.documents,
          chunks: active.chunks,
          retrieval: active.retrieval === "hybrid" ? "Hybrid" : "Keyword",
        }
      : { id: "None", promotedLabel: "Never", documents: 0, chunks: 0, retrieval: "None" },
    draft: draft ? mapDraft(draft) : null,
    rows,
    counts: { all: rows.length, active: count("active"), draft: count("draft"), failed: count("failed") },
    pastGenerations: response.pastGenerations.map(mapPastGeneration),
    draftHistory: response.history.drafts.map(mapDraftHistory),
    syncHistory: response.history.syncs.map(mapSyncHistory),
  };
}

export function filterRows(rows: SourceRowView[], filter: SourceFilter, query: string): SourceRowView[] {
  const needle = query.trim().toLowerCase();
  return rows.filter((row) => {
    if (filter !== "all" && row.status !== filter) return false;
    if (!needle) return true;
    return (
      (row.title?.toLowerCase().includes(needle) ?? false) ||
      (row.fileName?.toLowerCase().includes(needle) ?? false)
    );
  });
}
