import type { AccessScope } from "../acl/acl-group";
import { aclGroupKey } from "../acl/acl-group";
import { EMBEDDING_DIMENSIONS, EMBEDDING_MODEL } from "../embeddings/instructions";
import { embedWithWorkersAi, type WorkersAiRunner } from "../embeddings/workers-ai-embed";
import { REAL_STACK_FINGERPRINT } from "../retrieve/fingerprint";
import type { DocumentDates } from "../contracts/library";
import type { SqlExecutor } from "../store/corpus-d1";
import {
  datesMetadata,
  fileNameOf,
  UPSERT_BODY_SQL,
  UPSERT_CATALOG_SQL,
} from "../store/document-catalog";
import { UPSERT_CHUNK_SQL } from "../store/generations";
import { chunkDocument } from "./chunker";
import { MutationPendingError } from "./draft-checks";
import { IndexFailure, UploadFailure } from "./error-codes";
import { contentDigest, generationNamespace, sha256Hex, vectorIdForChunk } from "./digests";

/** The source every admin upload belongs to. A connector has its own source row. */
export const UPLOADS_SOURCE_ID = "src-uploads";
const WRITE_BATCH = 20;
const VECTOR_GET_LIMIT = 20;
/** The most one upsert from a Worker may carry. */
const VECTOR_UPSERT_LIMIT = 1000;
const VECTOR_DELETE_LIMIT = 100;
const EMBED_BATCH = 8;
/**
 * Base chunks per copy page: as many as one upsert carries. Vectorize refuses upserts that come too fast (40041, Too Many
 * Requests): 50 small ones took up to 2 minutes and some passed only on their last retry
 * (evals/system-evals/2026-12-24-draft-check-time.md).
 */
const COPY_PAGE = VECTOR_UPSERT_LIMIT;
/** Rows per D1 batch of a copy page: one batch call may take at most 30 seconds. */
const COPY_WRITE_BATCH = 100;
/** Vector reads in flight at a time. */
const COPY_READS = 6;
export const EMBED_RANGE = 40;

export type VectorRecord = {
  id: string;
  values: number[];
  namespace: string;
  metadata: Record<string, string>;
};

/** The Vectorize binding surface the pipeline needs. Tests inject a recording fake. */
export type VectorPort = {
  upsert(vectors: VectorRecord[]): Promise<{ mutationId?: string } | void>;
  getByIds(ids: string[]): Promise<
    Array<{
      id: string;
      values?: ArrayLike<number>;
      namespace?: string;
      metadata?: Record<string, unknown>;
    }>
  >;
  deleteByIds(ids: string[]): Promise<{ mutationId?: string } | void>;
  describe(): Promise<{ processedUpToMutation?: unknown }>;
};

/** The index with its errors told apart from the database's and the model's. */
export function indexPort(index: VectorPort): VectorPort {
  const call = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (error) {
      throw new IndexFailure(error);
    }
  };
  return {
    upsert: (vectors) => call(() => index.upsert(vectors)),
    getByIds: (ids) => call(() => index.getByIds(ids)),
    deleteByIds: (ids) => call(() => index.deleteByIds(ids)),
    describe: () => call(() => index.describe()),
  };
}

export type IndexContext = {
  db: SqlExecutor;
  ai: WorkersAiRunner | null;
  vectors: VectorPort | null;
};

export type DocumentToIndex = {
  documentId: string;
  title: string;
  sourcePath: string;
  sourceName: string;
  accessScope: AccessScope;
  allowedRoles: string[];
  allowedDepartments: string[];
  /** Catalog fields and anything else kept with the chunks (owner_user_id for private). */
  metadata: Record<string, unknown>;
  r2Key: string;
  /** The catalog's file name. Defaults to the last segment of `sourcePath`; a synced file names its repository path. */
  fileName?: string;
};

function ownerOfMetadata(metadata: Record<string, unknown>): string {
  return typeof metadata.owner_user_id === "string" ? metadata.owner_user_id : "";
}

function chunksOf(arr: string[], size: number): string[][] {
  const out: string[][] = [];
  for (let index = 0; index < arr.length; index += size) {
    out.push(arr.slice(index, index + size));
  }
  return out;
}

async function recordMutation(
  db: SqlExecutor,
  generationId: string,
  result: { mutationId?: string } | void,
  now: number,
): Promise<string | null> {
  const mutationId = result && typeof result.mutationId === "string" ? result.mutationId : "";
  if (!mutationId) {
    return null;
  }
  await db
    .prepare(
      `INSERT INTO vector_mutations (generation_id, mutation_id, recorded_at)
       VALUES (?, ?, ?)
       ON CONFLICT(generation_id, mutation_id) DO NOTHING`,
    )
    .bind(generationId, mutationId, now)
    .run();
  return mutationId;
}

