export type EmbeddingStorageStatus = {
  storedDocuments: number;
  storedChunks: number;
  embeddedChunks: number;
  lastRunStatus: "not_started" | "running" | "succeeded" | "failed";
  lastRunMessage: string | null;
  lastEmbeddedAt: number | null;
  activeVersionId?: string | null;
  readyVersionId?: string | null;
  corpusStatus?:
    | "legacy"
    | "not_started"
    | "processing"
    | "ready"
    | "active"
    | "failed";
};

export const emptyEmbeddingStorageStatus: EmbeddingStorageStatus = {
  storedDocuments: 0,
  storedChunks: 0,
  embeddedChunks: 0,
  lastRunStatus: "not_started",
  lastRunMessage: null,
  lastEmbeddedAt: null,
  activeVersionId: null,
  readyVersionId: null,
  corpusStatus: "not_started",
};
