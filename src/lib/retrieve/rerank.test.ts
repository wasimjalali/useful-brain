import { describe, expect, it } from "vitest";

import { REAL_STACK_FINGERPRINT } from "./fingerprint";
import {
  applyRelevanceFloor,
  FakeReranker,
  rerankWithHeading,
} from "./rerank";
import {
  fitQuery,
  RerankError,
  workersAiRerankRequest,
} from "./workers-ai-rerank";
import { parseRerankResponse } from "./workers-ai-reranker";
import type { ChunkRecord, ScoredChunk } from "./types";

function scored(chunkId: string, rerankScore: number): ScoredChunk {
  const chunk: ChunkRecord = {
    chunkId,
    documentId: chunkId,
    title: chunkId,
    sourceName: chunkId,
    sourcePath: `${chunkId}.md`,
    sectionHeading: "Body",
    content: chunkId,
    chunkIndex: 0,
    charStart: 0,
    charEnd: 1,
    accessScope: "public",
    allowedRoles: [],
    allowedDepartments: [],
    ownerUserId: "",
    embedding: null,
  };
  return { chunk, vectorScore: 1, keywordScore: 1, mergedScore: 1, rerankScore };
}

describe("rerank", () => {
  it("prefixes the section heading for the cross-encoder", () => {
    expect(rerankWithHeading("Carryover and Expiry", "unused leave")).toBe(
      "Carryover and Expiry\n\nunused leave",
    );
    expect(rerankWithHeading("", "unused leave")).toBe("unused leave");
  });

  it("keeps a candidate on the locked floor and drops one below it", () => {
    const floor = REAL_STACK_FINGERPRINT.relevanceFloor;
    const kept = applyRelevanceFloor([scored("high", 0.99), scored("on", floor), scored("low", floor - 0.001)], floor);
    expect(kept.map((item) => item.chunk.chunkId)).toEqual(["high", "on"]);
  });

  it("scores fake overlap in input order", () => {
    const reranker = new FakeReranker();
    expect(reranker.rerank("refund policy", ["payroll calendar", "refund policy RF-75"])).toEqual([0, 1]);
  });

  it("cuts a long query so a passage still fits the 512-token pair budget", () => {
    const query = "refund ".repeat(200);
    const fitted = fitQuery(query);
    expect(fitted.length).toBeLessThan(query.length);
    const request = workersAiRerankRequest(fitted, ["RF-75 refund window"]);
    expect(request.contexts).toHaveLength(1);
    expect(request.query.length).toBeGreaterThan(0);
  });

  it("puts the scores in the passages' order, best first as they come", () => {
    const results = [{ index: 1, relevance_score: 0.9, document: { text: "b" } }, { index: 0, relevance_score: 0.2 }];
    expect(parseRerankResponse({ results }, 2)).toEqual([0.2, 0.9]);
  });

  it.each([
    ["scores a passage twice", [{ index: 0, relevance_score: 0.1 }, { index: 0, relevance_score: 0.2 }]],
    ["leaves one out", [{ index: 0, relevance_score: 0.1 }]],
    ["names one that wasn't sent", [{ index: 0, relevance_score: 0.1 }, { index: 2, relevance_score: 0.2 }]],
    ["names none", [{ relevance_score: 0.1 }, { index: 1, relevance_score: 0.2 }]],
    ["has no number for one", [{ index: 0, relevance_score: null }, { index: 1, relevance_score: 0.2 }]],
    ["isn't there", undefined],
  ])("fails closed when the reply %s", (_name, results) => {
    expect(() => parseRerankResponse({ results }, 2)).toThrow(RerankError);
  });
});