async function deleteVectors(
  ctx: IndexContext,
  generationId: string,
  vectorIds: string[],
  now: number,
): Promise<void> {
  if (!ctx.vectors) {
    return;
  }
  for (const batch of chunksOf(vectorIds, VECTOR_DELETE_LIMIT)) {
    await recordMutation(ctx.db, generationId, await ctx.vectors.deleteByIds(batch), now);
  }
}

/**
 * Replaces everything the draft holds for one document: old vectors, chunks,
 * version, catalog and body rows go first, then the new version and chunks are
 * written. Safe to run again after a partial failure. With a `documentSourceId`
 * the `documents` row is written under that source (the uploads source row is
 * created on first use; a connector's exists from connect); `null` leaves it.
 */
export async function writeDocumentChunks(
  ctx: IndexContext,
  input: {
    generationId: string;
    doc: DocumentToIndex;
    body: string;
    documentSourceId: string | null;
    now?: number;
  },
): Promise<{ chunkCount: number; headings: string[] }> {
  const now = input.now ?? Date.now();
  const { db } = ctx;
  const { generationId, doc } = input;
  if (input.documentSourceId === UPLOADS_SOURCE_ID) {
    await db
      .prepare(
        `INSERT INTO sources (id, kind, display_name, config_json, created_at)
         VALUES (?, 'upload', 'Uploads', '{}', ?)
         ON CONFLICT(id) DO NOTHING`,
      )
      .bind(UPLOADS_SOURCE_ID, now)
      .run();
  }
  if (input.documentSourceId !== null) {
    await db
      .prepare(
        `INSERT INTO documents (id, source_id, path, access_scope, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET path = excluded.path, access_scope = excluded.access_scope`,
      )
      .bind(doc.documentId, input.documentSourceId, doc.sourcePath, doc.accessScope, now)
      .run();
  }
  const old = await db
    .prepare(`SELECT vector_id FROM chunks WHERE generation_id = ? AND document_id = ?`)
    .bind(generationId, doc.documentId)
    .all<{ vector_id: string }>();
  await deleteVectors(
    ctx,
    generationId,
    old.results.map((row) => row.vector_id),
    now,
  );
  await db.batch([
    db.prepare(`DELETE FROM chunks WHERE generation_id = ? AND document_id = ?`).bind(generationId, doc.documentId),
    db.prepare(`DELETE FROM document_catalog WHERE generation_id = ? AND document_id = ?`).bind(generationId, doc.documentId),
    db.prepare(`DELETE FROM document_bodies WHERE generation_id = ? AND document_id = ?`).bind(generationId, doc.documentId),
    db.prepare(`DELETE FROM document_versions WHERE generation_id = ? AND document_id = ?`).bind(generationId, doc.documentId),
  ]);
  const versionId = `dv-${(await contentDigest(`${doc.documentId}:${generationId}`)).slice(0, 40)}`;
  await db
    .prepare(
      `INSERT INTO document_versions (
         id, document_id, generation_id, r2_key, content_digest, byte_size, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(document_id, generation_id) DO NOTHING`,
    )
    .bind(
      versionId,
      doc.documentId,
      generationId,
      doc.r2Key,
      await contentDigest(input.body),
      new TextEncoder().encode(input.body).byteLength,
      now,
    )
    .run();
  const chunks = chunkDocument(
    { documentId: doc.documentId, content: input.body },
    {
      maxTokens: REAL_STACK_FINGERPRINT.maxTokens,
      overlapTokens: REAL_STACK_FINGERPRINT.overlapTokens,
    },
  );
  const ownerUserId = ownerOfMetadata(doc.metadata);
  const aclGroup = await aclGroupKey({
    accessScope: doc.accessScope,
    allowedRoles: doc.allowedRoles,
    allowedDepartments: doc.allowedDepartments,
    ownerUserId,
  });
  const metadata = JSON.stringify({
    ...doc.metadata,
    owner_user_id: ownerUserId,
    title: doc.title,
    source_name: doc.sourceName,
  });
  const pending: Array<ReturnType<SqlExecutor["prepare"]>> = [];
  for (const chunk of chunks) {
    const storedChunkId = `${chunk.chunkId}--${generationId}`;
    pending.push(
      db.prepare(UPSERT_CHUNK_SQL).bind(
        storedChunkId,
        doc.documentId,
        versionId,
        generationId,
        chunk.sectionHeading,
        chunk.chunkIndex,
        chunk.content,
        chunk.charStart,
        chunk.charEnd,
        await contentDigest(chunk.content),
        await vectorIdForChunk(storedChunkId),
        aclGroup,
        doc.accessScope,
        JSON.stringify(doc.allowedRoles),
        JSON.stringify(doc.allowedDepartments),
        metadata,
        now,
      ),
    );
    if (pending.length >= WRITE_BATCH) {
      await db.batch(pending.splice(0, pending.length));
    }
  }
  if (pending.length > 0) {
    await db.batch(pending);
  }
  const headings = [...new Set(chunks.map((chunk) => chunk.sectionHeading).filter(Boolean))];
  return { chunkCount: chunks.length, headings };
}

