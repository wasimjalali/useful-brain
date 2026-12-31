import { readableCatalogRow, type Principal } from "../acl/access";
import { CONFLICT_DETECTOR } from "../conflicts/config";
import { samePair } from "../conflicts/quotes";
import type { ConflictCheck } from "../contracts/to-fix";
import type { ConflictDocument, ConflictPassage, ConflictSide } from "../conflicts/types";
import { sha256Hex } from "../ingest/digests";
import { newBoundedId } from "./conversations";
import type { SqlExecutor } from "./corpus-d1";

/** Whole-library checks one UTC day allows. One costs about 300 model calls on a library of 90 documents. */
export const LIBRARY_SCANS_PER_DAY = 5;
/** Tries at one draft's documents. A failed one can be asked for again. */
const DRAFT_SCAN_TRIES = 3;
/** A scan still running after this lost its workflow. */
export const SCAN_STALE_MS = 2 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export type ConflictScanStatus = "running" | "done" | "failed";

type ScanRow = {
  id: string;
  generation_id: string;
  scope: "library" | "draft";
  checked_at: number | null;
  requested_by: string;
  roles: string;
  departments: string;
  status: ConflictScanStatus;
  unchecked: number;
  over_limit: number;
  created_at: number;
  finished_at: number | null;
};

export type ConflictScan = {
  id: string;
  generationId: string;
  scope: "library" | "draft";
  /** Who asked, with the read rights they had then. It compares nothing they couldn't read. */
  principal: Principal;
  status: ConflictScanStatus;
  /** Some passages weren't compared: a reply that couldn't be read, or more pairs than one scan takes. */
  partial: boolean;
  createdAt: number;
  finishedAt: number | null;
};

function scanOf(row: ScanRow, now: number): ConflictScan {
  return {
    id: row.id,
    generationId: row.generation_id,
    scope: row.scope,
    principal: {
      userId: row.requested_by,
      roles: JSON.parse(row.roles) as string[],
      departments: JSON.parse(row.departments) as string[],
    },
    status: row.status === "running" && row.created_at < now - SCAN_STALE_MS ? "failed" : row.status,
    partial: row.unchecked + row.over_limit > 0,
    createdAt: row.created_at,
    finishedAt: row.finished_at,
  };
}

export type ScanTarget =
  | { scope: "library"; generationId: string }
  /** `checkedAt` is when the draft's checks ended: a draft that changed since is another target. */
  | { scope: "draft"; generationId: string; checkedAt: number };

/** The open draft as its passed checks left it, or null while there's nothing to compare yet. */
export async function draftTarget(db: SqlExecutor, generationId: string): Promise<ScanTarget | null> {
  const row = await db
    .prepare(
      `SELECT c.finished_at FROM drafts d JOIN corpus_generations g ON g.id = d.generation_id
       JOIN draft_checks c ON c.generation_id = d.generation_id
       WHERE d.generation_id = ? AND d.closed_at IS NULL AND g.state = 'ready' AND c.status = 'passed'`,
    )
    .bind(generationId)
    .first<{ finished_at: number | null }>();
  return row?.finished_at ? { scope: "draft", generationId, checkedAt: row.finished_at } : null;
}

export type ScanStart =
  | { status: "started"; scan: ConflictScan }
  | { status: "existing"; scan: ConflictScan }
  /** A library check is running. */
  | { status: "busy" }
  /** Today's library checks are used up. */
  | { status: "budget" };

const SCAN_ID = "cs";
export const isConflictScanId = (jobId: string) => jobId.startsWith(`${SCAN_ID}-`);

