import { EMBEDDING_DIMENSIONS, embeddingPayload, type EmbeddingRequest } from "./instructions";

class EmbeddingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmbeddingError";
  }
}

export type WorkersAiRunOptions = {
  signal?: AbortSignal;
  /** Stream a chat call and hand over its text as it arrives (`withStreamedChat`). The call still resolves whole. */
  onText?: (delta: string) => void;
};

export type WorkersAiRunner = {
  run(
    model: string,
    input: Record<string, unknown>,
    options?: WorkersAiRunOptions,
  ): Promise<unknown>;
};

export function parseEmbeddingVectors(payload: unknown, expectedCount: number): number[][] {
  const vectors = readVectors(payload);
  if (vectors.length !== expectedCount) {
    throw new EmbeddingError(
      `embedding response returned ${vectors.length} vectors for ${expectedCount} inputs`,
    );
  }
  return vectors.map(fitted);
}

/** A vector at the index's size. The model is made to be cut: the first numbers hold the most, scaled to length 1 again. */
function fitted(vector: number[]): number[] {
  if (vector.length === EMBEDDING_DIMENSIONS) {
    return vector;
  }
  if (vector.length < EMBEDDING_DIMENSIONS) {
    throw new EmbeddingError(`embedding vector length ${vector.length} is below ${EMBEDDING_DIMENSIONS}`);
  }
  const cut = vector.slice(0, EMBEDDING_DIMENSIONS);
  const length = Math.hypot(...cut);
  if (length === 0) {
    throw new EmbeddingError("embedding vector is all zeros");
  }
  return cut.map((value) => value / length);
}

export async function embedWithWorkersAi(
  ai: WorkersAiRunner,
  model: string,
  request: EmbeddingRequest,
  signal?: AbortSignal,
): Promise<number[][]> {
  signal?.throwIfAborted();
  const expected = request.kind === "documents" ? request.texts.length : 1;
  const payload = await ai.run(model, embeddingPayload(request), { signal });
  signal?.throwIfAborted();
  return parseEmbeddingVectors(payload, expected);
}

function readVectors(payload: unknown): number[][] {
  if (!payload || typeof payload !== "object") {
    throw new EmbeddingError("embedding response missing body");
  }
  const { data } = payload as { data?: unknown };
  if (!Array.isArray(data)) {
    throw new EmbeddingError("embedding response missing data[]");
  }
  const vectors: number[][] = [];
  data.forEach((entry: { index?: unknown; embedding?: unknown } | null, position) => {
    if (!Array.isArray(entry?.embedding)) {
      throw new EmbeddingError(`embedding entry ${position} is not a vector`);
    }
    // Each vector names the text it belongs to. Without that, or named twice, a passage would get another one's vector.
    const index = entry.index;
    if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= data.length || vectors[index]) {
      throw new EmbeddingError(`embedding entry ${position} has the index ${String(index)}`);
    }
    vectors[index] = asNumberVector(entry.embedding, position);
  });
  return vectors;
}

function asNumberVector(values: unknown[], index: number): number[] {
  const vector = values.map((value) => Number(value));
  if (vector.some((value) => !Number.isFinite(value))) {
    throw new EmbeddingError(`embedding entry ${index} contains a non-finite value`);
  }
  return vector;
}
