import type { ConsistencyReport } from "./inventory-audit";
import { adminAuditStatement, AuditSql, type SqlCondition } from "./admin-audit";
import {
  assertTransition,
  GenerationTransitionError,
  rollback,
  type GenerationState,
} from "./generations";
import { EMBEDDING_DIMENSIONS, EMBEDDING_MODEL, makesCurrentVectors } from "../embeddings/instructions";

type SqlRunResult = {
  meta?: { changes?: number };
};

type SqlStatement = {
  bind(...values: Array<string | number | null>): SqlStatement;
  run(): Promise<SqlRunResult>;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
};

export type SqlExecutor = {
  prepare(query: string): SqlStatement;
  batch(statements: SqlStatement[]): Promise<SqlRunResult[]>;
};

export type GenerationRow = {
  id: string;
  state: GenerationState;
};

export async function ensureDraftGeneration(
  db: SqlExecutor,
  generationId: string,
  now = Date.now(),
): Promise<{ generationId: string; state: string }> {
  await db
    .prepare(
      `INSERT INTO corpus_state (singleton, active_generation_id) VALUES (1, NULL)
       ON CONFLICT(singleton) DO NOTHING`,
    )
    .run();
  await db
    .prepare(
      `INSERT INTO corpus_generations (id, state, embedding_model, embedding_dimensions, created_at, updated_at)
       VALUES (?, 'draft', ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET updated_at = excluded.updated_at
       WHERE corpus_generations.state IN ('draft', 'indexing', 'reconciling', 'failed')`,
    )
    .bind(generationId, EMBEDDING_MODEL, EMBEDDING_DIMENSIONS, now, now)
    .run();
  const row = await getGeneration(db, generationId);
  if (!row) {
    throw new Error("draft generation was not recorded");
  }
  // The upsert never rewrites the label, so an open draft from before an
  // embedder change would keep vectors of the old model under the new one.
  await assertGenerationEmbedder(db, generationId, "draft generation");
  return { generationId: row.id, state: row.state };
}

/** Whether a generation's vectors came from today's embedding model, or one that makes the same ones. */
export async function generationHasCurrentVectors(db: SqlExecutor, generationId: string): Promise<boolean> {
  return makesCurrentVectors(await generationEmbeddingModel(db, generationId));
}

async function generationEmbeddingModel(
  db: SqlExecutor,
  generationId: string,
): Promise<string | null> {
  const row = await db
    .prepare(`SELECT embedding_model FROM corpus_generations WHERE id = ?`)
    .bind(generationId)
    .first<{ embedding_model: string }>();
  return row?.embedding_model ?? null;
}

/** Fail closed: a generation built with another embedder can't serve or be built on here. */
async function assertGenerationEmbedder(
  db: SqlExecutor,
  generationId: string,
  what: string,
): Promise<void> {
  const model = await generationEmbeddingModel(db, generationId);
  if (!makesCurrentVectors(model)) {
    throw new GenerationTransitionError(
      `${what} ${generationId} was embedded with ${model ?? "an unknown model"}, not ${EMBEDDING_MODEL}; reindex instead`,
    );
  }
}

export async function getGeneration(
  db: SqlExecutor,
  generationId: string,
): Promise<GenerationRow | null> {
  return db
    .prepare(`SELECT id, state FROM corpus_generations WHERE id = ?`)
    .bind(generationId)
    .first<GenerationRow>();
}

/** True once the scheduled job began to delete what the generation holds (src/lib/ingest/old-generations.ts). */
export async function generationIsEmptied(db: SqlExecutor, generationId: string): Promise<boolean> {
  const row = await db
    .prepare(`SELECT 1 AS n FROM corpus_generations WHERE id = ? AND emptying_since IS NOT NULL`)
    .bind(generationId)
    .first<{ n: number }>();
  return row !== null;
}

export async function activeGenerationId(db: SqlExecutor): Promise<string | null> {
  const row = await db
    .prepare(`SELECT active_generation_id FROM corpus_state WHERE singleton = 1`)
    .first<{ active_generation_id: string | null }>();
  return row?.active_generation_id ?? null;
}

export async function setGenerationState(
  db: SqlExecutor,
  generationId: string,
  state: string,
  now = Date.now(),
): Promise<void> {
  await db
    .prepare(`UPDATE corpus_generations SET state = ?, updated_at = ? WHERE id = ?`)
    .bind(state, now, generationId)
    .run();
}

