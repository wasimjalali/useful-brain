import { WorkerValidationError } from "../cf/worker-errors";
import { activeGenerationId, ensureDraftGeneration, type SqlExecutor } from "./corpus-d1";
import { newBoundedId } from "./conversations";
import type { GenerationState } from "./generations";

export type DraftKind = "upload" | "reindex";

export type OpenDraft = {
  generationId: string;
  kind: DraftKind;
  baseGenerationId: string | null;
  createdBy: string;
  baseCopiedAt: number | null;
  state: GenerationState;
};

type DraftRow = {
  generation_id: string;
  kind: DraftKind;
  base_generation_id: string | null;
  created_by: string;
  base_copied_at: number | null;
  state: GenerationState;
};

const DRAFT_SELECT = `SELECT d.generation_id, d.kind, d.base_generation_id, d.created_by,
  d.base_copied_at, g.state
  FROM drafts d JOIN corpus_generations g ON g.id = d.generation_id`;

function toDraft(row: DraftRow): OpenDraft {
  return {
    generationId: row.generation_id,
    kind: row.kind,
    baseGenerationId: row.base_generation_id,
    createdBy: row.created_by,
    baseCopiedAt: row.base_copied_at,
    state: row.state,
  };
}

export async function getOpenDraft(db: SqlExecutor): Promise<OpenDraft | null> {
  const row = await db
    .prepare(`${DRAFT_SELECT} WHERE d.closed_at IS NULL`)
    .first<DraftRow>();
  return row ? toDraft(row) : null;
}

export async function getDraft(db: SqlExecutor, generationId: string): Promise<(OpenDraft & { closedAt: number | null }) | null> {
  const row = await db
    .prepare(`${DRAFT_SELECT} WHERE d.generation_id = ?`)
    .bind(generationId)
    .first<DraftRow>();
  if (!row) {
    return null;
  }
  const closed = await db
    .prepare(`SELECT closed_at FROM drafts WHERE generation_id = ?`)
    .bind(generationId)
    .first<{ closed_at: number | null }>();
  return { ...toDraft(row), closedAt: closed?.closed_at ?? null };
}

/**
 * Returns the one open draft, creating it (copy-on-write from the active
 * generation) when none exists. The unique partial index serializes a race:
 * the loser deletes its empty generation and reuses the winner's draft.
 */