/** Adds the scan's row, once: one library check at a time, one check per admin of a draft as it stands. */
export async function startConflictScan(
  db: SqlExecutor,
  input: { target: ScanTarget; principal: Principal; now: number },
): Promise<ScanStart> {
  const { target, principal, now } = input;
  const existing = await latestConflictScan(db, { target, userId: principal.userId, now });
  if (target.scope === "draft" && existing && existing.status !== "failed") {
    return { status: "existing", scan: existing };
  }
  const id = newBoundedId(SCAN_ID);
  const checkedAt = target.scope === "draft" ? target.checkedAt : null;
  const guard =
    target.scope === "library"
      ? {
          sql: `NOT EXISTS (SELECT 1 FROM conflict_scans WHERE scope = 'library' AND status = 'running' AND created_at >= ?)
                AND (SELECT COUNT(*) FROM conflict_scans WHERE scope = 'library' AND created_at >= ?) < ?`,
          params: [now - SCAN_STALE_MS, now - (now % DAY_MS), LIBRARY_SCANS_PER_DAY],
        }
      : {
          sql: `NOT EXISTS (SELECT 1 FROM conflict_scans WHERE scope = 'draft' AND status <> 'failed' AND created_at >= ?
                  AND generation_id = ? AND requested_by = ? AND checked_at = ?)
                AND (SELECT COUNT(*) FROM conflict_scans
                     WHERE scope = 'draft' AND generation_id = ? AND requested_by = ? AND checked_at = ?) < ?`,
          params: [
            now - SCAN_STALE_MS,
            ...[target.generationId, principal.userId, target.checkedAt],
            ...[target.generationId, principal.userId, target.checkedAt],
            DRAFT_SCAN_TRIES,
          ],
        };
  await db
    .prepare(
      `INSERT INTO conflict_scans (id, generation_id, scope, checked_at, requested_by, roles, departments, detector, created_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${guard.sql}`,
    )
    .bind(
      id,
      target.generationId,
      target.scope,
      checkedAt,
      principal.userId,
      JSON.stringify(principal.roles),
      JSON.stringify(principal.departments),
      CONFLICT_DETECTOR.version,
      now,
      ...guard.params,
    )
    .run();
  const scan = await getConflictScan(db, id, now);
  if (scan) {
    return { status: "started", scan };
  }
  if (target.scope === "draft") {
    // Another click got there first, or this draft had its tries.
    const raced = await latestConflictScan(db, { target, userId: principal.userId, now });
    return raced ? { status: "existing", scan: raced } : { status: "busy" };
  }
  const running = await db
    .prepare(`SELECT 1 AS n FROM conflict_scans WHERE scope = 'library' AND status = 'running' AND created_at >= ?`)
    .bind(now - SCAN_STALE_MS)
    .first<{ n: number }>();
  return { status: running ? "busy" : "budget" };
}

export async function getConflictScan(db: SqlExecutor, id: string, now = Date.now()): Promise<ConflictScan | null> {
  const row = await db.prepare(`SELECT * FROM conflict_scans WHERE id = ?`).bind(id).first<ScanRow>();
  return row ? scanOf(row, now) : null;
}

/** What an admin sees of a check. */
export const checkViewOf = (scan: ConflictScan): ConflictCheck => ({
  status: scan.status,
  at: scan.finishedAt ?? scan.createdAt,
  partial: scan.status === "done" && scan.partial,
});

/** This admin's newest check of the library, or of a draft as it stands. Another admin's may have read other documents. */
export async function latestConflictScan(
  db: SqlExecutor,
  input: { target: { scope: "library" } | ScanTarget; userId: string; now: number },
): Promise<ConflictScan | null> {
  const { target, userId, now } = input;
  const draft = target.scope === "draft" ? [target.generationId, target.checkedAt] : [];
  const row = await db
    .prepare(
      `SELECT * FROM conflict_scans WHERE scope = ? AND requested_by = ?
       ${target.scope === "draft" ? "AND generation_id = ? AND checked_at = ?" : ""}
       ORDER BY created_at DESC, id DESC LIMIT 1`,
    )
    .bind(target.scope, userId, ...draft)
    .first<ScanRow>();
  return row ? scanOf(row, now) : null;
}

