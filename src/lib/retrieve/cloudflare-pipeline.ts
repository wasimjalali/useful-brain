import {
  aclFilterFor,
  aclSqlAndParams,
  enumerateAllowedAclGroups,
  filterChunks,
  fts5MatchQuery,
  ftsCandidateFetchLimit,
  keywordSearchSql,
  principalHasFullDocumentAccess,
  type Principal,
} from "../acl/access";
import type { AclShape } from "../acl/acl-group";
import { continuesTable, endsInTable } from "../answer/contract";
import { toolDeadlineSignal } from "../agent/deadlines";
import { calendarDay } from "../calendar-day";
import { EMBEDDING_MODEL, makesCurrentVectors } from "../embeddings/instructions";
import { embedWithWorkersAi, type WorkersAiRunner } from "../embeddings/workers-ai-embed";
import { buildVectorizeQuery } from "./cloudflare-query";
import { REAL_STACK_FINGERPRINT, fingerprintId, type RetrievalFingerprint } from "./fingerprint";
import { fuseCandidates, selectRerankHead, simpleRerank } from "./fusion";
import { queryLooksLiteral, rescoreLocally } from "./keyword-score";
import { applyRelevanceFloor, rerankWithHeading, type Reranker } from "./rerank";
import { expandParent } from "./parent-off";
import type { BestBelowFloor, ChunkRecord, OnSearchStage, SearchHit, SearchResponse, ScoredChunk } from "./types";

export type CorpusSql = {
  prepare(query: string): {
    bind(...values: unknown[]): {
      all<T>(): Promise<{ results: T[] }>;
      first<T>(): Promise<T | null>;
    };
  };
};

export type VectorizeIndex = {
  query(
    vector: number[],
    options: {
      topK: number;
      namespace: string;
      filter: Record<string, unknown>;
      returnMetadata?: "none" | "indexed" | "all";
    },
  ): Promise<{ matches: Array<{ id: string; score: number }> }>;
  upsert?(
    vectors: Array<{
      id: string;
      values: number[];
      namespace?: string;
      metadata?: Record<string, string>;
    }>,
  ): Promise<{ mutationId?: string } | void>;
};

type ChunkRow = {
  chunk_id: string;
  document_id: string;
  heading: string;
  content: string;
  chunk_index: number;
  start_offset: number;
  end_offset: number;
  access_scope: string;
  allowed_roles: string;
  allowed_departments: string;
  metadata: string;
  path: string | null;
};

/**
 * ACL shapes for a generation are immutable once the generation is built, so
 * per-pipeline-instance memoization removes one full chunk-table scan from
 * every search after the first within a turn. Only settled successes are
 * cached: a rejected load stays uncached so a transient D1 failure can
 * succeed on the next search instead of poisoning the rest of the turn.
 */
function memoizedAclShapes(
  db: CorpusSql,
  generationId: string,
  cache: Map<string, Promise<AclShape[]>>,
): Promise<AclShape[]> {
  const existing = cache.get(generationId);
  if (existing) {
    return existing;
  }
  const shapes = loadAclShapes(db, generationId).catch((error) => {
    cache.delete(generationId);
    throw error;
  });
  cache.set(generationId, shapes);
  return shapes;
}

/**
 * How long a question's vector may take before the search goes on by words only. Eleven times the p95 of the test
 * (0.27 s, evals/results/2027-01-01-openrouter-models.md), and it leaves most of a search's 10 s for the rest.
 */
const QUERY_EMBEDDING_MS = 3_000;

/** The index returned a vector D1 has no chunk for: a deletion it hasn't caught up with, or an orphan. */
export class UnknownVectorError extends Error {
  constructor() {
    super("Vectorize returned an ID absent from the active D1 generation");
    this.name = "UnknownVectorError";
  }
}

export class CloudflareKnowledgePipeline {
  private readonly aclShapes: Map<string, Promise<AclShape[]>> = new Map();
  private embedderMatch: Promise<boolean> | null = null;