type StoredChunk = {
  chunk_id: string;
  vector_id: string;
  content: string;
  content_digest: string;
  acl_group: string;
};

/**
 * True when vectors of this generation can be copied into a new one: same
 * embedding model and dimensions as the current configuration. Every reuse
 * path asks this.
 */
async function embeddingsReusableFrom(db: SqlExecutor, generationId: string): Promise<boolean> {
  const source = await db
    .prepare(`SELECT embedding_model, embedding_dimensions FROM corpus_generations WHERE id = ?`)
    .bind(generationId)
    .first<{ embedding_model: string; embedding_dimensions: number }>();
  return (
    source !== null &&
    source.embedding_model === EMBEDDING_MODEL &&
    source.embedding_dimensions === EMBEDDING_DIMENSIONS
  );
}

async function reusableVectors(
  ctx: IndexContext,
  reuseFromGenerationId: string | null,
  rows: Array<Pick<StoredChunk, "content_digest">>,
): Promise<Map<string, number[]>> {
  const reusable = new Map<string, number[]>();
  if (!ctx.vectors || !reuseFromGenerationId || rows.length === 0) {
    return reusable;
  }
  if (!(await embeddingsReusableFrom(ctx.db, reuseFromGenerationId))) {
    return reusable;
  }
  const digests = [...new Set(rows.map((row) => row.content_digest))];
  const found = await ctx.db
    .prepare(
      `SELECT content_digest, vector_id FROM chunks
       WHERE generation_id = ? AND content_digest IN (${digests.map(() => "?").join(",")})`,
    )
    .bind(reuseFromGenerationId, ...digests)
    .all<{ content_digest: string; vector_id: string }>();
  const oldIdByDigest = new Map<string, string>();
  for (const row of found.results) {
    if (!oldIdByDigest.has(row.content_digest)) {
      oldIdByDigest.set(row.content_digest, row.vector_id);
    }
  }
  const valuesById = new Map<string, number[]>();
  for (const batch of chunksOf([...new Set(oldIdByDigest.values())], VECTOR_GET_LIMIT)) {
    for (const vector of await ctx.vectors.getByIds(batch)) {
      if (vector.values && vector.values.length === EMBEDDING_DIMENSIONS) {
        valuesById.set(vector.id, Array.from(vector.values));
      }
    }
  }
  for (const [digest, oldId] of oldIdByDigest) {
    const values = valuesById.get(oldId);
    if (values) {
      reusable.set(digest, values);
    }
  }
  return reusable;
}

/**
 * Embeds (or reuses) and upserts the vectors for chunks [from, to) of one
 * document. Idempotent: the vector ids are fixed by the chunk rows, so a replay
 * writes the same ids again. With no index or no model bound nothing is
 * written and the caller records a keyword-only draft.
 */
export async function embedChunkRange(
  ctx: IndexContext,
  input: {
    generationId: string;
    documentId: string;
    from: number;
    to: number;
    reuseFromGenerationId: string | null;
    now?: number;
  },
): Promise<{ embedded: number; reused: number; skipped: number }> {
  const now = input.now ?? Date.now();
  const rows = (
    await ctx.db
      .prepare(
        `SELECT chunk_id, vector_id, content, content_digest, acl_group FROM chunks
         WHERE generation_id = ? AND document_id = ? AND chunk_index >= ? AND chunk_index < ?
         ORDER BY chunk_index`,
      )
      .bind(input.generationId, input.documentId, input.from, input.to)
      .all<StoredChunk>()
  ).results;
  if (!ctx.vectors || !ctx.ai) {
    return { embedded: 0, reused: 0, skipped: rows.length };
  }
  const reusable = await reusableVectors(ctx, input.reuseFromGenerationId, rows);
  const namespace = await generationNamespace(input.generationId);
  const values = new Map<string, number[]>();
  const toEmbed: StoredChunk[] = [];
  for (const row of rows) {
    const reused = reusable.get(row.content_digest);
    if (reused) {
      values.set(row.chunk_id, reused);
    } else {
      toEmbed.push(row);
    }
  }
  for (let index = 0; index < toEmbed.length; index += EMBED_BATCH) {
    const slice = toEmbed.slice(index, index + EMBED_BATCH);
    const embeddings = await embedWithWorkersAi(ctx.ai, EMBEDDING_MODEL, {
      kind: "documents",
      texts: slice.map((row) => row.content),
    });
    for (const [offset, embedding] of embeddings.entries()) {
      values.set(slice[offset].chunk_id, embedding);
    }
  }
  const records: VectorRecord[] = rows.map((row) => ({
    id: row.vector_id,
    values: values.get(row.chunk_id)!,
    namespace,
    metadata: { acl_group: row.acl_group },
  }));
  for (let index = 0; index < records.length; index += VECTOR_UPSERT_LIMIT) {
    const result = await ctx.vectors.upsert(records.slice(index, index + VECTOR_UPSERT_LIMIT));
    const recorded = await recordMutation(ctx.db, input.generationId, result, now);
    if (!recorded) {
      throw new IndexFailure("Vectorize returned no mutation identifier for an upsert");
    }
  }
  return { embedded: toEmbed.length, reused: rows.length - toEmbed.length, skipped: 0 };
}

