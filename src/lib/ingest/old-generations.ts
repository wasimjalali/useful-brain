import { SCAN_STALE_MS } from "../store/conflicts";
import type { SqlExecutor } from "../store/corpus-d1";
import type { IndexContext } from "./draft-index";

/**
 * Every publish copies the whole library into a new generation, so old ones are emptied by the scheduled job (decision
 * 0034): their chunks, bodies, catalog and version rows, their vectors and their words in the full-text index. The
 * generation's own row stays for the history.
 *
 * D1 first, Vectorize second. A chunk's vector id moves to `discarded_vectors` in the transaction that deletes the
 * chunk, so at every moment each vector in the index has a row that accounts for it, and a draft's reconciliation never
 * meets an unknown one. Searches filter by the live generation's namespace, so a vector that's still there is never found.
 */

/** Generations kept besides the live one, to roll back to: the last ones that were live. */
export const KEPT_GENERATIONS = 10;
/**
 * How long after a draft closed a workflow step that started before the close may still be running. Ingestion steps
 * time out after 10 minutes; this is three times that. Nothing is emptied, no vector forgotten and no file deleted sooner.
 */
export const DISCARD_GRACE_MS = 30 * 60 * 1000;

const CHUNKS_PER_PAGE = 500;
/** Fewer than chunks: a body can be a whole book. */
const DOCUMENTS_PER_PAGE = 100;
const VECTORS_PER_PAGE = 100;
/** Pages of the full-text index one merge statement writes, about 4 MB. */
const MERGE_PAGES = 1000;
const FILES_PER_RUN = 500;

/** What one run may still do, in statements that each take well under a second. */
export type EmptyingBudget = { rowPages: number; vectorPages: number; merges: number };
/** A library of 5,000 documents in one run, and there's a run every 5 minutes: publishing one that size takes longer. */
export const RUN_BUDGET: Readonly<EmptyingBudget> = { rowPages: 60, vectorPages: 200, merges: 100 };

/** True while a generation may be emptied: SQL over `corpus_generations`, for the generation bound as ?1. */
type Emptiable = string;

/** Marked, which the column's CHECK allows only on an archived or failed one, and not live. */
const EMPTYING: Emptiable = `EXISTS (
  SELECT 1 FROM corpus_generations WHERE id = ?1 AND emptying_since IS NOT NULL
    AND id IS NOT (SELECT active_generation_id FROM corpus_state WHERE singleton = 1)
)`;

/**
 * Deletes the generation's rows, page by page, each page in one transaction that repeats `emptiable`. Returns false
 * when the budget ran out first. The catalog rows of `keepCatalog` stay.
 */
export async function deleteGenerationRows(
  db: SqlExecutor,
  generationId: string,
  emptiable: Emptiable,
  budget: Pick<EmptyingBudget, "rowPages">,
  keepCatalog: string[] = [],
): Promise<boolean> {
  const kept = JSON.stringify(keepCatalog);
  const chunks = `SELECT id FROM chunks WHERE generation_id = ?1 ORDER BY id LIMIT ${CHUNKS_PER_PAGE}`;
  const catalog = `SELECT id FROM document_catalog WHERE generation_id = ?1
    AND document_id NOT IN (SELECT value FROM json_each(?2)) LIMIT ${DOCUMENTS_PER_PAGE}`;
  const rowsOf = (table: string) => `SELECT rowid FROM ${table} WHERE generation_id = ?1 LIMIT ${DOCUMENTS_PER_PAGE}`;
  for (;;) {
    const left = await db
      .prepare(
        `SELECT EXISTS (${chunks}) OR EXISTS (${catalog}) OR EXISTS (${rowsOf("document_bodies")})
           OR EXISTS (${rowsOf("document_versions")}) AS n WHERE ${emptiable}`,
      )
      .bind(generationId, kept)
      .first<{ n: number }>();
    if (!left) {
      throw new Error("the generation can't be emptied");
    }
    if (left.n === 0) {
      return true;
    }
    if (budget.rowPages <= 0) {
      return false;
    }
    budget.rowPages -= 1;
    await db.batch([
      db
        .prepare(
          `INSERT INTO discarded_vectors (generation_id, vector_id)
           SELECT generation_id, vector_id FROM chunks WHERE id IN (${chunks}) AND ${emptiable}
           ON CONFLICT (generation_id, vector_id) DO NOTHING`,
        )
        .bind(generationId),
      db.prepare(`DELETE FROM chunks WHERE id IN (${chunks}) AND ${emptiable}`).bind(generationId),
      db.prepare(`DELETE FROM document_catalog WHERE id IN (${catalog}) AND ${emptiable}`).bind(generationId, kept),
      ...["document_bodies", "document_versions"].map((table) =>
        db.prepare(`DELETE FROM ${table} WHERE rowid IN (${rowsOf(table)}) AND ${emptiable}`).bind(generationId),
      ),
    ]);
  }
}

