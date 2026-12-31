import type { SqlCondition } from "./admin-audit";
import type { SqlExecutor } from "./corpus-d1";
import { newBoundedId } from "./conversations";
import { canMarkReady } from "./generations";
import { EMBEDDING_DIMENSIONS } from "../embeddings/instructions";

type Statement = ReturnType<SqlExecutor["prepare"]>;

/**
 * True while an upload draft takes changes: from the moment it opens until it's promoted or discarded. A draft that
 * was being checked, or passed, is sent back to building by `reopenStatements`. Binds the generation id once.
 */
export const DRAFT_TAKES_CHANGES = `EXISTS (
  SELECT 1 FROM drafts d JOIN corpus_generations g ON g.id = d.generation_id
  WHERE d.generation_id = ? AND d.closed_at IS NULL AND d.kind = 'upload'
    AND g.state IN ('draft', 'indexing', 'reconciling', 'ready')
)`;

/**
 * How many check runs started since a time, every run counted: the one each draft's check row holds, plus a `recheck`
 * action for each re-run an admin asked for and each run a later change ended (`reopenStatements`). A paused draft
 * hasn't run. Binds the time twice.
 */
export const CHECK_RUNS_SINCE = `(
  (SELECT COUNT(*) FROM draft_checks WHERE started_at >= ? AND status <> 'paused')
  + (SELECT COUNT(*) FROM draft_actions WHERE kind = 'recheck' AND created_at >= ?)
)`;

/**
 * Why checks may run again on the same draft: the index hadn't caught up, or search couldn't be tested, as when Workers
 * AI was down. Neither says anything is wrong with what the draft holds.
 */
export const RERUNNABLE_FAILURES: readonly string[] = ["RECONCILIATION_FAILED", "RETRIEVAL_UNAVAILABLE"];

/**
 * Sends a draft that is being checked, or passed, back to indexing with its check result gone, so nobody can promote
 * it until the new checks pass. Put these in the batch that records the change, after it, with `when` true only if
 * the change was recorded: a refused change must not reopen a draft nothing would then finish. A draft still building
 * isn't touched. The check run it interrupts no longer owns the draft, so its verdict is dropped (`finishCheckRun`),
 * but it still counts toward its day: it's kept as a finished `recheck` action by `changedBy`.
 */
export function reopenStatements(
  db: SqlExecutor,
  generationId: string,
  when: SqlCondition,
  changedBy: string,
  now = Date.now(),
): Statement[] {
  const params = when.params as Array<string | number>;
  const checked = `EXISTS (SELECT 1 FROM corpus_generations WHERE id = ? AND state IN ('reconciling', 'ready'))`;
  return [
    db
      .prepare(
        `INSERT INTO draft_actions (id, generation_id, kind, status, requested_by, created_at, finished_at)
         SELECT ?, generation_id, 'recheck', 'done', ?, started_at, ? FROM draft_checks
         WHERE generation_id = ? AND status <> 'paused' AND ${checked} AND ${when.sql}`,
      )
      .bind(newBoundedId("da"), changedBy, now, generationId, generationId, ...params),
    db
      .prepare(`DELETE FROM draft_checks WHERE generation_id = ? AND ${checked} AND ${when.sql}`)
      .bind(generationId, generationId, ...params),
    db
      .prepare(`UPDATE drafts SET finalize_owner = NULL WHERE generation_id = ? AND ${checked} AND ${when.sql}`)
      .bind(generationId, generationId, ...params),
    db
      .prepare(
        `UPDATE corpus_generations SET state = 'indexing', updated_at = ?
         WHERE id = ? AND state IN ('reconciling', 'ready') AND ${when.sql}`,
      )
      .bind(now, generationId, ...params),
  ];
}

/** draft -> indexing, once, when the draft job starts. Replays are no-ops. */
export async function startIndexing(db: SqlExecutor, generationId: string, now = Date.now()): Promise<void> {
  await db
    .prepare(`UPDATE corpus_generations SET state = 'indexing', updated_at = ? WHERE id = ? AND state = 'draft'`)
    .bind(now, generationId)
    .run();
}

/**
 * indexing -> reconciling for exactly one owner (a workflow instance id), and
 * only when the base copy is done, no uploaded file is still open, no
 * GitHub or Drive sync linked to the draft is still running and no admin removal or
 * reader change (draft_actions) is still waiting to be applied. The sync links itself
 * in one batch guarded on the draft still building, so exactly one of the two
 * wins: the sync, and this waits for it to end, or this, and the sync writes
 * nothing. The
 * owner is recorded in the same atomic batch as the move, so the claim is
 * idempotent per owner: if the step that won it is retried (the commit landed,
 * the answer was lost) the same owner gets true again and carries on, while any
 * other owner gets false. Returns false once the draft closed or moved past
 * reconciling.
 */
