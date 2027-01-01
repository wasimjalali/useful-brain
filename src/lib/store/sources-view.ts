import type {
  DraftHistoryEntry,
  DraftState,
  PastGeneration,
  SourcesActive,
  SourcesDocument,
  SourcesDraft,
  SourcesResponse,
  SourcesSummaryResponse,
  SyncHistoryEntry,
} from "../contracts/sources";
import { makesCurrentVectors } from "../embeddings/instructions";
import { uploadErrorMessage } from "../ingest/error-codes";
import { activeGenerationId, type SqlExecutor } from "./corpus-d1";
import { datesOf, type DatesRow } from "./document-catalog";
import { RERUNNABLE_FAILURES } from "./draft-state";
import { draftRevisionSql } from "./drafts";
import { readersOf } from "./library-queries";

const PRIVATE_TITLE = "Private document";
const NO_DATES = { effectiveDate: null, reviewBy: null };

type CatalogRow = {
  document_id: string;
  title: string;
  file_name: string;
  department: string | null;
  access_scope: string;
  allowed_roles: string;
  allowed_departments: string;
  chunk_count: number;
  updated_at: number;
  source_name: string | null;
  source_url: string | null;
  synced: number;
} & DatesRow;

type DraftRow = { generation_id: string; kind: "upload" | "reindex"; base_generation_id: string | null; state: string; revision: number };

/** Checks that nothing holds up are done within minutes. */
const CHECKS_SLOW_MS = 10 * 60 * 1000;

type CheckRow = {
  status: "running" | "passed" | "failed" | "paused";
  started_at: number;
  reconciled: number;
  acl_leaks: number | null;
  live_recall: number | null;
  titles_searched: number | null;
  titles_missed: number | null;
  error_code: string | null;
};

/** A connection's source name (its repository or Drive folder), so synced documents say where they came from. */
function sourceName(sourceIdSql: string): string {
  return `(SELECT s.display_name FROM sources s WHERE s.id = ${sourceIdSql} AND s.kind <> 'upload')`;
}

const CATALOG_SELECT = `SELECT c.document_id, c.title, c.file_name, c.department, c.access_scope,
  c.allowed_roles, c.allowed_departments, c.chunk_count, c.updated_at,
  c.effective_date, c.review_by,
  ${sourceName("(SELECT d.source_id FROM documents d WHERE d.id = c.document_id)")} AS source_name,
  json_extract(c.metadata, '$.source_url') AS source_url,
  EXISTS (
    SELECT 1 FROM documents d JOIN synced_sources k ON k.source_id = d.source_id
    WHERE d.id = c.document_id AND k.connected = 1
  ) AS synced
  FROM document_catalog c WHERE c.generation_id = ?`;

/**
 * Private-owner documents never show a title to anyone, admins included:
 * the row keeps its chunk count and status only.
 */
function toDocument(row: CatalogRow, status: SourcesDocument["status"]): SourcesDocument {
  const isPrivate = row.access_scope === "private";
  return {
    id: row.document_id,
    title: isPrivate ? PRIVATE_TITLE : row.title,
    fileName: isPrivate ? "" : row.file_name,
    department: isPrivate ? null : row.department,
    readers: readersOf(row),
    ...(isPrivate ? NO_DATES : datesOf(row)),
    chunks: row.chunk_count,
    updatedAt: row.updated_at,
    status,
    ...(row.source_name ? { source: row.source_name } : {}),
    ...(row.source_url && !isPrivate ? { sourceUrl: row.source_url } : {}),
    ...(status === "active" ? { changeable: !isPrivate && row.synced !== 1 } : {}),
  };
}

function draftState(generationState: string, check: CheckRow | null): DraftState {
  if (generationState === "failed") {
    return "failed";
  }
  if (generationState === "draft" || generationState === "indexing") {
    return "building";
  }
  if (check?.status === "paused") {
    return "checks_paused";
  }
  if (check?.status === "failed") {
    return "checks_failed";
  }
  if (generationState === "ready" && check?.status === "passed") {
    return "checks_passed";
  }
  return "checking";
}