/**
 * Deletes the vectors of a generation whose rows are gone, and forgets each id once the index took its delete. Waits
 * while a draft's checks run: they list the whole index, and a delete it hasn't applied yet would look like a vector
 * nobody knows. Returns false when it has to go on in a later run.
 */
export async function deleteDiscardedVectors(
  ctx: Pick<IndexContext, "db" | "vectors">,
  generationId: string,
  budget: Pick<EmptyingBudget, "vectorPages">,
): Promise<boolean> {
  const { db, vectors } = ctx;
  const checking = await db
    .prepare(
      `SELECT 1 AS n FROM drafts d JOIN draft_checks c ON c.generation_id = d.generation_id
       WHERE d.closed_at IS NULL AND c.status = 'running'`,
    )
    .first<{ n: number }>();
  for (;;) {
    const { results } = await db
      .prepare(`SELECT vector_id FROM discarded_vectors WHERE generation_id = ? ORDER BY vector_id LIMIT ?`)
      .bind(generationId, VECTORS_PER_PAGE)
      .all<{ vector_id: string }>();
    if (results.length === 0) {
      return true;
    }
    if (checking || budget.vectorPages <= 0) {
      return false;
    }
    budget.vectorPages -= 1;
    await vectors?.deleteByIds(results.map((row) => row.vector_id));
    await db
      .prepare(`DELETE FROM discarded_vectors WHERE generation_id = ? AND vector_id <= ?`)
      .bind(generationId, results[results.length - 1].vector_id)
      .run();
  }
}

/**
 * Takes deleted words out of the full-text indexes. FTS5 only marks them as deleted until its segments are merged, and
 * left alone the index grew to seven times the text it held. Each statement goes on where the last one stopped; one that changes
 * fewer than 2 rows had nothing left to merge (sqlite.org/fts5.html, the 'merge' command).
 */
export async function mergeSearchIndexes(db: SqlExecutor, budget: Pick<EmptyingBudget, "merges">): Promise<boolean> {
  for (const table of ["chunks_fts", "document_catalog_fts"]) {
    for (let changes = 2; changes >= 2; ) {
      if (budget.merges <= 0) {
        return false;
      }
      budget.merges -= 1;
      const merged = await db.prepare(`INSERT INTO ${table}(${table}, rank) VALUES ('merge', -${MERGE_PAGES})`).run();
      changes = merged.meta?.changes ?? 0;
    }
  }
  return true;
}

/**
 * Which generations may be emptied, as `g`: an archived one with KEPT_GENERATIONS newer ones that are whole, in the
 * order the history lists them, or a draft that failed and closed. (A discarded draft has its own way out,
 * `purgeDiscardedDraft`.) Never the live one, an open draft's base or one a conflict check reads. Binds ?1 the time it
 * must have been left alone since, ?2 the time from which a running conflict check still counts.
 */