/** Writes the catalog row (and the body when given) once a document's chunks exist. */
export async function finalizeDocument(
  ctx: IndexContext,
  input: {
    generationId: string;
    doc: DocumentToIndex;
    body: string | null;
    department: string | null;
    now?: number;
  },
): Promise<{ chunkCount: number }> {
  const now = input.now ?? Date.now();
  const { db } = ctx;
  const chunks = await db
    .prepare(`SELECT heading FROM chunks WHERE generation_id = ? AND document_id = ? ORDER BY chunk_index`)
    .bind(input.generationId, input.doc.documentId)
    .all<{ heading: string }>();
  const headings = [...new Set(chunks.results.map((row) => row.heading).filter(Boolean))];
  const statements = [
    db.prepare(UPSERT_CATALOG_SQL).bind(
      input.doc.documentId,
      input.generationId,
      input.doc.title,
      input.department,
      typeof input.doc.metadata.version === "string" ? input.doc.metadata.version : null,
      typeof input.doc.metadata.effective_date === "string" ? input.doc.metadata.effective_date : null,
      typeof input.doc.metadata.review_by === "string" ? input.doc.metadata.review_by : null,
      JSON.stringify(headings),
      input.doc.accessScope,
      JSON.stringify(input.doc.allowedRoles),
      JSON.stringify(input.doc.allowedDepartments),
      JSON.stringify({
        ...input.doc.metadata,
        owner_user_id: ownerOfMetadata(input.doc.metadata),
        title: input.doc.title,
        source_name: input.doc.sourceName,
      }),
      chunks.results.length,
      input.doc.fileName ?? fileNameOf(input.doc.sourcePath),
      now,
    ),
  ];
  if (input.body !== null) {
    statements.push(
      db.prepare(UPSERT_BODY_SQL).bind(input.doc.documentId, input.generationId, input.body, 0),
    );
  }
  await db.batch(statements);
  return { chunkCount: chunks.results.length };
}

/**
 * Catalog, bodies and version rows of every base document (or just one, when
 * `documentId` is given), copied in one atomic batch.
 */
export async function copyBaseDocuments(
  db: SqlExecutor,
  input: { draftGenerationId: string; baseGenerationId: string; documentId?: string },
): Promise<void> {
  const tag = (await sha256Hex(input.draftGenerationId)).slice(0, 8);
  const only = input.documentId === undefined ? "" : " AND document_id = ?";
  const scope = input.documentId === undefined ? [] : [input.documentId];
  await db.batch([
    db
      .prepare(
        `INSERT INTO document_catalog (
           document_id, generation_id, title, department, version, effective_date, review_by, headings_json,
           access_scope, allowed_roles, allowed_departments, metadata, chunk_count, file_name, updated_at
         )
         SELECT document_id, ?, title, department, version, effective_date, review_by, headings_json,
           access_scope, allowed_roles, allowed_departments, metadata, chunk_count, file_name, updated_at
         FROM document_catalog WHERE generation_id = ?${only} AND true
         ON CONFLICT(document_id, generation_id) DO NOTHING`,
      )
      .bind(input.draftGenerationId, input.baseGenerationId, ...scope),
    db
      .prepare(
        `INSERT INTO document_bodies (document_id, generation_id, body, reconstructed)
         SELECT document_id, ?, body, reconstructed FROM document_bodies WHERE generation_id = ?${only} AND true
         ON CONFLICT(document_id, generation_id) DO NOTHING`,
      )
      .bind(input.draftGenerationId, input.baseGenerationId, ...scope),
    db
      .prepare(
        `INSERT INTO document_versions (
           id, document_id, generation_id, r2_key, content_digest, byte_size, created_at
         )
         SELECT id || '-' || ?, document_id, ?, r2_key, content_digest, byte_size, created_at
         FROM document_versions WHERE generation_id = ?${only} AND true
         ON CONFLICT(document_id, generation_id) DO NOTHING`,
      )
      .bind(tag, input.draftGenerationId, input.baseGenerationId, ...scope),
  ]);
}