/** Ends a running scan, once, and clears findings and checks no generation's passages hold any more. */
export async function finishConflictScan(
  db: SqlExecutor,
  id: string,
  end: { status: "done" | "failed"; unchecked: number; overLimit: number },
  now = Date.now(),
): Promise<void> {
  await db
    .prepare(
      `UPDATE conflict_scans SET status = ?, unchecked = ?, over_limit = ?, finished_at = ? WHERE id = ? AND status = 'running'`,
    )
    .bind(end.status, end.unchecked, end.overLimit, now, id)
    .run();
  // Checks go first: one that says it found a clash must never outlive that clash.
  for (const table of ["conflict_pair_checks", "conflicts"]) {
    await db
      .prepare(
        `DELETE FROM ${table} WHERE
           NOT EXISTS (SELECT 1 FROM chunks k WHERE k.document_id = a_document_id AND k.content_digest = a_digest)
           OR NOT EXISTS (SELECT 1 FROM chunks k WHERE k.document_id = b_document_id AND k.content_digest = b_digest)`,
      )
      .run();
  }
}

/** Documents whose passages a scan may read: readable whole by the person, and never a private one. */
function readableDocuments(generationId: string, principal: Principal): { sql: string; params: string[] } {
  const readable = readableCatalogRow(principal);
  return {
    sql: `SELECT c.document_id FROM document_catalog c
          WHERE c.generation_id = ? AND c.access_scope <> 'private' AND ${readable.sql}`,
    params: [generationId, ...readable.params],
  };
}

/** The passages a scan starts from: the whole library's, or those of a draft's own files. */
export async function scanPassageIds(db: SqlExecutor, scan: ConflictScan): Promise<string[]> {
  const readable = readableDocuments(scan.generationId, scan.principal);
  const own =
    scan.scope === "draft"
      ? {
          sql: `AND k.document_id IN (SELECT f.document_id FROM upload_files f JOIN upload_batches b ON b.id = f.batch_id
                WHERE b.generation_id = ? AND f.stage = 'ready')`,
          params: [scan.generationId],
        }
      : { sql: "", params: [] };
  const { results } = await db
    .prepare(
      `SELECT k.chunk_id FROM chunks k WHERE k.generation_id = ? ${own.sql} AND k.document_id IN (${readable.sql})
       ORDER BY k.document_id, k.chunk_index`,
    )
    .bind(scan.generationId, ...own.params, ...readable.params)
    .all<{ chunk_id: string }>();
  return results.map((row) => row.chunk_id);
}

/** The vector index's groups that hold a passage this scan may read. */
export async function scanAclGroups(db: SqlExecutor, scan: ConflictScan): Promise<string[]> {
  const readable = readableDocuments(scan.generationId, scan.principal);
  const { results } = await db
    .prepare(
      `SELECT DISTINCT k.acl_group FROM chunks k WHERE k.generation_id = ? AND k.document_id IN (${readable.sql}) ORDER BY k.acl_group`,
    )
    .bind(scan.generationId, ...readable.params)
    .all<{ acl_group: string }>();
  return results.map((row) => row.acl_group);
}

export type StoredPassage = {
  passage: ConflictPassage;
  digest: string;
  vectorId: string;
  /** What the detector is shown of the passage's document besides its title: a digest of the text, and its date. */
  documentState: string;
  /** How many earlier passages of its document have the same heading and words. */
  repeat: number;
};