export async function ensureOpenDraft(
  db: SqlExecutor,
  input: { kind: DraftKind; createdBy: string; now?: number },
): Promise<{ draft: OpenDraft; created: boolean }> {
  const existing = await getOpenDraft(db);
  if (existing) {
    return { draft: existing, created: false };
  }
  const now = input.now ?? Date.now();
  const generationId = newBoundedId("g");
  const baseGenerationId = await activeGenerationId(db);
  await ensureDraftGeneration(db, generationId, now);
  try {
    await db
      .prepare(
        `INSERT INTO drafts (generation_id, kind, base_generation_id, created_by, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .bind(generationId, input.kind, baseGenerationId, input.createdBy, now)
      .run();
  } catch (error) {
    await db.prepare(`DELETE FROM corpus_generations WHERE id = ?`).bind(generationId).run();
    const winner = await getOpenDraft(db);
    if (winner) {
      return { draft: winner, created: false };
    }
    throw error;
  }
  const created = await getOpenDraft(db);
  if (!created) {
    throw new Error("draft was not recorded");
  }
  return { draft: created, created: true };
}

/** An upload may join a draft only while it is still being built. */
export function assertAcceptsUploads(draft: OpenDraft): void {
  if (draft.kind !== "upload" || (draft.state !== "draft" && draft.state !== "indexing")) {
    throw new WorkerValidationError("Promote or discard the current draft first.");
  }
}

export async function markBaseCopied(db: SqlExecutor, generationId: string, now = Date.now()): Promise<void> {
  await db
    .prepare(`UPDATE drafts SET base_copied_at = ? WHERE generation_id = ? AND base_copied_at IS NULL`)
    .bind(now, generationId)
    .run();
}

export async function closeDraft(db: SqlExecutor, generationId: string, now = Date.now()): Promise<void> {
  await db
    .prepare(`UPDATE drafts SET closed_at = ? WHERE generation_id = ? AND closed_at IS NULL`)
    .bind(now, generationId)
    .run();
}

/**
 * Marks a draft failed and closes it. Only generations that are not yet live
 * change state, so this can never touch the active pointer or the active row.
 */
export async function failDraft(
  db: SqlExecutor,
  generationId: string,
  errorCode: string,
  now = Date.now(),
): Promise<void> {
  await db
    .prepare(
      `UPDATE corpus_generations SET state = 'failed', error_code = ?, updated_at = ?
       WHERE id = ? AND state IN ('draft', 'indexing', 'reconciling', 'ready')`,
    )
    .bind(errorCode, now, generationId)
    .run();
  await closeDraft(db, generationId, now);
}

/**
 * Claims a discard. One atomic batch moves every non-live generation to
 * failed/DISCARDED, closes its draft row and fails every file of it that had
 * not finished (DRAFT_CLOSED), so a transfer still streaming can no longer
 * attach its object and the upload status says why, and fails every running
 * connector sync linked to it (DISCARDED). A live generation (active
 * or archived) matches nothing. Only a caller that gets true may delete what
 * the draft holds: if a promotion won the race the claim changes nothing and
 * the caller must leave the generation alone. Failed drafts are claimable
 * again, so a discard that died half way can be repeated.
 */
export async function claimDiscard(db: SqlExecutor, generationId: string, now = Date.now()): Promise<boolean> {
  const results = await db.batch([
    db
      .prepare(
        `UPDATE corpus_generations SET state = 'failed', error_code = 'DISCARDED', updated_at = ?
         WHERE id = ? AND state IN ('draft', 'indexing', 'reconciling', 'ready', 'failed')`,
      )
      .bind(now, generationId),
    db
      .prepare(
        `UPDATE drafts SET closed_at = COALESCE(closed_at, ?)
         WHERE generation_id = ?
           AND EXISTS (SELECT 1 FROM corpus_generations WHERE id = ? AND state = 'failed' AND error_code = 'DISCARDED')`,
      )
      .bind(now, generationId, generationId),
    db
      .prepare(
        `UPDATE upload_files SET stage = 'failed', error_code = 'DRAFT_CLOSED', updated_at = ?
         WHERE stage NOT IN ('ready', 'failed')
           AND batch_id IN (SELECT id FROM upload_batches WHERE generation_id = ?)
           AND EXISTS (SELECT 1 FROM corpus_generations WHERE id = ? AND state = 'failed' AND error_code = 'DISCARDED')`,
      )
      .bind(now, generationId, generationId),
    // A sync linked to the draft can't hold it any longer: it fails here and its
    // workflow stops at its next step.
    db
      .prepare(
        `UPDATE connector_syncs SET status = 'failed', error_code = 'DISCARDED', finished_at = ?, updated_at = ?
         WHERE generation_id = ? AND status = 'running'
           AND EXISTS (SELECT 1 FROM corpus_generations WHERE id = ? AND state = 'failed' AND error_code = 'DISCARDED')`,
      )
      .bind(now, now, generationId, generationId),
  ]);
  return (results[0]?.meta?.changes ?? 0) > 0;
}

/** Discarded drafts not yet emptied for good, oldest first. */
export async function discardedDraftsToPurge(db: SqlExecutor, limit = 10): Promise<string[]> {
  const rows = await db
    .prepare(
      `SELECT d.generation_id FROM drafts d JOIN corpus_generations g ON g.id = d.generation_id
       WHERE d.purged_at IS NULL AND d.closed_at IS NOT NULL
         AND g.state = 'failed' AND g.error_code = 'DISCARDED'
       ORDER BY d.closed_at LIMIT ?`,
    )
    .bind(limit)
    .all<{ generation_id: string }>();
  return rows.results.map((row) => row.generation_id);
}

/**
 * Jobs of this draft that were never published to the queue: the draft job
 * first (its id is the generation id), then the expiry job of each batch (its id
 * is the batch id). The rows are written before anything is published, so a
 * crash in between leaves the intent here for the next request to pick up.
 */
export async function unpublishedJobIds(db: SqlExecutor, generationId: string): Promise<string[]> {
  const draft = await db
    .prepare(`SELECT job_enqueued_at FROM drafts WHERE generation_id = ? AND closed_at IS NULL`)
    .bind(generationId)
    .first<{ job_enqueued_at: number | null }>();
  if (!draft) {
    return [];
  }
  const ids = draft.job_enqueued_at === null ? [generationId] : [];
  const batches = await db
    .prepare(
      `SELECT id FROM upload_batches WHERE generation_id = ? AND job_enqueued_at IS NULL ORDER BY created_at, rowid`,
    )
    .bind(generationId)
    .all<{ id: string }>();
  return [...ids, ...batches.results.map((row) => row.id)];
}

export async function markJobPublished(
  db: SqlExecutor,
  generationId: string,
  jobId: string,
  now = Date.now(),
): Promise<void> {
  await db
    .prepare(
      jobId === generationId
        ? `UPDATE drafts SET job_enqueued_at = COALESCE(job_enqueued_at, ?) WHERE generation_id = ?`
        : `UPDATE upload_batches SET job_enqueued_at = COALESCE(job_enqueued_at, ?) WHERE id = ?`,
    )
    .bind(now, jobId)
    .run();
}

/** True while the workflow may still write into this generation. */
export async function draftAcceptsWrites(db: SqlExecutor, generationId: string): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT g.state FROM drafts d JOIN corpus_generations g ON g.id = d.generation_id
       WHERE d.generation_id = ? AND d.closed_at IS NULL`,
    )
    .bind(generationId)
    .first<{ state: string }>();
  return row !== null && ["draft", "indexing", "reconciling"].includes(row.state);
}