async function loadActive(db: SqlExecutor, activeId: string): Promise<SourcesActive | null> {
  const [generation, counts] = await Promise.all([
    db
      .prepare(`SELECT COALESCE(promoted_at, updated_at) AS promoted_at, embedding_model FROM corpus_generations WHERE id = ?`)
      .bind(activeId)
      .first<{ promoted_at: number; embedding_model: string | null }>(),
    db
      .prepare(
      `SELECT (SELECT COUNT(*) FROM document_catalog WHERE generation_id = ?) AS documents,
              (SELECT COUNT(*) FROM chunks WHERE generation_id = ?) AS chunks,
              (SELECT COUNT(*) FROM vector_mutations
                WHERE generation_id = ? AND mutation_id NOT LIKE 'seed-%') AS mutations`,
    )
      .bind(activeId, activeId, activeId)
      .first<{ documents: number; chunks: number; mutations: number }>(),
  ]);
  if (!generation) {
    return null;
  }
  return {
    id: activeId,
    promotedAt: generation.promoted_at,
    documents: counts?.documents ?? 0,
    chunks: counts?.chunks ?? 0,
    retrieval: (counts?.mutations ?? 0) > 0 && makesCurrentVectors(generation.embedding_model) ? "hybrid" : "keyword",
  };
}

/**
 * The newest draft that is still open, or failed on its own (a discard hides it). Its revision is read here, before
 * what it holds: a change that lands in between then makes the page's Promote and Discard refuse, never act unseen.
 */
async function loadVisibleDraft(db: SqlExecutor): Promise<DraftRow | null> {
  return db
    .prepare(
      `SELECT d.generation_id, d.kind, d.base_generation_id, g.state, ${draftRevisionSql("d.generation_id")} AS revision
       FROM drafts d JOIN corpus_generations g ON g.id = d.generation_id
       WHERE g.state IN ('draft', 'indexing', 'reconciling', 'ready')
          OR (g.state = 'failed' AND COALESCE(g.error_code, '') <> 'DISCARDED')
       ORDER BY d.created_at DESC, d.rowid DESC LIMIT 1`,
    )
    .first<DraftRow>();
}

async function loadDraftSummary(db: SqlExecutor, draft: DraftRow): Promise<SourcesDraft> {
  const [check, files, reindexCounts, actions] = await Promise.all([
    db
      .prepare(
        `SELECT status, reconciled, acl_leaks, live_recall, titles_searched, titles_missed, error_code, started_at FROM draft_checks WHERE generation_id = ?`,
      )
      .bind(draft.generation_id)
      .first<CheckRow>(),
    db
      .prepare(
      `SELECT COALESCE(SUM(CASE WHEN f.stage <> 'failed' THEN COALESCE(f.chunks_embedded, 0) END), 0) AS embedded,
              COALESCE(SUM(CASE WHEN f.stage <> 'failed' THEN COALESCE(f.chunks_total, 0) END), 0) AS total,
              COALESCE(SUM(CASE WHEN f.stage <> 'failed' THEN 1 ELSE 0 END), 0) AS documents,
              COALESCE(SUM(CASE WHEN f.stage = 'failed' THEN 1 ELSE 0 END), 0) AS failed
       FROM upload_files f JOIN upload_batches b ON b.id = f.batch_id WHERE b.generation_id = ?`,
    )
      .bind(draft.generation_id)
      .first<{ embedded: number; total: number; documents: number; failed: number }>(),
    draft.kind === "reindex"
      ? db
          .prepare(
        `SELECT (SELECT COUNT(*) FROM chunks WHERE generation_id = ?) AS embedded,
                (SELECT COUNT(*) FROM chunks WHERE generation_id = ?) AS total,
                (SELECT COUNT(*) FROM document_catalog WHERE generation_id = ?) AS documents`,
      )
          .bind(draft.generation_id, draft.base_generation_id ?? "", draft.base_generation_id ?? "")
          .first<{ embedded: number; total: number; documents: number }>()
      : null,
    db
      .prepare(
        `SELECT COALESCE(SUM(kind = 'remove' AND status <> 'failed'), 0) AS removed,
                COALESCE(SUM(kind = 'readers' AND status <> 'failed'), 0) AS changed,
                COALESCE(SUM(kind = 'recheck' AND status = 'pending'), 0) AS rechecks
         FROM draft_actions WHERE generation_id = ?`,
      )
      .bind(draft.generation_id)
      .first<{ removed: number; changed: number; rechecks: number }>(),
  ]);
  let embedded = files?.embedded ?? 0;
  let total = files?.total ?? 0;
  let documents = files?.documents ?? 0;
  if (draft.kind === "reindex") {
    embedded = reindexCounts?.embedded ?? 0;
    total = reindexCounts?.total ?? 0;
    documents = reindexCounts?.documents ?? 0;
  }
  const finished = check && (check.status === "passed" || check.status === "failed");
  return {
    id: draft.generation_id,
    kind: draft.kind,
    state: draftState(draft.state, check),
    revision: draft.revision,
    embeddedChunks: embedded,
    totalChunks: total,
    documents,
    removed: actions?.removed ?? 0,
    changed: actions?.changed ?? 0,
    failedFiles: files?.failed ?? 0,
    canRerunChecks:
      draft.state === "reconciling" &&
      check?.status === "failed" &&
      RERUNNABLE_FAILURES.includes(check.error_code ?? "") &&
      !actions?.rechecks,
    ...(check?.status === "running" && Date.now() - check.started_at > CHECKS_SLOW_MS ? { slowChecks: true as const } : {}),
    ...(finished
      ? {
          checks: {
            reconciled: check.reconciled === 1,
            aclLeaks: check.acl_leaks ?? 0,
            liveRecall: check.live_recall,
            titleSearch:
              check.titles_searched === null || check.titles_missed === null
                ? null
                : { searched: check.titles_searched, missed: check.titles_missed },
            errorCode: check.error_code,
          },
        }
      : {}),
  };
}

