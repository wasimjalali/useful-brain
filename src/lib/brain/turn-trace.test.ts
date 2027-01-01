import { describe, expect, it } from "vitest";

import { buildTurnSteps, type SearchRecord } from "./turn-trace";

function search(startedAt: number, endedAt: number): SearchRecord {
  return {
    query: "parental leave",
    startedAt,
    endedAt,
    hits: 0,
    trace: { finalChunkIds: [], rerankScores: {} } as unknown as SearchRecord["trace"],
  };
}

function stepsOf(searches: SearchRecord[], providers: string[] = []) {
  return buildTurnSteps({
    generationId: "g",
    sharedDocuments: 1,
    searches,
    relevanceFloor: 0,
    model: "model",
    providers,
    citationCount: 0,
    toolProposals: [],
    question: "parental leave",
    approvalState: null,
    answerType: "grounded",
    generateMs: 0,
  });
}

const retrieveMs = (searches: SearchRecord[]) => stepsOf(searches).find((step) => step.step === "retrieve")?.durationMs;

describe("the retrieve step's duration", () => {
  it("counts time spent searching once, and not the time between rounds", () => {
    // Out of start order, one inside another, and a later round after the model thought.
    expect(retrieveMs([search(50, 500), search(0, 400), search(100, 200), search(2000, 2300)])).toBe(800);
  });
});

describe("the rerank step", () => {
  it("keeps the best scores and no passage id, however short", () => {
    const found = {
      ...search(0, 1),
      trace: { finalChunkIds: ["a__b__000", "c__d__001"], rerankScores: { a__b__000: 0.91234, c__d__001: 0.4 } } as unknown as SearchRecord["trace"],
    };
    expect(stepsOf([found]).find(({ step }) => step === "rerank")?.detail).toEqual({ floor: 0, score1: 0.912, score2: 0.4 });
  });
});

describe("the generate step", () => {
  const providerOf = (names: string[]) => stepsOf([], names).find(({ step }) => step === "generate")?.detail.provider;

  it("says who ran the model, each provider once in the order they came in", () => {
    expect(providerOf(["DeepInfra"])).toBe("DeepInfra");
    expect(providerOf(["Inferact vLLM", "Together"])).toBe("Inferact-vLLM/Together");
    expect(providerOf([])).toBeUndefined();
  });
});