/** Passages by chunk id or by vector id. One the scan's admin can't read is left out, whoever named it. */
export async function loadScanPassages(
  db: SqlExecutor,
  scan: Pick<ConflictScan, "generationId" | "principal">,
  by: "chunk_id" | "vector_id",
  ids: string[],
): Promise<Map<string, StoredPassage>> {
  const readable = readableDocuments(scan.generationId, scan.principal);
  const { results } = await db
    .prepare(
      `SELECT k.chunk_id, k.vector_id, k.document_id, k.heading, k.content, k.start_offset, k.content_digest, t.title,
         json_array(v.content_digest, t.effective_date) AS document_state,
         -- + keeps SQLite to the document's few passages, not the generation's many.
         (SELECT COUNT(*) FROM chunks e WHERE e.document_id = k.document_id AND +e.generation_id = k.generation_id
            AND e.chunk_index < k.chunk_index AND e.heading = k.heading AND e.content_digest = k.content_digest) AS repeat_of
       FROM chunks k JOIN document_catalog t ON t.document_id = k.document_id AND t.generation_id = k.generation_id
       JOIN document_versions v ON v.document_id = k.document_id AND v.generation_id = k.generation_id
       WHERE k.generation_id = ? AND k.${by} IN (SELECT value FROM json_each(?)) AND k.document_id IN (${readable.sql})`,
    )
    .bind(scan.generationId, JSON.stringify(ids), ...readable.params)
    .all<{
      chunk_id: string;
      vector_id: string;
      document_id: string;
      heading: string;
      content: string;
      start_offset: number;
      content_digest: string;
      title: string;
      document_state: string;
      repeat_of: number;
    }>();
  return new Map(
    results.map((row) => [
      row[by],
      {
        digest: row.content_digest,
        vectorId: row.vector_id,
        documentState: row.document_state,
        repeat: row.repeat_of,
        passage: {
          chunkId: row.chunk_id,
          documentId: row.document_id,
          documentTitle: row.title,
          sectionHeading: row.heading,
          content: row.content,
          charStart: row.start_offset,
        },
      },
    ]),
  );
}

/** The whole text of the documents behind a pair, for its surroundings. */
export async function loadScanDocuments(
  db: SqlExecutor,
  scan: Pick<ConflictScan, "generationId" | "principal">,
  ids: string[],
): Promise<Map<string, ConflictDocument>> {
  const readable = readableDocuments(scan.generationId, scan.principal);
  const { results } = await db
    .prepare(
      `SELECT t.document_id, t.title, t.effective_date, b.body
       FROM document_catalog t JOIN document_bodies b ON b.document_id = t.document_id AND b.generation_id = t.generation_id
       WHERE t.generation_id = ? AND t.document_id IN (SELECT value FROM json_each(?)) AND t.document_id IN (${readable.sql})`,
    )
    .bind(scan.generationId, JSON.stringify(ids), ...readable.params)
    .all<{ document_id: string; title: string; effective_date: string | null; body: string }>();
  return new Map(
    results.map((row) => [
      row.document_id,
      { documentId: row.document_id, title: row.title, effectiveDate: row.effective_date, body: row.body },
    ]),
  );
}

/** "cf-" and 32 hex digits. */
const PAIR_ID_LENGTH = 35;

/** The pair of passages a finding is about. One stored before findings had their own ids has just the pair's. */
export const pairIdOf = (findingId: string): string => findingId.slice(0, PAIR_ID_LENGTH);

type Pair = { a: StoredPassage; b: StoredPassage };

const inOrder = (sides: unknown[]) => sides.map((side) => JSON.stringify(side)).sort().join("\n");

/** One id per pair of passages, whichever side comes first. */
async function pairId({ a, b }: Pair): Promise<string> {
  const sides = [a, b].map(({ passage, digest }) => [passage.documentId, digest]);
  return `cf-${(await sha256Hex(inOrder(sides))).slice(0, PAIR_ID_LENGTH - 3)}`;
}

/** The passages with their headings, and which one of its likes each is: a document can say the same thing twice. */
const passagesDigest = ({ a, b }: Pair): Promise<string> =>
  sha256Hex(inOrder([a, b].map(({ passage, digest, repeat }) => [passage.documentId, digest, passage.sectionHeading, repeat])));