/**
 * Removes everything the draft holds for one document: its vectors (recorded
 * as index mutations so reconciliation waits for them), chunks, catalog, body
 * and version rows. Idempotent.
 */
export async function removeDocumentFromDraft(
  ctx: IndexContext,
  input: { generationId: string; documentId: string; now?: number },
): Promise<void> {
  const now = input.now ?? Date.now();
  const { db } = ctx;
  const old = await db
    .prepare(`SELECT vector_id FROM chunks WHERE generation_id = ? AND document_id = ?`)
    .bind(input.generationId, input.documentId)
    .all<{ vector_id: string }>();
  await deleteVectors(ctx, input.generationId, old.results.map((row) => row.vector_id), now);
  await db.batch([
    db.prepare(`DELETE FROM chunks WHERE generation_id = ? AND document_id = ?`).bind(input.generationId, input.documentId),
    db.prepare(`DELETE FROM document_catalog WHERE generation_id = ? AND document_id = ?`).bind(input.generationId, input.documentId),
    db.prepare(`DELETE FROM document_bodies WHERE generation_id = ? AND document_id = ?`).bind(input.generationId, input.documentId),
    db.prepare(`DELETE FROM document_versions WHERE generation_id = ? AND document_id = ?`).bind(input.generationId, input.documentId),
  ]);
}

/** Sets one draft document's dates in its catalog row and in the metadata of that row and its chunks. */
function datesStatements(
  db: SqlExecutor,
  input: { generationId: string; documentId: string; dates: DocumentDates },
): Array<ReturnType<SqlExecutor["prepare"]>> {
  const patch = JSON.stringify(datesMetadata(input.dates));
  const scope = [input.generationId, input.documentId];
  return [
    db
      .prepare(
        `UPDATE document_catalog SET effective_date = ?, review_by = ?, metadata = json_patch(metadata, ?)
         WHERE generation_id = ? AND document_id = ?`,
      )
      .bind(input.dates.effectiveDate, input.dates.reviewBy, patch, ...scope),
    db
      .prepare(`UPDATE chunks SET metadata = json_patch(metadata, ?) WHERE generation_id = ? AND document_id = ?`)
      .bind(patch, ...scope),
  ];
}

/**
 * Gives one document new readers in the draft, as the pipeline would have
 * written them: every chunk's scope, role and department lists and
 * `acl_group`, the catalog row, and the `acl_group` metadata of each of its
 * vectors (see repairDraftVectorReaders). With `dates` it sets the document's
 * dates too, in the same batch; without, they stay. No text is embedded again.
 * Idempotent. Throws when the draft doesn't hold the document, and
 * MutationPendingError while no vector values are visible to re-upsert.
 */
export async function setDocumentReadersInDraft(
  ctx: IndexContext,
  input: {
    generationId: string;
    documentId: string;
    acl: { accessScope: Exclude<AccessScope, "private">; allowedRoles: string[]; allowedDepartments: string[] };
    dates?: DocumentDates | null;
    now?: number;
  },
): Promise<{ chunks: number }> {
  const now = input.now ?? Date.now();
  const { db } = ctx;
  const { generationId, documentId, acl } = input;
  const held = await db
    .prepare(`SELECT 1 AS held FROM document_catalog WHERE generation_id = ? AND document_id = ?`)
    .bind(generationId, documentId)
    .first<{ held: number }>();
  if (!held) {
    throw new UploadFailure("INTERNAL", "the document isn't in the draft");
  }
  const aclGroup = await aclGroupKey({ ...acl, ownerUserId: "" });
  const roles = JSON.stringify(acl.allowedRoles);
  const departments = JSON.stringify(acl.allowedDepartments);
  await db.batch([
    db
      .prepare(
        `UPDATE chunks SET access_scope = ?, allowed_roles = ?, allowed_departments = ?, acl_group = ?
         WHERE generation_id = ? AND document_id = ?`,
      )
      .bind(acl.accessScope, roles, departments, aclGroup, generationId, documentId),
    db
      .prepare(
        `UPDATE document_catalog SET access_scope = ?, allowed_roles = ?, allowed_departments = ?, updated_at = ?
         WHERE generation_id = ? AND document_id = ?`,
      )
      .bind(acl.accessScope, roles, departments, now, generationId, documentId),
    ...(input.dates ? datesStatements(db, { generationId, documentId, dates: input.dates }) : []),
  ]);
  await repairDraftVectorReaders(ctx, { generationId, documentId, now });
  const chunks = await db
    .prepare(`SELECT COUNT(*) AS n FROM chunks WHERE generation_id = ? AND document_id = ?`)
    .bind(generationId, documentId)
    .first<{ n: number }>();
  return { chunks: chunks?.n ?? 0 };
}

