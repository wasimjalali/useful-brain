import { describe, expect, it } from "vitest";

import { MODELS } from "../models/models";
import { embeddingPayload, makesCurrentVectors } from "./instructions";

describe("embedding payloads", () => {
  it("tells the model which are passages and which is the question, as the eval did", () => {
    expect(embeddingPayload({ kind: "documents", texts: ["refund policy", "leave policy"] })).toEqual({
      input: ["refund policy", "leave policy"],
      input_type: "search_document",
      encoding_format: "float",
    });
    expect(embeddingPayload({ kind: "query", text: "refund policy" })).toEqual({ input: ["refund policy"], input_type: "search_query", encoding_format: "float" });
  });
});

describe("the guard of every document index", () => {
  it("lets in today's model and the ones measured to make the same vectors, and no other", () => {
    expect(makesCurrentVectors(MODELS.embedding.id)).toBe(true);
    for (const same of MODELS.embedding.sameVectorsAs) expect(makesCurrentVectors(same)).toBe(true);
    for (const other of ["@cf/baai/bge-m3", "baai/bge-m3", "@cf/qwen/qwen3-embedding-0.6b", "", null, undefined]) expect(makesCurrentVectors(other)).toBe(false);
  });
});