/** Both documents as the detector reads them: a clash can come or go with the text around a passage. */
const documentsDigest = ({ a, b }: Pair): Promise<string> =>
  sha256Hex(inOrder([a, b].map(({ passage, documentState }) => [passage.documentId, passage.documentTitle, documentState])));

/**
 * The pairs this detector still has to answer for. A full answer with a clash in it holds for as long as both passages
 * do, so a second reading can't reword it; one without, for as long as both documents do.
 */
export async function uncheckedPairs<Item extends Pair>(db: SqlExecutor, pairs: Item[]): Promise<Item[]> {
  const keys = await Promise.all(pairs.map(async (pair) => [await passagesDigest(pair), await documentsDigest(pair)]));
  const { results } = await db
    .prepare(
      `SELECT c.passages_digest FROM json_each(?) q
       JOIN conflict_pair_checks c ON c.passages_digest = json_extract(q.value, '$[0]')
       WHERE c.detector = ? AND (c.found = 1 OR c.documents_digest = json_extract(q.value, '$[1]'))`,
    )
    .bind(JSON.stringify(keys), CONFLICT_DETECTOR.version)
    .all<{ passages_digest: string }>();
  const checked = new Set(results.map((row) => row.passages_digest));
  return pairs.filter((_, index) => !checked.has(keys[index][0]));
}

/** Remembers that this detector answered for these pairs in full, and whether it found a clash. Store that first. */
export async function markPairsChecked(
  db: SqlExecutor,
  pairs: Array<Pair & { found: boolean }>,
  now = Date.now(),
): Promise<void> {
  if (pairs.length === 0) {
    return;
  }
  const statements = await Promise.all(
    pairs.map(async (pair) =>
      db
        .prepare(
          `INSERT INTO conflict_pair_checks
             (passages_digest, detector, a_document_id, a_digest, b_document_id, b_digest, documents_digest, found, checked_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (passages_digest, detector) DO UPDATE SET
             documents_digest = excluded.documents_digest, found = excluded.found, checked_at = excluded.checked_at`,
        )
        .bind(
          await passagesDigest(pair),
          CONFLICT_DETECTOR.version,
          ...[pair.a, pair.b].flatMap(({ passage, digest }) => [passage.documentId, digest]),
          await documentsDigest(pair),
          pair.found ? 1 : 0,
          now,
        ),
    ),
  );
  await db.batch(statements);
}

/**
 * Stores a clash between two passages, once: one whose quotes overlap a stored one's on both sides is that same clash
 * in other words. The first wording stands, and its place in both passages is the rest of the id.
 */
export async function saveConflict(
  db: SqlExecutor,
  found: { a: { stored: StoredPassage; quote: string }; b: { stored: StoredPassage; quote: string }; difference: string },
  now = Date.now(),
): Promise<void> {
  const side = ({ stored, quote }: { stored: StoredPassage; quote: string }) => {
    const start = stored.passage.content.indexOf(quote);
    if (start < 0) {
      throw new Error(`the quote isn't in chunk ${stored.passage.chunkId}`);
    }
    return [stored.passage.documentId, stored.digest, start, start + quote.length] as const;
  };
  const [a, b] = [side(found.a), side(found.b)];
  const place = (await sha256Hex(inOrder([a, b]))).slice(0, 16);
  const overlaps = (column: "a" | "b", [document, digest, start, end]: readonly [string, string, string, string]) =>
    `${column}_document_id = ${document} AND ${column}_digest = ${digest} AND ${column}_start < ${end} AND ${start} < ${column}_end`;
  const [left, right] = [["?3", "?4", "?5", "?6"], ["?7", "?8", "?9", "?10"]] as const;
  await db
    .prepare(
      `INSERT INTO conflicts (id, detector, a_document_id, a_digest, a_start, a_end, b_document_id, b_digest, b_start, b_end, difference, found_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12
       WHERE NOT EXISTS (SELECT 1 FROM conflicts
         WHERE (${overlaps("a", left)} AND ${overlaps("b", right)}) OR (${overlaps("a", right)} AND ${overlaps("b", left)}))`,
    )
    .bind(
      `${await pairId({ a: found.a.stored, b: found.b.stored })}-${place}`,
      CONFLICT_DETECTOR.version,
      ...a,
      ...b,
      found.difference,
      now,
    )
    .run();
}