/**
 * Re-upserts every vector of one draft document whose index copy doesn't carry
 * the `acl_group` its chunk row has in D1 (or isn't visible yet), so the index
 * matches D1 for reconciliation. The values come from the visible draft vector
 * or, while the base copy's own upserts are still being applied, from the base
 * generation's vector with the same content: the same text in the same
 * embedding space, so nothing is embedded. Vectorize applies mutations in
 * order, so this write lands after the copy's. Writes nothing when every
 * vector already matches. Throws MutationPendingError when a stale vector has
 * no values visible anywhere yet; the caller waits and calls again.
 */
export async function repairDraftVectorReaders(
  ctx: IndexContext,
  input: { generationId: string; documentId: string; now?: number },
): Promise<{ upserted: number }> {
  if (!ctx.vectors) {
    return { upserted: 0 };
  }
  const now = input.now ?? Date.now();
  const { db } = ctx;
  const { generationId, documentId } = input;
  const rows = (
    await db
      .prepare(
        `SELECT vector_id, content_digest, acl_group FROM chunks
         WHERE generation_id = ? AND document_id = ? ORDER BY chunk_index`,
      )
      .bind(generationId, documentId)
      .all<{ vector_id: string; content_digest: string; acl_group: string }>()
  ).results;
  const namespace = await generationNamespace(generationId);
  const aclByVector = new Map(rows.map((row) => [row.vector_id, row.acl_group]));
  const visible = new Map<string, { values: number[]; current: boolean }>();
  for (const ids of chunksOf(rows.map((row) => row.vector_id), VECTOR_GET_LIMIT)) {
    for (const vector of await ctx.vectors.getByIds(ids)) {
      if (vector.values && vector.values.length === EMBEDDING_DIMENSIONS) {
        visible.set(vector.id, {
          values: Array.from(vector.values),
          current: vector.namespace === namespace && vector.metadata?.acl_group === aclByVector.get(vector.id),
        });
      }
    }
  }
  const stale = rows.filter((row) => !visible.get(row.vector_id)?.current);
  if (stale.length === 0) {
    return { upserted: 0 };
  }
  const unseen = stale.filter((row) => !visible.has(row.vector_id));
  const base = unseen.length
    ? await db
        .prepare(`SELECT base_generation_id FROM drafts WHERE generation_id = ?`)
        .bind(generationId)
        .first<{ base_generation_id: string | null }>()
    : null;
  const fromBase = await reusableVectors(ctx, base?.base_generation_id ?? null, unseen);
  const records: VectorRecord[] = stale.map((row) => {
    const values = visible.get(row.vector_id)?.values ?? fromBase.get(row.content_digest);
    if (!values) {
      throw new MutationPendingError();
    }
    return { id: row.vector_id, values, namespace, metadata: { acl_group: row.acl_group } };
  });
  for (let index = 0; index < records.length; index += VECTOR_UPSERT_LIMIT) {
    const result = await ctx.vectors.upsert(records.slice(index, index + VECTOR_UPSERT_LIMIT));
    if (!(await recordMutation(db, generationId, result, now))) {
      throw new IndexFailure("Vectorize returned no mutation identifier for an upsert");
    }
  }
  return { upserted: records.length };
}

/**
 * How long after a draft closed a workflow step that started before the close
 * may still be running. Ingestion steps time out after 10 minutes; this is
 * three times that. Until it has passed, a discarded draft's vector ids are
 * kept, because such a step may still upsert one of them.
 */
export const DISCARD_GRACE_MS = 30 * 60 * 1000;
/** Pages of VECTOR_DELETE_LIMIT ids one purge pass deletes after the grace window. */
const PURGE_VECTOR_PAGES = 50;
/** Vector ids per tombstone DELETE, leaving one D1 parameter for the generation id. */
const TOMBSTONE_DELETE_BATCH = 99;

const DISCARDED_DRAFT = `SELECT 1 FROM drafts d JOIN corpus_generations g ON g.id = d.generation_id
  WHERE d.generation_id = ? AND d.closed_at IS NOT NULL AND g.state = 'failed' AND g.error_code = 'DISCARDED'`;

/**
 * Empties a discarded draft. Idempotent and safe to repeat from any caller (the
 * discard route, then the scheduled purge). A generation that is not a
 * discarded draft is never touched.
 *
 * 1. In one atomic batch, every vector id the draft's chunks name is kept as a
 *    tombstone and its chunks, catalog, bodies and versions are deleted. The
 *    write fence in the corpus schema refuses any row a late step tries to add.
 * 2. With `deleteVectorsNow` (the discard route) the tombstoned vectors are
 *    deleted at once, so the index does not hold them for the grace window.
 * 3. Once DISCARD_GRACE_MS has passed since the draft closed, no step that
 *    read rows before the discard can still upsert: every tombstoned vector is
 *    deleted again, the tombstones go, and the draft is marked purged. This
 *    pass is bounded; `purged: false` means call again.
 */