type UploadRow = {
  id: string;
  file_name: string;
  document_id: string;
  stage: string;
  error_code: string | null;
  chunks_total: number | null;
  updated_at: number;
  access_scope: string;
  allowed_roles: string;
  allowed_departments: string;
  source_name: string | null;
  source_url: string | null;
  replaced_dates: string | null;
} & DatesRow;

async function loadDocuments(
  db: SqlExecutor,
  activeId: string | null,
  draft: DraftRow | null,
): Promise<SourcesDocument[]> {
  const draftOpen = draft !== null && draft.state !== "failed";
  const [activeRows, uploads, catalog, actions] = await Promise.all([
    activeId ? db.prepare(CATALOG_SELECT).bind(activeId).all<CatalogRow>() : null,
    draft
      ? db
          .prepare(
            `SELECT f.id, f.file_name, f.document_id, f.stage, f.error_code, f.chunks_total, f.updated_at,
                    b.access_scope, b.allowed_roles, b.allowed_departments,
                    b.effective_date, b.review_by, b.replaced_dates, f.source_url,
                    ${sourceName("b.source_id")} AS source_name
             FROM upload_files f JOIN upload_batches b ON b.id = f.batch_id
             WHERE b.generation_id = ? ORDER BY f.created_at, f.rowid`,
          )
          .bind(draft.generation_id)
          .all<UploadRow>()
      : null,
    draft ? db.prepare(CATALOG_SELECT).bind(draft.generation_id).all<CatalogRow>() : null,
    // An admin's removal or reader change shows on the active document it changes.
    draftOpen
      ? db
          .prepare(
            `SELECT document_id, kind FROM draft_actions
             WHERE generation_id = ? AND document_id IS NOT NULL AND status <> 'failed'`,
          )
          .bind(draft.generation_id)
          .all<{ document_id: string; kind: "remove" | "readers" }>()
      : null,
  ]);
  const byId = new Map<string, SourcesDocument>();
  if (activeRows) {
    for (const row of activeRows.results) {
      byId.set(row.document_id, toDocument(row, "active"));
    }
  }
  const failed: SourcesDocument[] = [];
  if (uploads && catalog) {
    const draftRows = new Map(catalog.results.map((row) => [row.document_id, row]));
    for (const file of uploads.results) {
      if (file.stage === "failed") {
        failed.push({
          id: file.id,
          title: file.file_name,
          fileName: file.file_name,
          department: null,
          readers: readersOf(file),
          ...NO_DATES,
          chunks: 0,
          updatedAt: file.updated_at,
          status: "failed",
          errorMessage: uploadErrorMessage(file.error_code ?? "INTERNAL"),
          ...(file.source_name ? { source: file.source_name } : {}),
          ...(file.source_url ? { sourceUrl: file.source_url } : {}),
        });
        continue;
      }
      const row = draftRows.get(file.document_id);
      const live = byId.get(file.document_id);
      const keepsDates = file.replaced_dates === "keep" && live && (live.effectiveDate || live.reviewBy);
      byId.set(
        file.document_id,
        row
          ? { ...toDocument(row, "draft"), ...(draftOpen && file.stage === "ready" && row.chunk_count > 0 ? { draftReady: true } : {}) }
          : {
              id: file.document_id,
              title: file.file_name,
              fileName: file.file_name,
              department: null,
              readers: readersOf(file),
              ...(keepsDates ? { effectiveDate: live.effectiveDate, reviewBy: live.reviewBy } : datesOf(file)),
              chunks: file.chunks_total ?? 0,
              updatedAt: file.updated_at,
              status: "draft",
              ...(file.source_name ? { source: file.source_name } : {}),
          ...(file.source_url ? { sourceUrl: file.source_url } : {}),
            },
      );
    }
  }
  if (actions) {
    for (const action of actions.results) {
      const document = byId.get(action.document_id);
      if (document?.status === "active") {
        byId.set(action.document_id, { ...document, pendingChange: action.kind });
      }
    }
  }
  return [...byId.values(), ...failed].sort(
    (left, right) =>
      left.title.localeCompare(right.title, undefined, { sensitivity: "base" }) ||
      left.id.localeCompare(right.id),
  );
}