  /** True when the generation's vectors were made by the model that embeds queries now. */
  private generationEmbedderMatches(): Promise<boolean> {
    this.embedderMatch ??= this.input.db
      .prepare(`SELECT embedding_model FROM corpus_generations WHERE id = ?`)
      .bind(this.input.generationId)
      .first<{ embedding_model: string }>()
      .then((row) => makesCurrentVectors(row?.embedding_model));
    return this.embedderMatch;
  }

  constructor(
    private readonly input: {
      db: CorpusSql;
      vectorize: VectorizeIndex | null;
      ai: WorkersAiRunner;
      reranker: Reranker;
      generationId: string;
      fingerprint?: RetrievalFingerprint;
    },
  ) {}

  async search(input: {
    query: string;
    principal: Principal;
    topK?: number;
    candidateLimit?: number;
    signal?: AbortSignal;
    /**
     * Restrict retrieval to one document. Applied after the ACL: the keyword
     * channel adds it to the same SQL as the ACL predicate, the vector channel
     * (no document metadata index) drops other documents after the post-load
     * authorization. The caller must already have resolved readability.
     */
    documentId?: string;
    /** Leave private documents out before fusion, even the asker's own: the text is for other people to read. */
    withoutPrivate?: boolean;
    /**
     * The keyword query and the embedding start early and run alongside other
     * work; each is reported when the search has nothing left to do but wait for it.
     */
    onStage?: OnSearchStage;
  }): Promise<SearchResponse> {
    input.signal?.throwIfAborted();
    const fingerprint: RetrievalFingerprint = this.input.fingerprint ?? REAL_STACK_FINGERPRINT;
    const topK = Math.max(1, Math.min(input.topK ?? 8, 50));
    const candidateLimit = Math.max(1, Math.min(input.candidateLimit ?? 24, 200));
    const fetchLimit = Math.max(candidateLimit, topK);
    const query = input.query.slice(0, 4096);
    const acl = aclFilterFor(input.principal);
    const generationId = this.input.generationId;
    // The two channels run concurrently: the keyword FTS query carries its
    // own ACL predicate in SQL and never depends on vector results. Vector
    // hits still go through the same post-load authorization (filterChunks)
    // and the fusion inputs stay identical, so ordering guarantees
    // ("authorization before fusion", D1 as authority) are unchanged.
    // The vector channel degrades to keyword-only on embedding or Vectorize
    // transport failures. The degradation is recorded on the trace, never
    // hidden: one Vectorize internal error must not blank out the keyword
    // channel that still finds exact-token matches under the same ACL
    // constraints. Fail-closed policy errors (missing namespace or ACL
    // filter, over-wide serialized filter) are raised before the try and
    // always propagate.
    let vectorChannelError = false;
    const vectorMatches: Array<{ vectorId: string; score: number }> = [];
    const aclSqlParts = aclSqlAndParams(acl);
    const scoped = input.documentId !== undefined;
    const withoutPrivate = input.withoutPrivate === true;
    const sql = [
      aclSqlParts.sql,
      ...(withoutPrivate ? ["c.access_scope <> 'private'"] : []),
      ...(scoped ? ["c.document_id = ?"] : []),
    ].join(" AND ");
    const params = scoped ? [...aclSqlParts.params, input.documentId as string] : aclSqlParts.params;
    // The keyword promise is always settled exactly once, even when the
    // vector path throws first: the catch swallows the expected error and
    // the await below re-raises the real keyword failure. Without this, an
    // in-flight FTS rejection on a vector-throwing path would be unhandled.
    const keywordRows = this.input.db
      .prepare(keywordSearchSql(sql))
      .bind(
        fts5MatchQuery(query),
        generationId,
        ...params,
        ftsCandidateFetchLimit(Math.min(fetchLimit, fingerprint.keywordCandidates)),
      )
      .all<{ chunk_id: string }>()
      .catch((error) => ({ keywordError: error }));
    // The vector channel's query embedding (the embedder check, then a model
    // call) runs alongside the ACL-key scan below: neither depends on the
    // other, and the keyword query above needs neither. A generation made by
    // another embedder never reaches the model. The promise is settled into
    // a value so a failure is never left unhandled while the scan is awaited;
    // it is re-raised or degraded below exactly as before.
    const embeddingSettled = this.input.vectorize
      ? Promise.resolve()
          .then(() => this.generationEmbedderMatches())
          .then(async (embedderMatches) => ({
            embedderMatches,
            queryEmbedding: embedderMatches
              ? await embedWithWorkersAi(this.input.ai, EMBEDDING_MODEL, { kind: "query", text: query }, toolDeadlineSignal(QUERY_EMBEDDING_MS, input.signal))
              : [],
          }))
          .catch((embeddingError: unknown) => ({ embeddingError }))
      : null;
    input.onStage?.("d1_load");
    const shapes = await memoizedAclShapes(this.input.db, generationId, this.aclShapes);
    const aclKeys = await enumerateAllowedAclGroups(
      acl,
      withoutPrivate ? shapes.filter((shape) => shape.accessScope !== "private") : shapes,
    );
    if (embeddingSettled && this.input.vectorize && aclKeys.length > 0) {
      const vectorQuery = await buildVectorizeQuery({ generationId, aclGroupKeys: aclKeys });
      try {
        input.onStage?.("embed");
        const embedding = await embeddingSettled;
        if ("embeddingError" in embedding) {
          throw embedding.embeddingError;
        }
        // Vectors of another embedder are meaningless against this query
        // vector: skip the channel (recorded as degraded below), never query
        // the index.
        if (!embedding.embedderMatches) {
          throw new Error("generation was embedded with another model");
        }
        const queryEmbedding = embedding.queryEmbedding;
        // An aborted search never reaches Vectorize and never degrades to
        // keyword-only: the cancellation propagates instead.
        input.signal?.throwIfAborted();
        if (queryEmbedding[0]) {
          input.onStage?.("vectorize");
          const vectorResult = await this.input.vectorize.query(queryEmbedding[0], {
            topK: fetchLimit,
            namespace: vectorQuery.namespace,
            filter: vectorQuery.filter,
            returnMetadata: "indexed",
          });
          // Vectorize has no cancellation support: a result landing after an
          // abort is discarded rather than fused into the candidate set.
          input.signal?.throwIfAborted();
          for (const match of vectorResult.matches ?? []) {
            vectorMatches.push({ vectorId: match.id, score: match.score });
          }
        }
      } catch (error) {
        if (input.signal?.aborted) {
          input.signal.throwIfAborted();
        }
        if (isAbortError(error)) {
          throw error;
        }
        vectorChannelError = true;
        vectorMatches.length = 0;
      }
    }
    input.onStage?.("d1_load");
    const vectorChunkIds = await loadVectorChunkIds(
      this.input.db,
      generationId,
      vectorMatches.map((match) => match.vectorId),
    );
    const vectorHits = vectorMatches.map((match) => {
      const chunkId = vectorChunkIds[match.vectorId];
      if (!chunkId) {
        throw new UnknownVectorError();
      }
      return { chunkId, score: match.score };
    });
    input.onStage?.("keyword");
    const rows = await keywordRows;
    if ("keywordError" in rows) {
      throw rows.keywordError;
    }
    input.signal?.throwIfAborted();
    const keywordHits = rows.results.map((row) => ({ chunkId: row.chunk_id, score: 0 }));
    const candidateIds = [...new Set([...vectorHits, ...keywordHits].map((hit) => hit.chunkId))].sort();
    input.onStage?.("d1_load");
    const loaded = await loadChunks(this.input.db, candidateIds);
    const { allowed: aclAllowed } = filterChunks(input.principal, loaded);
    const allowed = aclAllowed.filter(
      (chunk) =>
        (!scoped || chunk.documentId === input.documentId) && !(withoutPrivate && chunk.accessScope === "private"),
    );
    const allowedIds = new Set(allowed.map((chunk) => chunk.chunkId));
    const chunksById = Object.fromEntries(allowed.map((chunk) => [chunk.chunkId, chunk]));
    const allowedVectorHits = vectorHits.filter((hit) => allowedIds.has(hit.chunkId));
    const allowedKeywordHits = rescoreLocally(
      query,
      keywordHits.filter((hit) => allowedIds.has(hit.chunkId)),
      allowed,
    );
    const literal = queryLooksLiteral(query);
    const merged = fuseCandidates({
      vectorHits: allowedVectorHits,
      keywordHits: allowedKeywordHits,
      chunksById,
      candidateLimit: fetchLimit,
      vectorWeight: literal
        ? (fingerprint.literalVectorWeight ?? fingerprint.vectorWeight)
        : fingerprint.vectorWeight,
      keywordWeight: literal
        ? (fingerprint.literalKeywordWeight ?? fingerprint.keywordWeight)
        : fingerprint.keywordWeight,
      keywordRescue: fingerprint.keywordRescue ?? 0,
    });
    input.onStage?.("rerank");
    const { kept: reranked, bestBelowFloor } = await rerankMerged(
      query,
      merged,
      this.input.reranker,
      fingerprint,
      input.signal,
    );
    const final = reranked.slice(0, topK);
    input.onStage?.("d1_load");
    const continued = await loadTableContinuations({
      db: this.input.db,
      generationId,
      principal: input.principal,
      final,
      limit: fingerprint.tableContinuation ?? 0,
    });
    input.signal?.throwIfAborted();
    const byDocument = groupByDocument([...allowed, ...continued.map((item) => item.chunk)]);
    const hits: SearchHit[] = [
      ...final.map((item) => ({ chunk: item.chunk, score: item.rerankScore ?? item.mergedScore })),
      ...continued,
    ].map(({ chunk, score }) => {
      const publish = principalHasFullDocumentAccess(input.principal, byDocument.get(chunk.documentId) ?? []);
      return {
        chunkId: chunk.chunkId,
        content: expandParent(chunk.content),
        score,
        effectiveDate: calendarDay(chunk.metadata?.effective_date),
        title: typeof chunk.metadata?.title === "string" ? chunk.metadata.title : null,
        citation: {
          chunkId: chunk.chunkId,
          documentId: chunk.documentId,
          sourceName: chunk.sourceName,
          sourcePath: chunk.sourcePath,
          sectionHeading: chunk.sectionHeading,
          charStart: publish ? chunk.charStart : null,
          charEnd: publish ? chunk.charEnd : null,
        },
      };
    });
    input.onStage?.(null);
    return {
      hits,
      trace: {
        query,
        finalChunkIds: hits.map((hit) => hit.chunkId),
        vectorScores: Object.fromEntries(
          final.flatMap((item) => (item.vectorScore === null ? [] : [[item.chunk.chunkId, item.vectorScore]])),
        ),
        keywordScores: Object.fromEntries(
          final.flatMap((item) => (item.keywordScore === null ? [] : [[item.chunk.chunkId, item.keywordScore]])),
        ),
        fusedScores: Object.fromEntries(final.map((item) => [item.chunk.chunkId, item.mergedScore])),
        rerankScores: Object.fromEntries(
          final.flatMap((item) => (item.rerankScore === null ? [] : [[item.chunk.chunkId, item.rerankScore]])),
        ),
        fingerprint: fingerprintId(fingerprint),
        candidateCount: merged.length,
        ...(bestBelowFloor ? { bestBelowFloor } : {}),
        ...(vectorChannelError ? { vectorChannelError: true } : {}),
      },
    };
  }
}

