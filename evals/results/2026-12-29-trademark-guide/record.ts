/**
 * Runs one query through the real `CloudflareKnowledgePipeline` on the bindings Brain uses, and records what each stage
 * saw by watching those bindings, so the shipped search code needs no logging. It then scores more passages with the
 * same reranker, so replay.ts can try other settings on the recording without paying again.
 */
import { aclFilterFor, aclSqlAndParams, filterChunks, fts5MatchQuery, keywordSearchSql, type Principal } from "../../../src/lib/acl/access";
import { EMBEDDING_MODEL } from "../../../src/lib/embeddings/instructions";
import { parseEmbeddingVectors, type WorkersAiRunner } from "../../../src/lib/embeddings/workers-ai-embed";
import { countTokens } from "../../../src/lib/ingest/tokenizer";
import { CloudflareKnowledgePipeline, loadChunks, type CorpusSql, type VectorizeIndex } from "../../../src/lib/retrieve/cloudflare-pipeline";
import { REAL_STACK_FINGERPRINT } from "../../../src/lib/retrieve/fingerprint";
import { rerankWithHeading } from "../../../src/lib/retrieve/rerank";
import type { ChunkRecord } from "../../../src/lib/retrieve/types";
import { WorkersAiReranker } from "../../../src/lib/retrieve/workers-ai-reranker";
import { activeGenerationId } from "../../../src/lib/store/corpus-d1";

export type Env = { CORPUS_DB: CorpusSql; VECTORIZE: VectorizeIndex; AI: WorkersAiRunner };
export type SearchJob = { query: string; principal: Principal; expectedDocumentIds: string[] };

/** How a passage was written for the reranker: as shipped, with the document's title on top, or its best paragraph. */
export type Scoring = "plain" | "titled" | "paragraph";

export type SearchRecord = {
  query: string;
  userId: string;
  generationId: string;
  fingerprint: string;
  finalChunkIds: string[];
  /** The chunks the pipeline sent to the reranker, in its order. */
  headChunkIds: string[];
  /** Vectorize's answer to the pipeline, then to the same query asking for 50. */
  vector: Array<[string, number]>;
  vector50: Array<[string, number]>;
  scores: Record<Scoring, Record<string, number>>;
  rerankTokens: number;
};

/** What Brain's search tool passes (src/lib/agent/search-knowledge.ts). */
export const CANDIDATE_LIMIT = 24;
/** The most passages the pipeline ever sends in one call. */
const RERANK_BATCH = 20;

export const titled = (chunk: ChunkRecord) =>
  `${String(chunk.metadata?.title ?? "")}\n\n${rerankWithHeading(chunk.sectionHeading, chunk.content)}`;
export const plain = (chunk: ChunkRecord) => rerankWithHeading(chunk.sectionHeading, chunk.content);
const paragraphs = (chunk: ChunkRecord) =>
  chunk.content.split(/\n{2,}/).filter((text) => text.trim()).map((text) => rerankWithHeading(chunk.sectionHeading, text));