const MAY_BE_EMPTIED = `g.emptying_since IS NULL AND g.updated_at <= ?1
  AND CASE g.state
    WHEN 'archived' THEN g.id NOT IN (
      SELECT id FROM corpus_generations WHERE state = 'archived' AND emptying_since IS NULL
      ORDER BY updated_at DESC, rowid DESC LIMIT ${KEPT_GENERATIONS}
    )
    WHEN 'failed' THEN COALESCE(g.error_code, '') <> 'DISCARDED'
      AND EXISTS (SELECT 1 FROM drafts WHERE generation_id = g.id AND closed_at <= ?1)
    ELSE 0
  END
  AND g.id IS NOT (SELECT active_generation_id FROM corpus_state WHERE singleton = 1)
  AND NOT EXISTS (SELECT 1 FROM drafts WHERE base_generation_id = g.id AND closed_at IS NULL)
  AND NOT EXISTS (SELECT 1 FROM conflict_scans WHERE generation_id = g.id AND status = 'running' AND created_at >= ?2)`;

/**
 * Marks the oldest generation that may be emptied, before its text is deleted, and keeps what the history says about
 * it: how many documents it held, and which files of the drafts built on it changed a document it had. From here on it
 * can't be rolled back to. Null when there's none.
 *
 * The mark comes last, so all four statements ask the same question of the same rows. When another run marked the
 * generation first, and maybe deleted its text, none of them changes anything.
 */
async function claimNext(db: SqlExecutor, now: number): Promise<string | null> {
  const times = [now - DISCARD_GRACE_MS, now - SCAN_STALE_MS];
  const next = await db
    .prepare(`SELECT g.id FROM corpus_generations g WHERE ${MAY_BE_EMPTIED} ORDER BY g.updated_at, g.rowid LIMIT 1`)
    .bind(...times)
    .first<{ id: string }>();
  if (!next) {
    return null;
  }
  const mayBeEmptied = `EXISTS (SELECT 1 FROM corpus_generations g WHERE g.id = ?3 AND ${MAY_BE_EMPTIED})`;
  const results = await db.batch([
    db
      .prepare(
        `UPDATE corpus_generations SET document_count = (SELECT COUNT(*) FROM document_catalog WHERE generation_id = ?3)
         WHERE id = ?3 AND ${mayBeEmptied}`,
      )
      .bind(...times, next.id),
    db
      .prepare(
        `UPDATE upload_files SET in_base = EXISTS (
           SELECT 1 FROM document_catalog k WHERE k.generation_id = ?3 AND k.document_id = upload_files.document_id
         )
         WHERE in_base IS NULL AND ${mayBeEmptied} AND batch_id IN (
           SELECT b.id FROM upload_batches b JOIN drafts d ON d.generation_id = b.generation_id
           WHERE d.base_generation_id = ?3
         )`,
      )
      .bind(...times, next.id),
    // Only a document with a body, whose chunks all have its catalog row's readers, may keep that row. Any other is
    // closed to everyone, and without the chunks nothing would show that. One pass over this generation's chunks:
    // looked up by document, each would be read in every generation.
    db
      .prepare(
        `DELETE FROM document_catalog WHERE generation_id = ?3 AND ${mayBeEmptied} AND document_id NOT IN (
           SELECT c.document_id FROM chunks k
           JOIN document_catalog c ON c.generation_id = k.generation_id AND c.document_id = k.document_id
           JOIN document_bodies b ON b.generation_id = k.generation_id AND b.document_id = k.document_id
           WHERE k.generation_id = ?3
           GROUP BY c.document_id
           HAVING MIN(
             k.access_scope = c.access_scope AND k.allowed_roles = c.allowed_roles
             AND k.allowed_departments = c.allowed_departments
             AND CASE WHEN json_valid(k.metadata) AND json_valid(c.metadata)
               THEN json_extract(k.metadata, '$.owner_user_id') IS json_extract(c.metadata, '$.owner_user_id') ELSE 0 END
           )
         )`,
      )
      .bind(...times, next.id),
    db.prepare(`UPDATE corpus_generations SET emptying_since = ?4 WHERE id = ?3 AND ${mayBeEmptied}`).bind(...times, next.id, now),
  ]);
  return (results[3].meta?.changes ?? 0) > 0 ? next.id : null;
}