async function loadAclShapes(db: CorpusSql, generationId: string) {
  const rows = await db
    .prepare(
      `SELECT DISTINCT access_scope, allowed_roles, allowed_departments, metadata
       FROM chunks WHERE generation_id = ?`,
    )
    .bind(generationId)
    .all<{
      access_scope: string;
      allowed_roles: string;
      allowed_departments: string;
      metadata: string;
    }>();
  return rows.results.map((row) => ({
    accessScope: row.access_scope as "public" | "department" | "role" | "private",
    allowedRoles: parseJsonStringArray(row.allowed_roles),
    allowedDepartments: parseJsonStringArray(row.allowed_departments),
    ownerUserId: ownerFromMetadata(row.metadata),
  }));
}

const SELECT_CHUNKS_SQL = `SELECT c.chunk_id, c.document_id, c.heading, c.content, c.chunk_index, c.start_offset, c.end_offset,
              c.access_scope, c.allowed_roles, c.allowed_departments, c.metadata, d.path
       FROM chunks c
       LEFT JOIN documents d ON d.id = c.document_id`;

/** 3 bound parameters per cut table plus the generation id: 30 tables stay under D1's 100-parameter limit. */
const TABLE_CONTINUATION_BATCH = 30;

/**
 * The chunks the hits' tables run on into, best hit first, at most `limit`. Chunking can cut a long table, and a hit
 * that stops inside one would answer "which days" with half the rows and no sign that more exist. Each chunk passes
 * the same ACL filter as a candidate, sits right after the one before it in the same section, and opens on rows of
 * that table; the first that doesn't ends the run. It wasn't ranked, so it carries the score of the hit it continues.
 */
