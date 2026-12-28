import { describe, expect, it } from "vitest";

import {
  HIDDEN_CITED_SOURCES_DETAIL,
  type EvalCaseOutcome,
  type EvalRunDetailResponse,
  type EvalRunListItem,
  type EvalsAdminView,
} from "@/lib/contracts/admin-metrics";

import { mapEvals, mapRunDetail, mapRunHistory, mapRunRows } from "./mappers";

const view = (over: Partial<EvalsAdminView> = {}): EvalsAdminView => ({
  title: "Northwind live battery",
  model: "@cf/deepseek-ai/deepseek-v4.1-flash-1214",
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

  it.each([
    ["Unavailable. The Brain returned 503.", "No answer came back, so it counts as a failure."],
    ["Missing the second-hop citation for doc-a.", "Didn't cite Doc A Title, which the answer also needed."],
    ["Cited doc-b instead of doc-a.", "Cited Doc B Title instead of Doc A Title."],
  ])("explains a benchmark failure in plain words, with document titles: %s", (detail, reason) => {
    expect(mapEvals(view({ failures: [{ ...view().failures[0], detail }] })).failures[0].reason).toBe(reason);
  });

  it("maps runs, categories, metrics and failures", () => {
    const m = mapEvals(view());
    expect(m.subtitle).toBe("Northwind live battery, frozen 6 Sep 2026. 120 questions in 2 categories, measured from the repo.");
    expect(m.runs[1]).toEqual({ id: "latest", name: "Latest", passed: 118, total: 120 });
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
    expect(mapEvals(view({ categories: cats })).subtitle).toContain("in five categories");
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
  answerModel: "@cf/deepseek-ai/deepseek-v4.1-flash-1214",
  corpusGenerationId: "g-c305cf57-1234",
  promptVersion: "p-3",
  retrievalConfigVersion: "real-stack-v2",
  ...over,
});

describe("mapRunRows", () => {
  it("shows pass rate, cited sources, latency, model and generation", () => {
    expect(mapRunRows([run()])[0]).toMatchObject({
      statusLabel: "Completed",
      passed: "8/10",
      percent: 80,
      expectedCited: "6/7",
      latency: "2.4 s",
      model: "DeepSeek V4.1 Flash",
      generation: "g-c305cf57",
    });
  });

  it("shows progress while running and placeholders before any case or version", () => {
    const running = run({ status: "running", done: 0, passed: 0, expectedSources: 0, expectedCited: 0, medianLatencyMs: null, answerModel: null, corpusGenerationId: null });
    expect(mapRunRows([running])[0]).toMatchObject({
      statusLabel: "Running, 0 of 10", passed: "-", percent: 0, expectedCited: "-", latency: "-", model: "-", generation: "-", change: null,
    });
  });

  it("compares each completed run with the completed run before it, and only runs of the same size", () => {
    const rows = mapRunRows([
      run({ id: "f", status: "running", done: 3, passed: 3 }),
      run({ id: "e", passed: 7 }),
      run({ id: "d", status: "interrupted", done: 2, passed: 0 }),
      run({ id: "c", passed: 9 }),
      run({ id: "b", passed: 9 }),
      run({ id: "a", total: 4, done: 4, passed: 1 }),
    ]);
    expect(rows.map((row) => row.change)).toEqual([
      null,
      { text: "\u22122", worse: true },
      null,
      { text: "Same", worse: false },
      null,
      null,
    ]);
  });
});

describe("mapRunHistory", () => {
  it("plots completed runs only, oldest first, at most the newest 12", () => {
    const completed = Array.from({ length: 14 }, (_, i) => run({ id: `eval-${14 - i}`, startedAt: 14 - i, passed: 5 }));
    const history = mapRunHistory([run({ id: "now", status: "running" }), ...completed]);
    expect(history).toHaveLength(12);
    expect(history[0]).toMatchObject({ id: "eval-3", percent: 50, value: "5 of 10 passed" });
    expect(history.at(-1)?.id).toBe("eval-14");
  });

  it("has no trend to show before a second run completes", () => {
    expect(mapRunHistory([run()])).toEqual([]);
  });
});

describe("mapRunDetail", () => {
  const outcome = (id: string, over: Partial<EvalCaseOutcome> = {}): EvalCaseOutcome => ({
    id, question: `Question ${id}`, category: "Grounding", expectation: "e", status: "pass", answerType: "grounded",
    citedSources: ["refund-policy.md"], expectedSource: "refund-policy.md", latencyMs: 1500, detail: `Detail ${id}`, ...over,
  });
  const failed = (id: string, over: Partial<EvalCaseOutcome> = {}) =>
    outcome(id, { status: "fail", answerType: "insufficient_evidence", citedSources: [], detail: "Expected a grounded answer.", ...over });
  const detail = (over: Partial<EvalRunDetailResponse> = {}): EvalRunDetailResponse => ({
    run: run(),
    cases: [outcome("eval-01"), failed("eval-02"), failed("eval-03"), outcome("eval-04")],
    previous: { id: "eval-0", startedAt: 500 },
    newlyFailing: ["eval-03"],
    newlyPassing: ["eval-04"],
    ...over,
  });
  const before = run({ id: "eval-0", startedAt: 500 });

  it("puts what newly fails first, then the other failures, what newly passes and the rest", () => {
    const view = mapRunDetail(detail(), [run(), before]);
    expect(view.failed.map((c) => [c.id, c.flipped])).toEqual([["eval-03", true], ["eval-02", false]]);
    expect(view.newlyPassing.map((c) => c.id)).toEqual(["eval-04"]);
    expect(view.passed.map((c) => c.id)).toEqual(["eval-01"]);
    expect(view.change).toEqual({ previousAt: 500, text: "1 newly failing and 1 newly passing since the run of", tone: "danger" });
    expect(view.passed[0]).toMatchObject({ meta: "Grounding · Answered · cited refund-policy.md", latency: "1.5 s", reason: null });
    expect(view.versions).toBe("p-3 · real-stack-v2");
  });

  it.each([
    [{ newlyFailing: [], newlyPassing: [] }, "Same results as the run of", "muted"],
    [{ newlyFailing: [], newlyPassing: ["eval-04"] }, "1 newly passing since the run of", "success"],
  ])("says how the run compares: %j", (over, text, tone) => {
    expect(mapRunDetail(detail(over), []).change).toMatchObject({ text, tone });
  });

  it("has no comparison before a second run", () => {
    const view = mapRunDetail(detail({ previous: null, newlyFailing: [], newlyPassing: [] }), [run()]);
    expect(view.change).toBeNull();
    expect(view.differences).toBeNull();
  });

  it.each([
    [{}, "Same model, generation, prompt and settings."],
    // The configuration version holds the retrieval profile and the answer model's reasoning effort.
    [{ retrievalConfigVersion: "real-stack-v2|effort-low" }, "The settings changed between them."],
    [{ answerModel: "google/gemini-3.8-flash" }, "The model changed between them."],
    [{ answerModel: "google/gemini-3.8-flash", corpusGenerationId: "g-other", promptVersion: "p-2" }, "The model, generation and prompt changed between them."],
    // An unknown version can't be called the same.
    [{ promptVersion: null }, null],
  ])("says what else changed since the run before: %j", (over, text) => {
    expect(mapRunDetail(detail(), [run(), { ...before, ...over }]).differences).toBe(text);
  });

  it("claims nothing about a run before that the list doesn't hold", () => {
    const view = mapRunDetail(detail(), [run()]);
    expect(view.differences).toBeNull();
    expect(view.expectedCited.note).toBeNull();
  });

  it("shows each figure with what it was before", () => {
    const view = mapRunDetail(detail(), [run(), { ...before, expectedCited: 7, medianLatencyMs: 2400 }]);
    expect(view.expectedCited).toEqual({ value: "6 of 7", note: "Was 7 of 7" });
    expect(view.latency).toEqual({ value: "2.4 s", note: "Same as before" });
  });

  it.each([
    [{}, "8 of 10 passed"],
    [{ passed: 10 }, "All 10 passed"],
    [{ status: "running" as const, done: 3, passed: 2 }, "2 of 3 passed so far"],
    [{ status: "running" as const, done: 0, passed: 0 }, "No answers yet"],
    [{ status: "interrupted" as const, done: 3, passed: 2 }, "2 of 3 passed before it stopped"],
    [{ status: "interrupted" as const, done: 0, passed: 0 }, "Stopped before the first answer"],
  ])("leads with the score: %j", (over, headline) => {
    expect(mapRunDetail(detail({ run: run(over) }), []).headline).toBe(headline);
  });

  it.each([
    ["no evidence", {}, "Found no evidence to answer from. It should have cited refund-policy.md."],
    ["the wrong source", { answerType: "grounded", citedSources: ["a.md", "b.md"] }, "Cited a.md and b.md instead of refund-policy.md."],
    ["no source", { answerType: "grounded" }, "Answered without citing refund-policy.md."],
    ["an answer it should have refused", { answerType: "grounded", expectedSource: null, detail: 'Expected a refusal (insufficient_evidence), got answerType "grounded".' }, "Answered when it should have said there isn't enough evidence."],
    ["a check it has no words for", { detail: "Answer text appears to contain a health claim." }, "Answer text appears to contain a health claim."],
  ])("explains %s in plain words", (_name, over, reason) => {
    expect(mapRunDetail(detail({ cases: [failed("eval-02", over)] }), []).failed[0].reason).toBe(reason);
  });

  it("keeps an error's own message beside the plain reason", () => {
    const view = mapRunDetail(detail({ cases: [failed("eval-02", { answerType: "error", detail: "model offline" })] }), []);
    expect(view.failed[0]).toMatchObject({ reason: "No answer came back.", error: "model offline" });
  });

  it("says when sources are hidden, and never that a passed case didn't cite its source", () => {
    const hidden = { citedSources: [], answerType: "grounded", detail: HIDDEN_CITED_SOURCES_DETAIL };
    const view = mapRunDetail(detail({ cases: [outcome("eval-01", hidden), failed("eval-02", hidden)], newlyPassing: [] }), []);
    expect(view.passed[0]).toMatchObject({ meta: "Grounding · Answered", reason: HIDDEN_CITED_SOURCES_DETAIL });
    expect(JSON.stringify(view.passed[0])).not.toContain("refund-policy.md");
    expect(view.failed[0]).toMatchObject({
      meta: "Grounding · Answered · didn't cite refund-policy.md",
      reason: HIDDEN_CITED_SOURCES_DETAIL,
    });
  });

  it("says what's left of a running run and what an interrupted run never answered", () => {
    expect(mapRunDetail(detail({ run: run({ status: "running" }) }), []).pendingNote).toBe("6 more to run");
    expect(mapRunDetail(detail({ run: run({ status: "interrupted" }) }), []).pendingNote).toBe("Stopped before 6 questions");
    expect(mapRunDetail(detail({ run: run({ total: 4 }) }), []).pendingNote).toBeNull();
  });
});
