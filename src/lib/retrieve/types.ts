import type { AccessScope } from "../acl/acl-group";

export const MAX_TOP_K = 50;
export const MAX_CANDIDATE_LIMIT = 200;
export const MAX_QUERY_LENGTH = 4096;

export type RetrievalHit = {
  chunkId: string;
  score: number;
};

export type ChunkRecord = {
  chunkId: string;
  documentId: string;
  title: string;
  sourceName: string;
  sourcePath: string;
  sectionHeading: string;
  content: string;
  chunkIndex: number;
  charStart: number;
  charEnd: number;
  accessScope: AccessScope;
  allowedRoles: string[];
  allowedDepartments: string[];
  ownerUserId: string;
  embedding: number[] | null;
  metadata?: Record<string, unknown>;
  version?: string;
  effectiveDate?: string;
};

export type SearchCitation = {
  chunkId: string;
  documentId: string;
  sourceName: string;
  sourcePath: string;
  sectionHeading: string;
  charStart: number | null;
  charEnd: number | null;
};

export type SearchHit = {
  chunkId: string;
  content: string;
  score: number;
  /** The document's effective date from its chunk metadata, only as a real YYYY-MM-DD day. Absent or null is unknown. */
  effectiveDate?: string | null;
  /** The document's title from its chunk metadata. The host compares titles; it isn't part of what the model reads. */
  title?: string | null;
  citation: SearchCitation;
};

/** Best candidate the relevance floor dropped. ACL-allowed for the asker; admin data only. */
export type BestBelowFloor = { chunkId: string; documentId: string; score: number };

export type RetrievalTrace = {
  query: string;
  finalChunkIds: string[];
  vectorScores: Record<string, number>;
  keywordScores: Record<string, number>;
  fusedScores: Record<string, number>;
  rerankScores: Record<string, number>;
  fingerprint: string;
  /** Candidates after authorization and fusion, before the rerank head and the floor. */
  candidateCount?: number;
  bestBelowFloor?: BestBelowFloor;
  /** Set when the vector channel failed and this response is keyword-only. */
  vectorChannelError?: boolean;
};

export type SearchResponse = {
  hits: SearchHit[];
  trace: RetrievalTrace;
};

export type ScoredChunk = {
  chunk: ChunkRecord;
  vectorScore: number | null;
  keywordScore: number | null;
  mergedScore: number;
  rerankScore: number | null;
};

/** What a search is waiting on. A failed search is logged with it, so it never carries text from the search. */
export type SearchStage = "embed" | "vectorize" | "keyword" | "d1_load" | "rerank";

/** Told each time a search starts waiting on something else, and null once it has its result. */
export type OnSearchStage = (stage: SearchStage | null) => void;