async function loadTableContinuations(input: {
  db: CorpusSql;
  generationId: string;
  principal: Principal;
  final: ScoredChunk[];
  limit: number;
}): Promise<Array<{ chunk: ChunkRecord; score: number }>> {
  const cut = input.limit > 0 ? input.final.filter((item) => endsInTable(item.chunk.content)) : [];
  if (cut.length === 0) {
    return [];
  }
  const batches: ScoredChunk[][] = [];
  for (let start = 0; start < cut.length; start += TABLE_CONTINUATION_BATCH) {
    batches.push(cut.slice(start, start + TABLE_CONTINUATION_BATCH));
  }
  const rowBatches = await Promise.all(
    batches.map((batch) => {
      const ranges = batch.map(() => "(c.document_id = ? AND c.chunk_index BETWEEN ? AND ?)").join(" OR ");
      // The unary + keeps SQLite on the document index: by generation it would read every chunk of the corpus.
      return input.db
        .prepare(`${SELECT_CHUNKS_SQL} WHERE +c.generation_id = ? AND (${ranges})`)
        .bind(
          input.generationId,
          ...batch.flatMap(({ chunk }) => [
            chunk.documentId,
            chunk.chunkIndex + 1,
            chunk.chunkIndex + input.limit,
          ]),
        )
        .all<ChunkRow>();
    }),
  );
  const rows = rowBatches.flatMap((batch) => batch.results);
  const { allowed } = filterChunks(input.principal, rows.map(rowToChunk));
  const seen = new Set(input.final.map((item) => item.chunk.chunkId));
  const continued: Array<{ chunk: ChunkRecord; score: number }> = [];
  for (const item of cut) {
    for (let last = item.chunk; endsInTable(last.content); ) {
      const next = allowed.find(
        (chunk) =>
          chunk.documentId === last.documentId &&
          chunk.chunkIndex === last.chunkIndex + 1 &&
          chunk.sectionHeading === last.sectionHeading &&
          continuesTable(chunk.content),
      );
      // A chunk already among the hits carries on its own run.
      if (!next || seen.has(next.chunkId)) break;
      if (continued.length >= input.limit) return continued;
      seen.add(next.chunkId);
      continued.push({ chunk: next, score: item.rerankScore ?? item.mergedScore });
      last = next;
    }
  }
  return continued;
}

