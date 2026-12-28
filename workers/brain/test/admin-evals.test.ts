import { describe, expect, it } from "vitest";

import questions from "../../../content/northwind/questions.json";
import passOne from "../../../evals/results/2026-08-31/findings.pass1.json";
import passTwo from "../../../evals/results/2026-08-31/findings.glm-5.3-flash.json";
import coverage from "../../../evals/results/2026-09-06/findings.glm-5.3-flash.json";
import latest from "../../../evals/results/2026-10-25-chat-models/fix-build-full/findings.deepseek-ai-deepseek-v4.1-flash-1017.json";
import { NORTHWIND_CAMPAIGN, campaignRun } from "../../../src/lib/eval/campaign-snapshot";

type Findings = {
  live: {
    scored: number;
    passed: number;
    byCategory: Record<string, { scored: number; passed: number }>;
  };
  failures: { questionId: string }[];
};

function rollUp(findings: Findings) {
  const merged = new Map<string, { passed: number; scored: number }>();
  for (const [id, value] of Object.entries(findings.live.byCategory)) {
    const key = id === "multi_hop_expanded" ? "multi_hop" : id;
    const current = merged.get(key) ?? { passed: 0, scored: 0 };
    merged.set(key, { passed: current.passed + value.passed, scored: current.scored + value.scored });
  }
  return merged;
}

describe("campaign snapshot constants match the committed eval results", () => {
  const cases: [string, Findings][] = [
    ["pass1", passOne as Findings],
    ["final", passTwo as Findings],
    ["coverage", coverage as Findings],
    ["latest", latest as Findings],
  ];
  for (const [key, findings] of cases) {
    it(`${key} totals, categories and failing ids`, () => {
      const run = campaignRun(key as "pass1");
      expect(run.passed).toBe(findings.live.passed);
      expect(run.scored).toBe(findings.live.scored);
      const merged = rollUp(findings);
      for (const category of run.categories) {
        expect(merged.get(category.id), category.id).toEqual({
          passed: category.passed,
          scored: category.scored,
        });
      }
      if (run.failures.length > 0) {
        expect(run.failures.map((failure) => failure.id).sort()).toEqual(
          findings.failures.map((failure) => failure.questionId).sort(),
        );
      }
    });
  }

  it("retrieval constants match the latest findings", () => {
    const retrieval = (latest as unknown as {
      retrieval: { recallAtK: number; mrr: number; ndcgAtK: number; aclLeakCount: number };
      live: { retrievedRecall: number };
    });
    const round = (value: number) => Math.round(value * 1000) / 1000;
    expect(NORTHWIND_CAMPAIGN.retrieval.recallAt3).toBe(round(retrieval.retrieval.recallAtK));
    expect(NORTHWIND_CAMPAIGN.retrieval.mrr).toBe(round(retrieval.retrieval.mrr));
    expect(NORTHWIND_CAMPAIGN.retrieval.ndcg).toBe(round(retrieval.retrieval.ndcgAtK));
    expect(NORTHWIND_CAMPAIGN.retrieval.liveRetrievedRecall).toBe(round(retrieval.live.retrievedRecall));
    expect(NORTHWIND_CAMPAIGN.retrieval.aclLeaks).toBe(retrieval.retrieval.aclLeakCount);
    expect(NORTHWIND_CAMPAIGN.questions).toBe(questions.questions.length);
  });
});
