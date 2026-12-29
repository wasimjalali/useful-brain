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

function retrieveMs(searches: SearchRecord[]) {
  return buildTurnSteps({
    generationId: "g",
    readableDocuments: 1,
    searches,
    relevanceFloor: 0,
    model: "model",
    citationCount: 0,
    toolProposals: [],
    question: "parental leave",
    approvalState: null,
    answerType: "grounded",
    generateMs: 0,
  }).find((step) => step.step === "retrieve")?.durationMs;
}

describe("the retrieve step's duration", () => {
  it("counts time spent searching once, and not the time between rounds", () => {
    // Out of start order, one inside another, and a later round after the model thought.
    expect(retrieveMs([search(50, 500), search(0, 400), search(100, 200), search(2000, 2300)])).toBe(800);
  });
});
