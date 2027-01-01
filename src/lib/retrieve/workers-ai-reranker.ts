import { RERANKER_MODEL, type Reranker } from "./rerank";
import type { WorkersAiRunner } from "../embeddings/workers-ai-embed";

export class RerankError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RerankError";
  }
}

export class WorkersAiReranker implements Reranker {
  constructor(private readonly ai: WorkersAiRunner) {}

  async rerank(query: string, passages: string[], signal?: AbortSignal): Promise<number[]> {
    if (passages.length === 0) {
      return [];
    }
    signal?.throwIfAborted();
    const payload = await this.ai.run(RERANKER_MODEL, { query, documents: passages }, { signal });
    signal?.throwIfAborted();
    return parseRerankResponse(payload, passages.length);
  }
}

/** One score for each passage, in the order they were sent. A reply that leaves one out or scores it twice is an error. */
export function parseRerankResponse(payload: unknown, passageCount: number): number[] {
  const results = (payload as { results?: unknown } | null)?.results;
  if (!Array.isArray(results)) {
    throw new RerankError("rerank response missing results[]");
  }
  if (results.length !== passageCount) {
    throw new RerankError(`rerank returned ${results.length} entries for ${passageCount} passages`);
  }
  // As many entries as passages, each in range and none twice: every passage has its score.
  const scores: number[] = [];
  for (const entry of results as Array<{ index?: unknown; relevance_score?: unknown } | null>) {
    const index = entry?.index;
    const score = entry?.relevance_score;
    if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= passageCount) {
      throw new RerankError(`rerank returned the index ${String(index)} for a request of ${passageCount} passages`);
    }
    if (typeof score !== "number" || !Number.isFinite(score)) {
      throw new RerankError(`rerank returned a score that isn't a number for index ${index}`);
    }
    if (scores[index] !== undefined) {
      throw new RerankError(`rerank scored index ${index} twice`);
    }
    scores[index] = score;
  }
  return scores;
}
