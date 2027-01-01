import { describe, expect, it, vi } from "vitest";

import { EMBEDDING_DIMENSIONS } from "./instructions";
import { embedWithWorkersAi, parseEmbeddingVectors } from "./workers-ai-embed";

function vector(fill: number): number[] {
  return Array.from({ length: EMBEDDING_DIMENSIONS }, () => fill);
}

describe("Workers AI embedding parser", () => {
  it("puts each vector beside the text it was made for, whatever order they come in", () => {
    const parsed = parseEmbeddingVectors({ data: [{ index: 1, embedding: vector(0.2) }, { index: 0, embedding: vector(0.1) }] }, 2);
    expect(parsed.map((one) => [one.length, one[0]])).toEqual([[EMBEDDING_DIMENSIONS, 0.1], [EMBEDDING_DIMENSIONS, 0.2]]);
  });

  it.each([
    ["no index", [{ embedding: vector(0.1) }]],
    ["an index twice", [{ index: 0, embedding: vector(0.1) }, { index: 0, embedding: vector(0.2) }]],
    ["an index past the last text", [{ index: 1, embedding: vector(0.1) }]],
  ])("refuses a vector with %s, which could land beside another text", (_name, data) => {
    expect(() => parseEmbeddingVectors({ data }, data.length)).toThrow(/has the index/);
  });

  it("refuses a reply with no vectors in it", () => {
    expect(() => parseEmbeddingVectors({ data: [{ index: 0, score: 0.9 }] }, 1)).toThrow("embedding entry 0 is not a vector");
    expect(() => parseEmbeddingVectors({ results: [] }, 1)).toThrow("missing data[]");
  });

  it("fails closed on the wrong count or width", () => {
    expect(() => parseEmbeddingVectors({ data: [{ index: 0, embedding: vector(1) }] }, 2)).toThrow(
      /returned 1 vectors for 2/,
    );
    expect(() => parseEmbeddingVectors({ data: [{ index: 0, embedding: [1, 2, 3] }] }, 1)).toThrow(
      /is below 1024/,
    );
    expect(() => parseEmbeddingVectors({ data: [{ index: 0, embedding: Array(2_048).fill(0) }] }, 1)).toThrow("all zeros");
  });

  it("cuts a longer vector to the index's size and scales it back to length 1, as the eval did", () => {
    const long = Array.from({ length: 2_048 }, (_, index) => (index < EMBEDDING_DIMENSIONS ? index % 5 : 9));
    const [cut] = parseEmbeddingVectors({ data: [{ index: 0, embedding: long }] }, 1);
    expect(cut).toHaveLength(EMBEDDING_DIMENSIONS);
    expect(Math.hypot(...cut!)).toBeCloseTo(1, 9);
    expect(cut![4]! / cut![1]!).toBeCloseTo(4, 9);
  });
});

describe("embedWithWorkersAi cancellation", () => {
  it("forwards the abort signal into the ai.run options", async () => {
    const controller = new AbortController();
    const seen: Array<{ signal?: AbortSignal } | undefined> = [];
    const run = vi.fn().mockImplementation(async (_model, _input, options) => {
      seen.push(options);
      return { data: [{ index: 0, embedding: vector(0.5) }] };
    });

    await expect(
      embedWithWorkersAi({ run }, "embed-model", { kind: "query", text: "refund" }, controller.signal),
    ).resolves.toHaveLength(1);
    expect(seen[0]?.signal).toBe(controller.signal);
  });

  it("rejects without calling the model when the signal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const run = vi.fn();

    await expect(
      embedWithWorkersAi({ run }, "embed-model", { kind: "query", text: "refund" }, controller.signal),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(run).not.toHaveBeenCalled();
  });

  it("rejects and discards the result when the signal aborts during the call", async () => {
    const controller = new AbortController();
    const run = vi.fn().mockImplementation(async () => {
      controller.abort();
      return { data: [{ index: 0, embedding: vector(0.5) }] };
    });

    await expect(
      embedWithWorkersAi({ run }, "embed-model", { kind: "query", text: "refund" }, controller.signal),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});
