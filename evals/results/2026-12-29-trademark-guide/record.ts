/**
 * What one recorded search holds. The recorder ran on Workers AI and went with it: commit f4d05969 has the last copy that works.
 */
import { rerankWithHeading } from "../../../src/lib/retrieve/rerank";
import type { ChunkRecord } from "../../../src/lib/retrieve/types";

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

export const plain = (chunk: ChunkRecord) => rerankWithHeading(chunk.sectionHeading, chunk.content);