export async function ensureGenerationState(
  db: SqlExecutor,
  generationId: string,
  state: GenerationState,
  now = Date.now(),
): Promise<GenerationRow> {
  const row = await getGeneration(db, generationId);
  if (!row) {
    throw new GenerationTransitionError(`generation ${generationId} is missing`);
  }
  if (row.state === state) {
    return row;
  }
  assertTransition(row.state, state);
  await setGenerationState(db, generationId, state, now);
  return { id: generationId, state };
}

/** The admin behind a change, for its audit row. Seeds and tests leave it out. */
export type AdminChange = { adminPrincipalId: string; requestId: string };

/**
 * The audit row as the first statement of a change's batch, written only when
 * `guard` holds, and the condition every later statement must add so the change
 * and its row commit together. Without an admin the guard alone applies.
 */
export function auditFirst(
  db: SqlExecutor,
  by: AdminChange | null,
  entry: { action: string; targetType: string; targetId: string; before: unknown; after: unknown },
  guard: SqlCondition,
  now: number,
): { statements: SqlStatement[]; condition: SqlCondition } {
  if (!by) {
    return { statements: [], condition: guard };
  }
  const audit = adminAuditStatement(db, { ...entry, adminPrincipalId: by.adminPrincipalId, requestId: by.requestId }, guard, now);
  return { statements: [audit.statement as unknown as SqlStatement], condition: audit.ifAudited };
}

const ACTIVE_ID_JSON = new AuditSql(
  `SELECT json_object('generationId', active_generation_id) FROM corpus_state WHERE singleton = 1`,
  [],
);

/** How a promotion without a click differs from an admin's: what else must hold, and what its audit row says. */
export type UnattendedPromotion = { guard: SqlCondition; action: string; after: Record<string, unknown> };

/**
 * ready -> active in one batch: the generation, the pointer and the archive of
 * the one it replaces, its draft closed, plus the admin's audit row when given.
 * Conditional on the generation still being ready, so a discard that won the
 * race makes it a no-op. An `unattended` one is also conditional on its guard,
 * read in the same batch, and records nobody as having promoted it.
 */
export async function promoteGeneration(
  db: SqlExecutor,
  generationId: string,
  now = Date.now(),
  by: AdminChange | null = null,
  unattended: UnattendedPromotion | null = null,
  /** What must still hold when it lands, such as the draft being as the admin saw it. */
  seen: SqlCondition | null = null,
): Promise<void> {
  const row = await getGeneration(db, generationId);
  if (!row || row.state !== "ready") {
    throw new GenerationTransitionError("only a ready generation can be promoted");
  }
  await assertGenerationEmbedder(db, generationId, "generation");
  if (unattended && !by) {
    throw new Error("an unattended promotion needs the admin who allowed it");
  }
  const guards = [unattended?.guard, seen].filter((guard) => guard != null);
  const audit = auditFirst(
    db,
    by,
    {
      action: unattended?.action ?? "generation.promote",
      targetType: "generation",
      targetId: generationId,
      before: ACTIVE_ID_JSON,
      after: { generationId, ...unattended?.after },
    },
    {
      sql: `EXISTS (SELECT 1 FROM corpus_generations WHERE id = ? AND state = 'ready')${guards.map(({ sql }) => ` AND ${sql}`).join("")}`,
      params: [generationId, ...guards.flatMap(({ params }) => params)],
    },
    now,
  );
  await db.batch([
    ...audit.statements,
    db
      .prepare(
        `UPDATE corpus_generations SET state = 'active', promoted_at = ?, promoted_by = ?, updated_at = ?
         WHERE id = ? AND state = 'ready' AND ${audit.condition.sql}`,
      )
      .bind(
        now,
        unattended ? null : (by?.adminPrincipalId ?? null),
        now,
        generationId,
        ...(audit.condition.params as Array<string | number>),
      ),
    ...movePointer(db, generationId, now),
    db
      .prepare(
        `UPDATE drafts SET closed_at = ? WHERE generation_id = ? AND closed_at IS NULL
           AND EXISTS (SELECT 1 FROM corpus_generations WHERE id = ? AND state = 'active')`,
      )
      .bind(now, generationId, generationId),
  ]);
}