export async function loadChunks(db: CorpusSql, chunkIds: string[]): Promise<ChunkRecord[]> {
  if (chunkIds.length === 0) {
    return [];
  }
  const placeholders = chunkIds.map(() => "?").join(",");
  const rows = await db
    .prepare(`${SELECT_CHUNKS_SQL} WHERE c.chunk_id IN (${placeholders})`)
    .bind(...chunkIds)
    .all<ChunkRow>();
  return rows.results.map(rowToChunk);
}

async function loadVectorChunkIds(
  db: CorpusSql,
  generationId: string,
  vectorIds: string[],
): Promise<Record<string, string>> {
  if (vectorIds.length === 0) {
    return {};
  }
  const placeholders = vectorIds.map(() => "?").join(",");
  const rows = await db
    .prepare(
      `SELECT vector_id, chunk_id FROM chunks
       WHERE generation_id = ? AND vector_id IN (${placeholders})`,
    )
    .bind(generationId, ...vectorIds)
    .all<{ vector_id: string; chunk_id: string }>();
  return Object.fromEntries(rows.results.map((row) => [row.vector_id, row.chunk_id]));
}

function rowToChunk(row: ChunkRow): ChunkRecord {
  const metadata = parseJsonObject(row.metadata);
  const path = row.path ?? row.document_id;
  return {
    chunkId: row.chunk_id,
    documentId: row.document_id,
    title: path,
    sourceName: path,
    sourcePath: path,
    sectionHeading: row.heading,
    content: row.content,
    chunkIndex: row.chunk_index,
    charStart: row.start_offset,
    charEnd: row.end_offset,
    accessScope: row.access_scope as ChunkRecord["accessScope"],
    allowedRoles: parseJsonStringArray(row.allowed_roles),
    allowedDepartments: parseJsonStringArray(row.allowed_departments),
    ownerUserId: ownerFromMetadata(row.metadata),
    metadata,
    embedding: null,
  };
}