/** Goes on emptying one marked generation. Every step can stop anywhere and run again. */
async function emptyGeneration(
  ctx: Pick<IndexContext, "db" | "vectors">,
  generationId: string,
  budget: EmptyingBudget,
  citedDocuments: (generationId: string) => Promise<string[]>,
  now: number,
): Promise<void> {
  const { db } = ctx;
  if (!(await deleteGenerationRows(db, generationId, EMPTYING, budget, await citedDocuments(generationId)))) {
    return;
  }
  const vectorsGone = await deleteDiscardedVectors(ctx, generationId, budget);
  const wordsGone = await mergeSearchIndexes(db, budget);
  if (vectorsGone && wordsGone) {
    await db.batch([
      db.prepare(`DELETE FROM vector_mutations WHERE generation_id = ?1 AND ${EMPTYING}`).bind(generationId),
      db
        .prepare(`UPDATE corpus_generations SET emptied_at = ?2 WHERE id = ?1 AND emptied_at IS NULL AND ${EMPTYING}`)
        .bind(generationId, now),
    ]);
  }
}

/**
 * One run of the scheduled job: goes on with the generations already marked, then marks and empties the next oldest
 * ones while the budget lasts. One that fails is reported and left for the next run; the others go on.
 */
export async function emptyOldGenerations(
  ctx: Pick<IndexContext, "db" | "vectors">,
  input: {
    now: number;
    /** The documents stored answers cite from a generation. Their catalog rows stay: they say who may see the quotes. */
    citedDocuments: (generationId: string) => Promise<string[]>;
    onError: (error: unknown) => void;
    budget?: EmptyingBudget;
  },
): Promise<void> {
  const budget = input.budget ?? { ...RUN_BUDGET };
  const empty = (generationId: string) =>
    emptyGeneration(ctx, generationId, budget, input.citedDocuments, input.now).catch(input.onError);
  const { results: marked } = await ctx.db
    .prepare(
      `SELECT id FROM corpus_generations WHERE emptying_since IS NOT NULL AND emptied_at IS NULL
       ORDER BY emptying_since, rowid`,
    )
    .all<{ id: string }>();
  for (const { id } of marked) {
    await empty(id);
  }
  while (budget.rowPages > 0) {
    const next = await claimNext(ctx.db, input.now);
    if (next === null) {
      return;
    }
    await empty(next);
  }
}

/**
 * A stored file, as `f.r2_key`, that no generation's document uses and no draft that's open or closed since ?1 brought
 * in. A synced file is stored under its content, so a sync can meet one it needs again: those wait while a sync runs.
 */
const UNUSED_FILE = `(f.r2_key GLOB 'uploads/*' OR (f.r2_key GLOB 'connectors/*'
    AND NOT EXISTS (SELECT 1 FROM source_syncs WHERE status IN ('queued', 'running'))))
  AND NOT EXISTS (SELECT 1 FROM document_versions v WHERE v.r2_key = f.r2_key)
  AND NOT EXISTS (
    SELECT 1 FROM upload_files o JOIN upload_batches b ON b.id = o.batch_id JOIN drafts d ON d.generation_id = b.generation_id
    WHERE o.r2_key = f.r2_key AND (d.closed_at IS NULL OR d.closed_at > ?1)
  )`;

/**
 * Deletes stored files nothing uses any more. Every stored file has an `upload_files` row, which forgets its key only
 * once the file is gone, so a run that stops halfway deletes the same files again.
 */
export async function deleteUnusedFiles(
  db: SqlExecutor,
  files: { delete(keys: string[]): Promise<void> },
  now: number,
): Promise<void> {
  const closedBefore = now - DISCARD_GRACE_MS;
  const { results } = await db
    .prepare(`SELECT DISTINCT f.r2_key FROM upload_files f WHERE ${UNUSED_FILE} LIMIT ${FILES_PER_RUN}`)
    .bind(closedBefore)
    .all<{ r2_key: string }>();
  if (results.length === 0) {
    return;
  }
  const keys = results.map((row) => row.r2_key);
  await files.delete(keys);
  await db
    .prepare(`UPDATE upload_files AS f SET r2_key = NULL WHERE f.r2_key IN (SELECT value FROM json_each(?2)) AND ${UNUSED_FILE}`)
    .bind(closedBefore, JSON.stringify(keys))
    .run();
}
