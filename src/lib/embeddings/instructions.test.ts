import { describe, expect, it } from "vitest";

import { MODELS } from "../models/models";
import { embeddingPayload, makesCurrentVectors } from "./instructions";

describe("embedding payloads", () => {
  it("sends documents and questions the same way, with no instruction", () => {
    expect(embeddingPayload({ kind: "documents", texts: ["refund policy", "leave policy"] })).toEqual({ input: ["refund policy", "leave policy"] });
    expect(embeddingPayload({ kind: "query", text: "refund policy" })).toEqual({ input: ["refund policy"] });
  });
});

describe("the guard of every document index", () => {
  it("lets in today's model and the ones measured to make the same vectors, and no other", () => {
    expect(makesCurrentVectors(MODELS.embedding.id)).toBe(true);
    for (const same of MODELS.embedding.sameVectorsAs) expect(makesCurrentVectors(same)).toBe(true);
    for (const other of ["@cf/qwen/qwen3-embedding-0.6b", "", null, undefined]) expect(makesCurrentVectors(other)).toBe(false);
  });
});