export async function claimFinalize(
  db: SqlExecutor,
  generationId: string,
  owner: string,
  now = Date.now(),
): Promise<boolean> {
  await db.batch([
    db
      .prepare(
        `UPDATE drafts SET finalize_owner = ?
         WHERE generation_id = ? AND finalize_owner IS NULL
           AND closed_at IS NULL AND base_copied_at IS NOT NULL
           AND EXISTS (
             SELECT 1 FROM corpus_generations g WHERE g.id = drafts.generation_id AND g.state = 'indexing'
           )
           AND NOT EXISTS (
             SELECT 1 FROM upload_files f JOIN upload_batches b ON b.id = f.batch_id
             WHERE b.generation_id = drafts.generation_id AND f.stage NOT IN ('ready', 'failed')
           )
           AND NOT EXISTS (
             SELECT 1 FROM source_syncs s
             WHERE s.generation_id = drafts.generation_id AND s.status = 'running'
           )
           AND NOT EXISTS (
             SELECT 1 FROM draft_actions a
             WHERE a.generation_id = drafts.generation_id AND a.kind <> 'recheck' AND a.status = 'pending'
           )`,
      )
      .bind(owner, generationId),
    db
      .prepare(
        `UPDATE corpus_generations SET state = 'reconciling', updated_at = ?
         WHERE id = ? AND state = 'indexing'
           AND EXISTS (
             SELECT 1 FROM drafts d
             WHERE d.generation_id = corpus_generations.id AND d.finalize_owner = ? AND d.closed_at IS NULL
           )`,
      )
      .bind(now, generationId, owner),
  ]);
  const row = await db
    .prepare(
      `SELECT d.finalize_owner, d.closed_at, g.state FROM drafts d
       JOIN corpus_generations g ON g.id = d.generation_id WHERE d.generation_id = ?`,
    )
    .bind(generationId)
    .first<{ finalize_owner: string | null; closed_at: number | null; state: string }>();
  return row !== null && row.finalize_owner === owner && row.closed_at === null && row.state === "reconciling";
}

/**
 * reconciling -> ready, only after the audit was complete and clean. Checks
 * passing is what makes a draft promotable, so `ready` is never set earlier.
 * `owner` is the workflow instance whose checks passed: once the draft was
 * reopened for another change it owns nothing, and this does nothing.
 */
export async function markDraftReady(
  db: SqlExecutor,
  generationId: string,
  owner: string,
  now = Date.now(),
): Promise<void> {
  const audit = await db
    .prepare(`SELECT status, missing_count, orphan_count FROM reconciliation_audits WHERE id = ?`)
    .bind(generationId)
    .first<{ status: "complete" | "partial" | "unsupported"; missing_count: number; orphan_count: number }>();
  await db
    .prepare(`UPDATE corpus_generations SET metadata_index_ready = 1, updated_at = ? WHERE id = ?`)
    .bind(now, generationId)
    .run();
  canMarkReady({
    auditStatus: audit?.status ?? "unsupported",
    auditClean: audit !== null && audit.missing_count === 0 && audit.orphan_count === 0,
    metadataIndexReady: true,
    dimensions: EMBEDDING_DIMENSIONS,
    expectedDimensions: EMBEDDING_DIMENSIONS,
  });
  // Conditional on still reconciling: a discard that landed meanwhile keeps its
  // failed state instead of being overwritten with ready.
  const moved = await db
    .prepare(
      `UPDATE corpus_generations SET state = 'ready', updated_at = ? WHERE id = ? AND state = 'reconciling'
         AND EXISTS (SELECT 1 FROM drafts d WHERE d.generation_id = corpus_generations.id AND d.finalize_owner = ?)`,
    )
    .bind(now, generationId, owner)
    .run();
  if ((moved.meta?.changes ?? 0) === 0) {
    const row = await db
      .prepare(
        `SELECT g.state, d.finalize_owner FROM corpus_generations g JOIN drafts d ON d.generation_id = g.id WHERE g.id = ?`,
      )
      .bind(generationId)
      .first<{ state: string; finalize_owner: string | null }>();
    if (row && row.finalize_owner !== owner) {
      return;
    }
    if (row?.state !== "ready") {
      throw new Error(`draft ${generationId} is ${row?.state ?? "missing"}, not reconciling`);
    }
  }
}

/** The workflow instance whose checks decide this draft now, or null while it's building or was reopened. */
export async function checksOwner(db: SqlExecutor, generationId: string): Promise<string | null> {
  const row = await db
    .prepare(`SELECT finalize_owner FROM drafts WHERE generation_id = ? AND closed_at IS NULL`)
    .bind(generationId)
    .first<{ finalize_owner: string | null }>();
  return row?.finalize_owner ?? null;
}