const HISTORY_LIMIT = 20;

/** Archived generations, each live once. The last ones keep their rows and vectors, so they can be live again. */
async function loadPastGenerations(db: SqlExecutor): Promise<PastGeneration[]> {
  // `p` is a document of the past generation, `a` the same document in the live one.
  const live = `a.generation_id = (SELECT active_generation_id FROM corpus_state WHERE singleton = 1)
                AND a.document_id = p.document_id`;
  const rows = await db
    .prepare(
      `SELECT g.id, g.promoted_at, g.promoted_by, g.updated_at, g.emptying_since IS NOT NULL AS emptied,
              COALESCE(g.document_count, (SELECT COUNT(*) FROM document_catalog WHERE generation_id = g.id)) AS documents,
              (SELECT COUNT(*) FROM chunks WHERE generation_id = g.id) AS chunks,
              (SELECT COUNT(*) FROM document_catalog p WHERE p.generation_id = g.id
                 AND NOT EXISTS (SELECT 1 FROM document_catalog a WHERE ${live})) AS comes_back,
              (SELECT COUNT(*) FROM document_catalog p JOIN document_catalog a ON ${live}
                WHERE p.generation_id = g.id
                  AND (a.access_scope <> p.access_scope OR a.allowed_roles <> p.allowed_roles
                       OR a.allowed_departments <> p.allowed_departments)) AS readers_changed
       FROM corpus_generations g WHERE g.state = 'archived'
       ORDER BY g.updated_at DESC, g.rowid DESC LIMIT ?`,
    )
    .bind(HISTORY_LIMIT)
    .all<{
      id: string;
      promoted_at: number | null;
      promoted_by: string | null;
      updated_at: number;
      emptied: number;
      documents: number;
      chunks: number;
      comes_back: number;
      readers_changed: number;
    }>();
  return rows.results.map((row) => ({
    id: row.id,
    promotedAt: row.promoted_at,
    replacedAt: row.updated_at,
    emptied: row.emptied === 1,
    documents: row.documents,
    promotedBy: row.promoted_by,
    // What's left while it's being emptied, and the rows chats cite after that, say nothing about the whole.
    chunks: row.emptied ? 0 : row.chunks,
    comesBack: row.emptied ? 0 : row.comes_back,
    readersChanged: row.emptied ? 0 : row.readers_changed,
  }));
}

