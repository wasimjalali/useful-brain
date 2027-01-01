import { describe, expect, it } from "vitest";

import { CONFLICT_DETECTION, PARENT_EXPANSION, detectConflicts, expandParent } from "./parent-off";
import { FAKE_PROVIDER_FINGERPRINT, NO_MODELS_FINGERPRINT, REAL_STACK_FINGERPRINT, fingerprintId } from "./fingerprint";

describe("locked retrieval fingerprint", () => {
  it("keeps parent expansion and conflict detection off", () => {
    expect(PARENT_EXPANSION).toBe("off");
    expect(CONFLICT_DETECTION).toBe("off");
    expect(expandParent("chunk")).toBe("chunk");
    expect(detectConflicts()).toEqual([]);
    expect(REAL_STACK_FINGERPRINT.parentExpansion).toBe("off");
    expect(REAL_STACK_FINGERPRINT.conflictDetection).toBe("off");
  });

  it("locks the real-stack starting profile separately from the fake provider", () => {
    expect(REAL_STACK_FINGERPRINT).toMatchObject({
      maxTokens: 300,
      overlapTokens: 30,
      vectorWeight: 0.7,
      keywordWeight: 0.3,
      keywordCandidates: 6,
      keywordRescue: 3,
      rerankCandidates: 20,
      reranker: "cohere/rerank-5-fast",
      relevanceFloor: 0.354,
      topK: 8,
      tableContinuation: 4,
      ftsMatchStrategy: "stopword-or-v1",
    });
    expect(FAKE_PROVIDER_FINGERPRINT.maxTokens).toBe(500);
    expect(FAKE_PROVIDER_FINGERPRINT.overlapTokens).toBe(50);
    expect(FAKE_PROVIDER_FINGERPRINT.vectorWeight).toBe(0.2);
    expect(FAKE_PROVIDER_FINGERPRINT.keywordWeight).toBe(0.8);
    expect(fingerprintId(FAKE_PROVIDER_FINGERPRINT)).toContain("500/50");
    expect(fingerprintId(FAKE_PROVIDER_FINGERPRINT)).toContain("0.20/0.80");
    expect(fingerprintId(REAL_STACK_FINGERPRINT)).toContain("300/30");
    expect(fingerprintId(REAL_STACK_FINGERPRINT)).toContain("0.70/0.30");
    expect(fingerprintId(REAL_STACK_FINGERPRINT)).toContain("kr3");
    expect(fingerprintId(REAL_STACK_FINGERPRINT)).toContain("floor0.354|top8|tc4");
    // Without a model, words shared with the question are scored, not by the re-ranker.
    expect(fingerprintId(NO_MODELS_FINGERPRINT)).toContain("floor0.035|top8|tc4");
    expect(fingerprintId(REAL_STACK_FINGERPRINT)).toContain("emb-cohere/embed-5-fast");
    expect(fingerprintId(FAKE_PROVIDER_FINGERPRINT)).not.toContain("emb-");
    expect(fingerprintId(FAKE_PROVIDER_FINGERPRINT)).toContain("fts-stopword-or-v1");
    expect(fingerprintId(REAL_STACK_FINGERPRINT)).toContain("fts-stopword-or-v1");
    expect(fingerprintId(REAL_STACK_FINGERPRINT)).not.toBe(fingerprintId(FAKE_PROVIDER_FINGERPRINT));
  });
});