export async function purgeDiscardedDraft(
  ctx: IndexContext,
  generationId: string,
  options: { now?: number; deleteVectorsNow?: boolean } = {},
): Promise<{ purged: boolean }> {
  const now = options.now ?? Date.now();
  const { db } = ctx;
  const draft = await db
    .prepare(`SELECT d.closed_at, d.purged_at FROM drafts d JOIN corpus_generations g ON g.id = d.generation_id
       WHERE d.generation_id = ? AND d.closed_at IS NOT NULL AND g.state = 'failed' AND g.error_code = 'DISCARDED'`)
    .bind(generationId)
    .first<{ closed_at: number; purged_at: number | null }>();
  if (!draft) {
    return { purged: false };
  }
  if (draft.purged_at !== null) {
    return { purged: true };
  }
  const discarded = `AND EXISTS (${DISCARDED_DRAFT})`;
  await db.batch([
    db
      .prepare(
        `INSERT INTO discarded_vectors (generation_id, vector_id)
         SELECT generation_id, vector_id FROM chunks WHERE generation_id = ? ${discarded}
         ON CONFLICT (generation_id, vector_id) DO NOTHING`,
      )
      .bind(generationId, generationId),
    db.prepare(`DELETE FROM chunks WHERE generation_id = ? ${discarded}`).bind(generationId, generationId),
    db.prepare(`DELETE FROM document_catalog WHERE generation_id = ? ${discarded}`).bind(generationId, generationId),
    db.prepare(`DELETE FROM document_bodies WHERE generation_id = ? ${discarded}`).bind(generationId, generationId),
    db.prepare(`DELETE FROM document_versions WHERE generation_id = ? ${discarded}`).bind(generationId, generationId),
  ]);
  const tombstones = (afterId: string) =>
    db
      .prepare(
        `SELECT vector_id FROM discarded_vectors WHERE generation_id = ? AND vector_id > ?
         ORDER BY vector_id LIMIT ?`,
      )
      .bind(generationId, afterId, VECTOR_DELETE_LIMIT)
      .all<{ vector_id: string }>();
  if (now < draft.closed_at + DISCARD_GRACE_MS) {
    if (options.deleteVectorsNow) {
      let after = "";
      for (;;) {
        const ids = (await tombstones(after)).results.map((row) => row.vector_id);
        if (ids.length === 0) {
          break;
        }
        await deleteVectors(ctx, generationId, ids, now);
        after = ids[ids.length - 1];
      }
    }
    return { purged: false };
  }
  for (let page = 0; page < PURGE_VECTOR_PAGES; page += 1) {
    const ids = (await tombstones("")).results.map((row) => row.vector_id);
    if (ids.length === 0) {
      await db
        .prepare(`UPDATE drafts SET purged_at = ? WHERE generation_id = ? AND purged_at IS NULL`)
        .bind(now, generationId)
        .run();
      return { purged: true };
    }
    await deleteVectors(ctx, generationId, ids, now);
    // D1 binds at most 100 parameters per statement: the generation id plus 99 vector ids.
    for (let start = 0; start < ids.length; start += TOMBSTONE_DELETE_BATCH) {
      const slice = ids.slice(start, start + TOMBSTONE_DELETE_BATCH);
      await db
        .prepare(
          `DELETE FROM discarded_vectors WHERE generation_id = ? AND vector_id IN (${slice.map(() => "?").join(", ")})`,
        )
        .bind(generationId, ...slice)
        .run();
    }
  }
  return { purged: false };
}

type BaseChunkRow = {
  id: number;
  chunk_id: string;
  document_id: string;
  document_version_id: string;
  heading: string;
  chunk_index: number;
  content: string;
  start_offset: number;
  end_offset: number;
  content_digest: string;
  vector_id: string;
  acl_group: string;
  access_scope: string;
  allowed_roles: string;
  allowed_departments: string;
  metadata: string;
};

/**
 * Copies one page of base chunks into the draft: new chunk and vector ids. When
 * the base was embedded by the current model its vectors are reused through
 * getByIds; when it was not, the chunks are embedded again (or, with no model
 * to do that, the copy fails explicitly). Never mixes embedding spaces. A base
 * vector the index doesn't return is embedded again too: a chunk left without
 * one could never reconcile, and the draft could never go live.
 * Returns the cursor for the next page, or null when the base is exhausted.
 * `documentId` limits the copy to one document; `pageSize` is a test hook.
 */