/** Closed drafts with how they ended, and the code their checks failed with, so a discard keeps the reason. */
async function loadDraftHistory(db: SqlExecutor): Promise<DraftHistoryEntry[]> {
  const rows = await db
    .prepare(
      `SELECT d.generation_id, d.kind, d.created_at, d.closed_at, g.state, g.error_code,
              c.error_code AS checks_error_code
       FROM drafts d JOIN corpus_generations g ON g.id = d.generation_id
       LEFT JOIN draft_checks c ON c.generation_id = d.generation_id
       WHERE d.closed_at IS NOT NULL
       ORDER BY d.closed_at DESC, d.rowid DESC LIMIT ?`,
    )
    .bind(HISTORY_LIMIT)
    .all<{
      generation_id: string;
      kind: "upload" | "reindex";
      created_at: number;
      closed_at: number;
      state: string;
      error_code: string | null;
      checks_error_code: string | null;
    }>();
  return rows.results.map((row) => ({
    id: row.generation_id,
    kind: row.kind,
    createdAt: row.created_at,
    closedAt: row.closed_at,
    outcome:
      row.state === "active" || row.state === "archived"
        ? "promoted"
        : row.error_code === "DISCARDED"
          ? "discarded"
          : "failed",
    errorCode: row.state === "failed" ? row.error_code : null,
    checksErrorCode: row.checks_error_code,
  }));
}

/** GitHub's and Drive's syncs as one list. Each side is cut to the limit before they're merged. */
async function loadSyncHistory(db: SqlExecutor): Promise<SyncHistoryEntry[]> {
  const rows = await db
    .prepare(
      `SELECT * FROM (
         SELECT id, 'github' AS provider, owner || '/' || repo AS name, status, error_code, NULL AS error_item,
                0 AS skipped, created_at, finished_at
         FROM connector_syncs ORDER BY created_at DESC, rowid DESC LIMIT ?
       )
       UNION ALL
       SELECT * FROM (
         SELECT s.id, 'drive' AS provider, f.name, s.status, s.error_code, s.error_item,
                CASE WHEN s.id = (
                  SELECT n.id FROM drive_syncs n
                  WHERE n.drive_folder_id = s.drive_folder_id AND n.status IN ('succeeded', 'no_changes')
                  ORDER BY n.created_at DESC, n.rowid DESC LIMIT 1
                ) THEN (SELECT COUNT(*) FROM drive_file_issues i WHERE i.drive_folder_id = s.drive_folder_id) ELSE 0 END AS skipped,
                s.created_at, s.finished_at
         FROM drive_syncs s JOIN drive_folders f ON f.id = s.drive_folder_id
         ORDER BY s.created_at DESC, s.rowid DESC LIMIT ?
       )
       ORDER BY created_at DESC, id DESC LIMIT ?`,
    )
    .bind(HISTORY_LIMIT, HISTORY_LIMIT, HISTORY_LIMIT)
    .all<{
      id: string;
      provider: SyncHistoryEntry["provider"];
      name: string;
      status: SyncHistoryEntry["status"];
      error_code: string | null;
      error_item: string | null;
      skipped: number;
      created_at: number;
      finished_at: number | null;
    }>();
  return rows.results.map((row) => ({
    id: row.id,
    provider: row.provider,
    name: row.name,
    status: row.status,
    errorCode: row.error_code,
    errorItem: row.error_item,
    skipped: row.skipped,
    createdAt: row.created_at,
    finishedAt: row.finished_at,
  }));
}

/** The active generation's facts, without reading the document list or history. */
export async function buildSourcesSummary(db: SqlExecutor): Promise<SourcesSummaryResponse> {
  const activeId = await activeGenerationId(db);
  return { active: activeId ? await loadActive(db, activeId) : null };
}

export async function buildSourcesView(db: SqlExecutor): Promise<SourcesResponse> {
  // Two waves of reads: what doesn't depend on the active generation or the draft, then what does.
  const [activeId, draftRow, pastGenerations, drafts, syncs] = await Promise.all([
    activeGenerationId(db),
    loadVisibleDraft(db),
    loadPastGenerations(db),
    loadDraftHistory(db),
    loadSyncHistory(db),
  ]);
  const [active, draft, documents] = await Promise.all([
    activeId ? loadActive(db, activeId) : null,
    draftRow ? loadDraftSummary(db, draftRow) : null,
    loadDocuments(db, activeId, draftRow),
  ]);
  return { active, draft, documents, pastGenerations, history: { drafts, syncs } };
}
