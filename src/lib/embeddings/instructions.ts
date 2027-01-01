import { MODELS } from "../models/models";

export const EMBEDDING_MODEL = MODELS.embedding.id;
export const EMBEDDING_DIMENSIONS = MODELS.embedding.dimensions;
export const EMBEDDING_METRIC = MODELS.embedding.metric;

export type EmbeddingRequest =
  | { kind: "documents"; texts: string[] }
  | { kind: "query"; text: string };

/** Documents and questions are embedded the same way: the model takes no instruction. */
export function embeddingPayload(request: EmbeddingRequest): { input: string[] } {
  return { input: request.kind === "documents" ? request.texts : [request.text] };
}

/** Whether vectors made by the model a document index names may be searched and reused with today's. Every guard asks this. */
export function makesCurrentVectors(model: string | null | undefined): boolean {
  return model === EMBEDDING_MODEL || (typeof model === "string" && MODELS.embedding.sameVectorsAs.includes(model));
}