async function rerankMerged(
  query: string,
  merged: ScoredChunk[],
  reranker: Reranker,
  fingerprint: RetrievalFingerprint,
  signal?: AbortSignal,
): Promise<{ kept: ScoredChunk[]; bestBelowFloor: BestBelowFloor | null }> {
  const ordered = simpleRerank(merged, merged.length, fingerprint.channelOverlapBonus);
  const head = selectRerankHead({
    ordered,
    rerankCandidates: fingerprint.rerankCandidates,
    rescueCount: fingerprint.keywordRescue ?? 0,
  });
  const passages = head.map((item) => rerankWithHeading(item.chunk.sectionHeading, item.chunk.content));
  const scores = await reranker.rerank(query, passages, signal);
  // A late rerank result after cancellation is discarded: its scores never
  // reach the fused list.
  signal?.throwIfAborted();
  if (scores.length !== head.length) {
    throw new Error(`reranker returned ${scores.length} scores for ${head.length} passages`);
  }
  const scored = head.map((item, index) => ({ ...item, rerankScore: scores[index] }));
  scored.sort((left, right) => (right.rerankScore ?? 0) - (left.rerankScore ?? 0));
  const kept = applyRelevanceFloor(scored, fingerprint.relevanceFloor);
  // `scored` is sorted by rerank score, so the first dropped item is the
  // best candidate the relevance floor removed. Items are already ACL-allowed.
  const keptIds = new Set(kept.map((item) => item.chunk.chunkId));
  const dropped = scored.find((item) => !keptIds.has(item.chunk.chunkId));
  return {
    kept,
    bestBelowFloor: dropped
      ? {
          chunkId: dropped.chunk.chunkId,
          documentId: dropped.chunk.documentId,
          score: dropped.rerankScore ?? 0,
        }
      : null,
  };
}

function isAbortError(error: unknown): boolean {
  // Name-based, not instanceof: jsdom's DOMException does not inherit from
  // Error, and abort reasons may cross realms. Only AbortError counts as
  // caller cancellation: a transport-side TimeoutError from the model
  // service is an ordinary degradation and keeps the keyword-only path.
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    error.name === "AbortError"
  );
}

function groupByDocument(chunks: ChunkRecord[]): Map<string, ChunkRecord[]> {
  const grouped = new Map<string, ChunkRecord[]>();
  for (const chunk of chunks) {
    const list = grouped.get(chunk.documentId) ?? [];
    list.push(chunk);
    grouped.set(chunk.documentId, list);
  }
  return grouped;
}

function parseJsonStringArray(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function parseJsonObject(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function ownerFromMetadata(raw: string): string {
  const metadata = parseJsonObject(raw);
  return typeof metadata.owner_user_id === "string" ? metadata.owner_user_id : "";
}
