import { describe, expect, it } from "vitest";

import type { EvalRunDetailResponse, EvalRunListItem, EvalsAdminView } from "@/lib/contracts/admin-metrics";

import { mapEvals, mapRunDetail, mapRunRow } from "./mappers";

const view = (over: Partial<EvalsAdminView> = {}): EvalsAdminView => ({
  title: "Northwind",
  model: "@cf/deepseek-ai/deepseek-v4.1-flash-1017",
  questions: 120,
  documents: 65,
  latestKey: "latest",
  runs: [
    { key: "baseline", label: "Baseline", date: "30 Aug", passed: 77, scored: 107, passRate: 0.72, note: "" },
    { key: "latest", label: "Latest", date: "6 Sep 2026", passed: 118, scored: 120, passRate: 0.98, note: "" },
  ],
  categories: [
    { id: "factual", label: "Factual", passed: 69, scored: 70 },
    { id: "multi_hop", label: "Multi-hop", passed: 9, scored: 10 },
  ],
  retrieval: { recallAt3: 0.912, mrr: 0.825, ndcg: 0.83, liveRetrievedRecall: 0.995, aclLeaks: 0 },
  failures: [
    { id: "q093", category: "factual", detail: "", question: "What is ERR-7702?", askedAs: "support_agent", expected: [{ documentId: "doc-a", title: "Doc A Title", section: "Billing" }, { documentId: "doc-b", title: "Doc B Title", section: null }], note: "Exact token." },
  ],
  ...over,
});

describe("mapEvals", () => {
  it("flags a failure whose detail starts with unavailable", () => {
    const base = view().failures[0];
    const m = mapEvals(
      view({ failures: [{ ...base, id: "q071", detail: "Unavailable. The Brain returned 503." }, base] }),
    );
    expect(m.failures[0].unavailable).toBe(true);
    expect(m.failures[1].unavailable).toBeUndefined();
  });

  it("maps runs, categories, metrics and failures", () => {
    const m = mapEvals(view());
    expect(m.heading).toBe("Historical benchmark (Northwind, frozen 6 Sep 2026)");
    expect(m.subtitle).toBe("120 questions across 2 categories, measured from the repo. It doesn't change when you run evals here.");
    expect(m.runs[1]).toEqual({ id: "latest", name: "Latest", date: "6 Sep 2026", passed: 118, total: 120 });
    expect(m.categories[0]).toEqual({ id: "factual", name: "Factual", passed: 69, total: 70 });
    expect(m.metrics.map((x) => [x.label, x.value, x.tone])).toEqual([
      ["ACL leaks", "0", "success"],
      ["Live recall", "0.995", undefined],
      ["Recall@3", "0.912", undefined],
      ["MRR", "0.825", undefined],
    ]);
    expect(m.failures[0]).toMatchObject({ category: "Factual", askedAs: "support_agent" });
    expect(m.failures[0].expected[0]).toEqual({ document: "Doc A Title", section: "Billing" });
    expect(m.failures[0].expected[1]).toEqual({ document: "Doc B Title", section: "Whole document" });
    expect(m.failureCount).toBe(1);
  });
  it("never shows leaks as success", () => {
    const m = mapEvals(view({ retrieval: { ...view().retrieval, aclLeaks: 2 } }));
    expect(m.metrics[0]).toMatchObject({ value: "2", tone: undefined });
  });
  it("says five when the campaign has five categories", () => {
    const cats = ["factual", "b", "c", "d", "e"].map((id) => ({ id, label: id, passed: 1, scored: 1 }));
    expect(mapEvals(view({ categories: cats })).subtitle).toContain("across five categories");
  });
  it("fails loud when a failure category is unknown", () => {
    expect(() => mapEvals(view({ failures: [{ ...view().failures[0], category: "nope" }] }))).toThrow();
  });
});

const run = (over: Partial<EvalRunListItem> = {}): EvalRunListItem => ({
  id: "eval-1",
  status: "completed",
  startedAt: 1000,
  finishedAt: 2000,
  startedBy: "Jordan Ellis",
  total: 10,
  done: 10,
  passed: 8,
  expectedSources: 7,
  expectedCited: 6,
  medianLatencyMs: 2400,
  answerModel: "@cf/deepseek-ai/deepseek-v4.1-flash-1017",
  corpusGenerationId: "g-c305cf57-1234",
  promptVersion: "p-3",
  retrievalConfigVersion: "real-stack-v2",
  ...over,
});

describe("mapRunRow", () => {
  it("shows pass rate, cited sources, latency, model and generation", () => {
    expect(mapRunRow(run())).toMatchObject({
      statusLabel: "Completed",
      passed: "8/10",
      expectedCited: "6/7",
      latency: "2.4 s",
      model: "DeepSeek V4.1 Flash",
      generation: "g-c305cf57",
    });
  });
  it("shows progress while running and placeholders before any case or version", () => {
    const row = mapRunRow(run({ status: "running", done: 0, passed: 0, expectedSources: 0, expectedCited: 0, medianLatencyMs: null, answerModel: null, corpusGenerationId: null }));
    expect(row).toMatchObject({ statusLabel: "Running, 0 of 10", passed: "-", expectedCited: "-", latency: "-", model: "-", generation: "-" });
  });
});

describe("mapRunDetail", () => {
  const outcome = (id: string, status: "pass" | "fail", cited: string[] = []) => ({
    id, question: `Question ${id}`, category: "Grounding", expectation: "e", status, answerType: status === "pass" ? "grounded" : "insufficient_evidence",
    citedSources: cited, expectedSource: "refund-policy.md", latencyMs: 1500, detail: `Detail ${id}`,
  });
  const detail = (over: Partial<EvalRunDetailResponse> = {}): EvalRunDetailResponse => ({
    run: run({ done: 2 }),
    cases: [outcome("eval-01", "pass", ["refund-policy.md"]), outcome("eval-02", "fail")],
    previous: { id: "eval-0", startedAt: 500 },
    newlyFailing: ["eval-02"],
    newlyPassing: [],
    ...over,
  });
  it("names flipped cases by their question and says whether the expected source was cited", () => {
    const view = mapRunDetail(detail());
    expect(view.newlyFailing).toEqual([{ id: "eval-02", question: "Question eval-02" }]);
    expect(view.cases[0]).toMatchObject({ passed: true, meta: "Grounding · Answered · cited refund-policy.md", latency: "1.5 s" });
    expect(view.cases[1].meta).toBe("Grounding · No evidence · didn't cite refund-policy.md");
    expect(view.versions).toBe("p-3 · real-stack-v2");
    expect(view.previousAt).toBe(500);
  });
  it("says what's left of a running run and what an interrupted run never answered", () => {
    expect(mapRunDetail(detail({ run: run({ status: "running" }) })).pendingNote).toBe("8 more to run");
    expect(mapRunDetail(detail({ run: run({ status: "interrupted" }) })).pendingNote).toBe("Stopped before 8 questions");
    expect(mapRunDetail(detail({ run: run({ total: 2 }) })).pendingNote).toBeNull();
  });
});
