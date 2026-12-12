import type { UploadAcl } from "../ingest/upload-validation";
import { adminAuditStatement, audited, AuditSql, type SqlCondition } from "./admin-audit";
import { newBoundedId } from "./conversations";
import type { AdminChange, SqlExecutor } from "./corpus-d1";

/**
 * Admin changes that go through the draft (migration corpus 0008): remove a
 * document, change a document's readers, re-run a draft's checks. Brain records
 * the request and its audit row in one batch; the ingestion workflow applies it
 * to the draft's own rows and then lets the draft finish, so the change passes
 * the same reconciliation and ACL checks as an upload before anyone can promote
 * it. Nothing here touches the active generation.
 */

export type DraftActionKind = "remove" | "readers" | "recheck";

export type DraftActionRow = {
  id: string;
  generation_id: string;
  kind: DraftActionKind;
  document_id: string | null;
  access_scope: UploadAcl["accessScope"] | null;
  allowed_roles: string | null;
  allowed_departments: string | null;
  status: "pending" | "done" | "failed";
  error_code: string | null;
  requested_by: string;
  created_at: number;
  finished_at: number | null;
};

export type DocumentChange = { kind: "remove" } | { kind: "readers"; acl: UploadAcl };

type Statement = ReturnType<SqlExecutor["prepare"]>;

/** The draft is an upload draft still building, and its finalization was not claimed yet. */
const BUILDING_UPLOAD_DRAFT = `EXISTS (
  SELECT 1 FROM drafts d JOIN corpus_generations g ON g.id = d.generation_id
  WHERE d.generation_id = ? AND d.closed_at IS NULL AND d.kind = 'upload'
    AND d.finalize_owner IS NULL AND g.state IN ('draft', 'indexing')
)`;

/** Something in the draft already holds the document: a live upload or another admin change. */
const DOCUMENT_HELD = `(
  EXISTS (
    SELECT 1 FROM upload_files f JOIN upload_batches b ON b.id = f.batch_id
    WHERE b.generation_id = ? AND f.document_id = ? AND f.stage <> 'failed'
  )
  OR EXISTS (SELECT 1 FROM draft_actions WHERE generation_id = ? AND document_id = ?)
)`;

function readersOfAction(row: DraftActionRow): UploadAcl | null {
  if (row.kind !== "readers" || !row.access_scope) {
    return null;
  }
  return {
    accessScope: row.access_scope,
    allowedRoles: JSON.parse(row.allowed_roles ?? "[]") as string[],
    allowedDepartments: JSON.parse(row.allowed_departments ?? "[]") as string[],
  };
}

function sameChange(row: DraftActionRow, change: DocumentChange): boolean {
  if (row.kind !== change.kind || row.status === "failed") {
    return false;
  }
  if (change.kind === "remove") {
    return true;
  }
  return JSON.stringify(readersOfAction(row)) === JSON.stringify(change.acl);
}

export type DocumentChangeOutcome =
  | { status: "requested" | "already_requested"; actionId: string }
  | { status: "refused"; reason: "document_in_draft" | "draft_busy" };

/**
 * Records a removal or a reader change of one document in the open upload
 * draft, with its audit row, in one batch guarded on the draft still building
 * and nothing else in it holding the document. The same request again (a retry)
 * answers with the first one's id and writes nothing.
 */
export async function requestDocumentChange(
  db: SqlExecutor,
  input: { generationId: string; documentId: string; change: DocumentChange; by: AdminChange; now?: number },
): Promise<DocumentChangeOutcome> {
  const now = input.now ?? Date.now();
  const { generationId, documentId, change } = input;
  const actionId = newBoundedId("da");
  const acl = change.kind === "readers" ? change.acl : null;
  const guard: SqlCondition = {
    sql: `${BUILDING_UPLOAD_DRAFT} AND NOT ${DOCUMENT_HELD}`,
    params: [generationId, generationId, documentId, generationId, documentId],
  };
  const audit = adminAuditStatement(
    db,
    {
      adminPrincipalId: input.by.adminPrincipalId,
      action: change.kind === "remove" ? "document.remove" : "document.readers",
      targetType: "document",
      targetId: documentId,
      // The readers the live generation gives the document, read inside the batch.
      before: new AuditSql(
        `SELECT json_object('accessScope', access_scope, 'allowedRoles', json(allowed_roles),
                            'allowedDepartments', json(allowed_departments))
         FROM document_catalog
         WHERE generation_id = (SELECT active_generation_id FROM corpus_state WHERE singleton = 1) AND document_id = ?`,
        [documentId],
      ),
      after: { generationId, ...(acl ? { readers: acl } : { removed: true }) },
      requestId: input.by.requestId,
    },
    guard,
    now,
  );
  const results = await db.batch([
    audit.statement as unknown as Statement,
    db
      .prepare(
        `INSERT INTO draft_actions (
           id, generation_id, kind, document_id, access_scope, allowed_roles, allowed_departments,
           status, requested_by, created_at
         ) SELECT ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ? WHERE ${audit.ifAudited.sql}`,
      )
      .bind(
        actionId,
        generationId,
        change.kind,
        documentId,
        acl?.accessScope ?? null,
        acl ? JSON.stringify(acl.allowedRoles) : null,
        acl ? JSON.stringify(acl.allowedDepartments) : null,
        input.by.adminPrincipalId,
        now,
        ...(audit.ifAudited.params as string[]),
      ),
  ]);
  if (audited(results)) {
    return { status: "requested", actionId };
  }
  const existing = await db
    .prepare(`SELECT * FROM draft_actions WHERE generation_id = ? AND document_id = ?`)
    .bind(generationId, documentId)
    .first<DraftActionRow>();
  if (existing && sameChange(existing, change)) {
    return { status: "already_requested", actionId: existing.id };
  }
  const held = await db
    .prepare(`SELECT 1 AS held WHERE ${DOCUMENT_HELD}`)
    .bind(generationId, documentId, generationId, documentId)
    .first<{ held: number }>();
  return { status: "refused", reason: held ? "document_in_draft" : "draft_busy" };
}