/** The pointer follows the generation just made active, and the one it replaces is archived. */
function movePointer(db: SqlExecutor, generationId: string, now: number): SqlStatement[] {
  return [
    db.prepare(
      `UPDATE corpus_state SET active_generation_id = ?
       WHERE singleton = 1
         AND EXISTS (
           SELECT 1 FROM corpus_generations WHERE id = ? AND state = 'active'
         )`,
    )
      .bind(generationId, generationId),
    db.prepare(
      `UPDATE corpus_generations SET state = 'archived', updated_at = ?
       WHERE id <> ? AND state = 'active'
         AND EXISTS (
           SELECT 1 FROM corpus_state
           WHERE singleton = 1 AND active_generation_id = ?
         )`,
    )
      .bind(now, generationId, generationId),
  ];
}

/** True while any draft is open: being built, checked or mid-promotion. */
export async function draftIsOpen(db: SqlExecutor): Promise<boolean> {
  const row = await db.prepare(`SELECT 1 AS open FROM drafts WHERE closed_at IS NULL LIMIT 1`).first<{ open: number }>();
  return row !== null;
}

/**
 * Points readers back at a retained previous generation (generations.ts
 * `rollback` has the rule). The batch re-checks the rule in SQL, so a draft
 * opened, a promotion landed or the generation starting to be emptied between
 * the read and the write makes it a no-op, reported as a refusal.
 */
export async function rollbackGeneration(
  db: SqlExecutor,
  previousId: string,
  now = Date.now(),
  by: AdminChange | null = null,
): Promise<void> {
  const previous = await getGeneration(db, previousId);
  if (!previous) {
    throw new GenerationTransitionError("rollback requires a retained previous generation");
  }
  await assertGenerationEmbedder(db, previousId, "rollback target");
  rollback(await activeGenerationId(db), previous, await draftIsOpen(db));
  const audit = auditFirst(
    db,
    by,
    { action: "generation.rollback", targetType: "generation", targetId: previousId, before: ACTIVE_ID_JSON, after: { generationId: previousId } },
    {
      sql: `EXISTS (SELECT 1 FROM corpus_generations WHERE id = ? AND state = 'archived' AND emptying_since IS NULL)
            AND NOT EXISTS (SELECT 1 FROM drafts WHERE closed_at IS NULL)`,
      params: [previousId],
    },
    now,
  );
  await db.batch([
    ...audit.statements,
    db
      .prepare(
        `UPDATE corpus_generations SET state = 'active', promoted_at = ?, promoted_by = ?, updated_at = ?
         WHERE id = ? AND state = 'archived' AND emptying_since IS NULL
           AND NOT EXISTS (SELECT 1 FROM drafts WHERE closed_at IS NULL)
           AND ${audit.condition.sql}`,
      )
      .bind(now, by?.adminPrincipalId ?? null, now, previousId, ...(audit.condition.params as Array<string | number>)),
    ...movePointer(db, previousId, now),
  ]);
  if ((await activeGenerationId(db)) !== previousId) {
    throw new GenerationTransitionError("the corpus changed during the rollback; nothing was changed");
  }
}

export async function loadExpectedVectorIds(
  db: SqlExecutor,
  generationId: string,
): Promise<Record<string, string>> {
  const result = await db
    .prepare(`SELECT vector_id, chunk_id FROM chunks WHERE generation_id = ?`)
    .bind(generationId)
    .all<{ vector_id: string; chunk_id: string }>();
  const map: Record<string, string> = {};
  for (const row of result.results) {
    map[row.vector_id] = row.chunk_id;
  }
  return map;
}

export async function recordAudit(
  db: SqlExecutor,
  generationId: string,
  report: ConsistencyReport,
  now = Date.now(),
  /** The check run it's for. One that no longer owns the draft writes nothing over the run that does. */
  owner: string | null = null,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO reconciliation_audits (
         id, generation_id, status, missing_count, orphan_count, created_at
       ) SELECT ?, ?, ?, ?, ?, ?
       WHERE ? IS NULL OR EXISTS (SELECT 1 FROM drafts WHERE generation_id = ? AND finalize_owner = ?)
       ON CONFLICT(id) DO UPDATE SET
         status = excluded.status,
         missing_count = excluded.missing_count,
         orphan_count = excluded.orphan_count,
         created_at = excluded.created_at`,
    )
    .bind(
      generationId,
      generationId,
      report.status,
      report.missingVectors.length,
      report.orphanVectors.length,
      now,
      owner,
      generationId,
      owner,
    )
    .run();
}