export async function copyBaseChunkPage(
  ctx: IndexContext,
  input: {
    draftGenerationId: string;
    baseGenerationId: string;
    afterId: number;
    documentId?: string;
    pageSize?: number;
    now?: number;
  },
): Promise<{ nextAfterId: number | null; copied: number; baseVectorsMissing: number }> {
  const now = input.now ?? Date.now();
  const pageSize = input.pageSize ?? COPY_PAGE;
  const { db } = ctx;
  const only = input.documentId === undefined ? "" : " AND document_id = ?";
  const scope = input.documentId === undefined ? [] : [input.documentId];
  const page = (
    await db
      .prepare(`SELECT * FROM chunks WHERE generation_id = ? AND id > ?${only} ORDER BY id LIMIT ?`)
      .bind(input.baseGenerationId, input.afterId, ...scope, pageSize)
      .all<BaseChunkRow>()
  ).results;
  if (page.length === 0) {
    return { nextAfterId: null, copied: 0, baseVectorsMissing: 0 };
  }
  const reuse = ctx.vectors ? await embeddingsReusableFrom(db, input.baseGenerationId) : true;
  if (ctx.vectors && !reuse && !ctx.ai) {
    // Fail before any row is written: the draft cannot be built without a model.
    throw new UploadFailure("INDEX_UNAVAILABLE");
  }
  const tag = (await sha256Hex(input.draftGenerationId)).slice(0, 8);
  const baseSuffix = `--${input.baseGenerationId}`;
  const moved: Array<{ row: BaseChunkRow; chunkId: string; vectorId: string }> = [];
  const statements: Array<ReturnType<SqlExecutor["prepare"]>> = [];
  for (const row of page) {
    const stem = row.chunk_id.endsWith(baseSuffix) ? row.chunk_id.slice(0, -baseSuffix.length) : row.chunk_id;
    const chunkId = `${stem}--${input.draftGenerationId}`;
    const vectorId = await vectorIdForChunk(chunkId);
    moved.push({ row, chunkId, vectorId });
    statements.push(
      db.prepare(UPSERT_CHUNK_SQL).bind(
        chunkId,
        row.document_id,
        `${row.document_version_id}-${tag}`,
        input.draftGenerationId,
        row.heading,
        row.chunk_index,
        row.content,
        row.start_offset,
        row.end_offset,
        row.content_digest,
        vectorId,
        row.acl_group,
        row.access_scope,
        row.allowed_roles,
        row.allowed_departments,
        row.metadata,
        now,
      ),
    );
  }
  for (let index = 0; index < statements.length; index += COPY_WRITE_BATCH) {
    await db.batch(statements.slice(index, index + COPY_WRITE_BATCH));
  }
  let missing = 0;
  if (ctx.vectors) {
    const namespace = await generationNamespace(input.draftGenerationId);
    const valuesById = new Map<string, number[]>();
    if (reuse) {
      const { vectors } = ctx;
      const reads = chunksOf(
        moved.map((entry) => entry.row.vector_id),
        VECTOR_GET_LIMIT,
      );
      for (let from = 0; from < reads.length; from += COPY_READS) {
        const found = await Promise.all(reads.slice(from, from + COPY_READS).map((ids) => vectors.getByIds(ids)));
        for (const vector of found.flat()) {
          if (vector.values && vector.values.length === EMBEDDING_DIMENSIONS) {
            valuesById.set(vector.id, Array.from(vector.values));
          }
        }
      }
    }
    const toEmbed = moved.filter((entry) => !valuesById.has(entry.row.vector_id));
    missing = reuse ? toEmbed.length : 0;
    if (toEmbed.length > 0 && !ctx.ai) {
      // The step runs again, and the index may return them then.
      throw new UploadFailure("INDEX_UNAVAILABLE");
    }
    if (missing > 0) {
      // The draft heals itself, but the live library may be missing them too.
      console.error("live vectors not returned by the index, embedded again", missing);
    }
    for (let index = 0; index < toEmbed.length; index += EMBED_BATCH) {
      const slice = toEmbed.slice(index, index + EMBED_BATCH);
      const embeddings = await embedWithWorkersAi(ctx.ai!, EMBEDDING_MODEL, {
        kind: "documents",
        texts: slice.map((entry) => entry.row.content),
      });
      for (const [offset, embedding] of embeddings.entries()) {
        valuesById.set(slice[offset].row.vector_id, embedding);
      }
    }
    const records: VectorRecord[] = moved.map((entry) => ({
      id: entry.vectorId,
      values: valuesById.get(entry.row.vector_id)!,
      namespace,
      metadata: { acl_group: entry.row.acl_group },
    }));
    for (let index = 0; index < records.length; index += VECTOR_UPSERT_LIMIT) {
      const result = await ctx.vectors.upsert(records.slice(index, index + VECTOR_UPSERT_LIMIT));
      if (!(await recordMutation(db, input.draftGenerationId, result, now))) {
        throw new IndexFailure("Vectorize returned no mutation identifier for an upsert");
      }
    }
  }
  return {
    nextAfterId: page.length < pageSize ? null : page[page.length - 1].id,
    copied: page.length,
    baseVectorsMissing: missing,
  };
}