/** One side, with the date its document took effect. */
export type FoundSide = ConflictSide & { effectiveDate: string | null };
export type FoundConflict = { id: string; generationId: string; difference: string; foundAt: number; a: FoundSide; b: FoundSide };

/**
 * The clashes between passages a generation has now, newest first. Not yet checked against anyone's rights: show one
 * only to an admin who can read both its documents in the same generation.
 */
export async function loadConflicts(
  db: SqlExecutor,
  /** Null: the active one. Each clash says which that was, so its documents can be read from the same one. */
  generationId: string | null,
): Promise<FoundConflict[]> {
  const passage = (side: "a" | "b") =>
    `json_object('chunkId', k${side}.chunk_id, 'documentId', k${side}.document_id, 'documentTitle', t${side}.title,
       'sectionHeading', k${side}.heading, 'content', k${side}.content, 'charStart', k${side}.start_offset) AS ${side}_passage,
     t${side}.effective_date AS ${side}_effective`;
  // CROSS JOIN and + keep SQLite to this order: from the few findings to their documents' passages. Left to choose, it
  // pairs every passage of the generation with every other one first.
  const join = (side: "a" | "b") =>
    `CROSS JOIN chunks k${side} ON k${side}.document_id = f.${side}_document_id AND k${side}.content_digest = f.${side}_digest
       AND +k${side}.generation_id = COALESCE(?, (SELECT active_generation_id FROM corpus_state WHERE singleton = 1))
     CROSS JOIN document_catalog t${side} ON t${side}.document_id = k${side}.document_id AND t${side}.generation_id = k${side}.generation_id`;
  const { results } = await db
    .prepare(
      `SELECT f.id, ka.generation_id, f.difference, f.found_at, f.a_start, f.a_end, f.b_start, f.b_end, ${passage("a")}, ${passage("b")}
       FROM conflicts f ${join("a")} ${join("b")}
       GROUP BY f.id ORDER BY f.found_at DESC, f.id`,
    )
    .bind(generationId, generationId)
    .all<{
      id: string;
      generation_id: string;
      difference: string;
      found_at: number;
      a_start: number;
      a_end: number;
      b_start: number;
      b_end: number;
      a_passage: string;
      a_effective: string | null;
      b_passage: string;
      b_effective: string | null;
    }>();
  const side = (json: string, start: number, end: number, effectiveDate: string | null): FoundSide => {
    const read = JSON.parse(json) as ConflictPassage;
    return { passage: read, quote: read.content.slice(start, end), effectiveDate };
  };
  return results.map((row) => ({
    id: row.id,
    generationId: row.generation_id,
    difference: row.difference,
    foundAt: row.found_at,
    a: side(row.a_passage, row.a_start, row.a_end, row.a_effective),
    b: side(row.b_passage, row.b_start, row.b_end, row.b_effective),
  }));
}

/**
 * The clashes an admin should see: each once, though overlapping passages can hold it twice, and none of a pair that
 * was put aside, nor a copy of one in another pair.
 */
export function openConflicts(found: FoundConflict[], dismissed: ReadonlySet<string>): FoundConflict[] {
  const shown: FoundConflict[] = [];
  // A Worker from before findings had their own ids puts aside the finding: it means the pair.
  const aside = new Set([...dismissed].map(pairIdOf));
  const settled = found.filter(({ id }) => aside.has(pairIdOf(id)));
  for (const conflict of found) {
    if (![...settled, ...shown].some((earlier) => earlier.id === conflict.id || samePair(earlier, conflict))) {
      shown.push(conflict);
    }
  }
  return shown;
}