export type RecheckOutcome =
  | { status: "requested" | "already_requested"; actionId: string }
  | { status: "refused"; reason: "not_recheckable" | "budget" };

/**
 * Re-runs the checks of a draft whose reconciliation failed (the index was
 * still catching up when the bounded wait ended). One batch: the audit row, the
 * action and the check row back to running, guarded on the draft being open,
 * still reconciling, failed on RECONCILIATION_FAILED and within today's check
 * budget. Nothing is re-embedded: the workflow only reconciles and checks again.
 */
export async function requestRecheck(
  db: SqlExecutor,
  input: {
    generationId: string;
    by: AdminChange;
    /** Start of the budget window and the runs it allows (src/lib/ingest/draft-checks.ts). */
    budget: { since: number; limit: number };
    now?: number;
  },
): Promise<RecheckOutcome> {
  const now = input.now ?? Date.now();
  const { generationId } = input;
  const pendingRecheck = () =>
    db
      .prepare(`SELECT id FROM draft_actions WHERE generation_id = ? AND kind = 'recheck' AND status = 'pending'`)
      .bind(generationId)
      .first<{ id: string }>();
  const pending = await pendingRecheck();
  if (pending) {
    return { status: "already_requested", actionId: pending.id };
  }
  const recheckable = `EXISTS (
      SELECT 1 FROM drafts d JOIN corpus_generations g ON g.id = d.generation_id
      JOIN draft_checks c ON c.generation_id = d.generation_id
      WHERE d.generation_id = ? AND d.closed_at IS NULL AND g.state = 'reconciling'
        AND c.status = 'failed' AND c.error_code = 'RECONCILIATION_FAILED'
    )`;
  const withinBudget = `(SELECT COUNT(*) FROM draft_checks
      WHERE started_at >= ? AND status <> 'paused' AND generation_id <> ?) < ?`;
  const actionId = newBoundedId("da");
  const audit = adminAuditStatement(
    db,
    {
      adminPrincipalId: input.by.adminPrincipalId,
      action: "draft.recheck",
      targetType: "draft",
      targetId: generationId,
      before: { errorCode: "RECONCILIATION_FAILED" },
      after: { status: "running" },
      requestId: input.by.requestId,
    },
    {
      sql: `${recheckable} AND ${withinBudget}`,
      params: [generationId, input.budget.since, generationId, input.budget.limit],
    },
    now,
  );
  const claimed = audit.ifAudited.params as string[];
  const results = await db.batch([
    audit.statement as unknown as Statement,
    db
      .prepare(
        `INSERT INTO draft_actions (id, generation_id, kind, status, requested_by, created_at)
         SELECT ?, ?, 'recheck', 'pending', ?, ? WHERE ${audit.ifAudited.sql}`,
      )
      .bind(actionId, generationId, input.by.adminPrincipalId, now, ...claimed),
    db
      .prepare(
        `UPDATE draft_checks SET status = 'running', error_code = NULL, finished_at = NULL, started_at = ?
         WHERE generation_id = ? AND ${audit.ifAudited.sql}`,
      )
      .bind(now, generationId, ...claimed),
  ]);
  if (audited(results)) {
    return { status: "requested", actionId };
  }
  // A click that raced another: the other one's batch set the checks running
  // first, so this guard failed. Answer with that re-run, not a refusal.
  const raced = await pendingRecheck();
  if (raced) {
    return { status: "already_requested", actionId: raced.id };
  }
  const eligible = await db.prepare(`SELECT 1 AS ok WHERE ${recheckable}`).bind(generationId).first<{ ok: number }>();
  return { status: "refused", reason: eligible ? "budget" : "not_recheckable" };
}

export async function getDraftAction(db: SqlExecutor, id: string): Promise<DraftActionRow | null> {
  return db.prepare(`SELECT * FROM draft_actions WHERE id = ?`).bind(id).first<DraftActionRow>();
}

/** Ends a pending action, once: a replay or a late writer changes nothing. */
export async function finishDraftAction(
  db: SqlExecutor,
  id: string,
  errorCode: string | null,
  now = Date.now(),
): Promise<void> {
  await db
    .prepare(
      `UPDATE draft_actions SET status = ?, error_code = ?, finished_at = ? WHERE id = ? AND status = 'pending'`,
    )
    .bind(errorCode === null ? "done" : "failed", errorCode, now, id)
    .run();
}

/** Documents whose readers an admin changed in this draft, with the readers they must now carry. */
export async function changedReaders(
  db: SqlExecutor,
  generationId: string,
): Promise<Array<{ documentId: string; acl: UploadAcl }>> {
  const rows = await db
    .prepare(`SELECT * FROM draft_actions WHERE generation_id = ? AND kind = 'readers' AND status = 'done'`)
    .bind(generationId)
    .all<DraftActionRow>();
  return rows.results.map((row) => ({ documentId: row.document_id!, acl: readersOfAction(row)! }));
}