export async function recordSearch(env: Env, job: SearchJob): Promise<SearchRecord> {
  const { query, principal } = job;
  const db = env.CORPUS_DB;
  const generationId = await activeGenerationId(db as Parameters<typeof activeGenerationId>[0]);
  if (!generationId) throw new Error("this Brain state has no active generation");

  let embedding: number[] | undefined;
  let asked: Parameters<VectorizeIndex["query"]>[1] | undefined;
  let vector: Array<[string, number]> = [];
  let head: { passages: string[]; scores: number[] } | undefined;
  const reranker = new WorkersAiReranker(env.AI);
  const pipeline = new CloudflareKnowledgePipeline({
    db,
    ai: {
      run: async (model, input, options) => {
        const output = await env.AI.run(model, input, options);
        if (model === EMBEDDING_MODEL) embedding = parseEmbeddingVectors(output, 1)[0];
        return output;
      },
    },
    vectorize: {
      query: async (values, options) => {
        const result = await env.VECTORIZE.query(values, options);
        asked = options;
        vector = result.matches.map((match) => [match.id, match.score]);
        return result;
      },
    },
    reranker: {
      rerank: async (text, passages, signal) => {
        const scores = await reranker.rerank(text, passages, signal);
        head = { passages, scores };
        return scores;
      },
    },
    generationId,
    fingerprint: REAL_STACK_FINGERPRINT,
  });
  const response = await pipeline.search({
    query,
    principal,
    topK: REAL_STACK_FINGERPRINT.topK,
    candidateLimit: CANDIDATE_LIMIT,
  });
  if (response.trace.vectorChannelError || !embedding || !asked) throw new Error("degraded: the vector search failed");
  if (!head) throw new Error("the pipeline never called the reranker");

  const acl = aclSqlAndParams(aclFilterFor(principal));
  const marks = (values: unknown[]) => values.map(() => "?").join(",");
  const ids = async (sql: string, params: unknown[]) =>
    (await db.prepare(sql).bind(...params).all<{ chunk_id: string }>()).results.map((row) => row.chunk_id);
  const [wide, vectorIds, keywordIds, expectedIds] = await Promise.all([
    env.VECTORIZE.query(embedding, { ...asked, topK: 50 }),
    vector.length
      ? ids(`SELECT chunk_id FROM chunks WHERE generation_id = ? AND vector_id IN (${marks(vector)})`, [generationId, ...vector.map(([id]) => id)])
      : [],
    ids(keywordSearchSql(acl.sql), [fts5MatchQuery(query), generationId, ...acl.params, CANDIDATE_LIMIT]),
    job.expectedDocumentIds.length
      ? ids(`SELECT chunk_id FROM chunks WHERE generation_id = ? AND document_id IN (${marks(job.expectedDocumentIds)})`, [generationId, ...job.expectedDocumentIds])
      : [],
  ]);
  const candidateIds = [...new Set([...vectorIds, ...keywordIds])];
  const extraIds = expectedIds.filter((id) => !candidateIds.includes(id));
  const loaded = [await loadChunks(db, candidateIds)];
  for (let start = 0; start < extraIds.length; start += 90) loaded.push(await loadChunks(db, extraIds.slice(start, start + 90)));
  const { allowed } = filterChunks(principal, loaded.flat());

  const scores: SearchRecord["scores"] = { plain: {}, titled: {}, paragraph: {} };
  const headChunkIds = head.passages.map((passage, index) => {
    const chunk = allowed.find((item) => plain(item) === passage && !(item.chunkId in scores.plain));
    if (!chunk) throw new Error("the reranker was sent a passage that isn't among the candidates");
    scores.plain[chunk.chunkId] = head!.scores[index];
    return chunk.chunkId;
  });
  let rerankTokens = head.passages.reduce((sum, passage) => sum + countTokens(passage) + countTokens(query), 0);
  const score = async (scoring: Scoring, items: Array<{ chunkId: string; passage: string }>) => {
    const batches = [];
    for (let start = 0; start < items.length; start += RERANK_BATCH) batches.push(items.slice(start, start + RERANK_BATCH));
    await Promise.all(
      batches.map(async (batch) => {
        const values = await reranker.rerank(query, batch.map((item) => item.passage));
        batch.forEach(({ chunkId, passage }, index) => {
          scores[scoring][chunkId] = Math.max(scores[scoring][chunkId] ?? 0, values[index]);
          rerankTokens += countTokens(passage) + countTokens(query);
        });
      }),
    );
  };
  // The two other scorings cover what the pipeline sent, plus candidates of the expected documents it left out.
  const others = allowed.filter(
    (chunk) =>
      headChunkIds.includes(chunk.chunkId) ||
      (candidateIds.includes(chunk.chunkId) && job.expectedDocumentIds.includes(chunk.documentId)),
  );
  await Promise.all([
    score("plain", allowed.filter((chunk) => !(chunk.chunkId in scores.plain)).map((chunk) => ({ chunkId: chunk.chunkId, passage: plain(chunk) }))),
    score("titled", others.map((chunk) => ({ chunkId: chunk.chunkId, passage: titled(chunk) }))),
    score("paragraph", others.flatMap((chunk) => paragraphs(chunk).map((passage) => ({ chunkId: chunk.chunkId, passage })))),
  ]);
  return {
    query,
    userId: principal.userId,
    generationId,
    fingerprint: response.trace.fingerprint,
    finalChunkIds: response.trace.finalChunkIds,
    headChunkIds,
    vector,
    vector50: wide.matches.map((match) => [match.id, match.score]),
    scores,
    rerankTokens,
  };
}
