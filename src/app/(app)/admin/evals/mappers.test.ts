import { describe, expect, it } from "vitest";

import type { EvalCaseOutcome, EvalRunDetailResponse, EvalRunListItem } from "@/lib/contracts/admin-metrics";

import { leftOutText, mapRunDetail, mapRunHistory, mapRunRows, runCost, runMinutes } from "./mappers";

describe("what a run asks", () => {
  it("names the permission questions as left out, and the ones whose documents the run couldn't use", () => {
    const permission = "Left out: 15 that check people are refused what they can't read, which have to be asked as those people";
    expect(leftOutText(105, "you")).toBe(`${permission}.`);
    expect(leftOutText(99, "Jordan Ellis")).toBe(`${permission}, and 6 about documents that aren't in the library or that Jordan Ellis can't read.`);
  });

  it("estimates its length to the nearest five minutes", () => {
    expect([99, 41, 12].map(runMinutes)).toEqual([40, 15, 5]);
  });

  it("scales the cost to the number of questions", () => {
    expect([99, 57, 12].map(runCost)).toEqual(["$0.20", "$0.12", "$0.02"]);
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
  scored: 10,
  passed: 8,
  unchecked: 0,
  expectedSources: 7,
  expectedCited: 6,
  medianLatencyMs: 2400,
  answerModel: "@cf/deepseek-ai/deepseek-v4.1-flash-1214",
  corpusGenerationId: "g-c305cf57-1234",
  promptVersion: "p-3",
  retrievalConfigVersion: "real-stack-v2",
  previousId: null,
  ...over,
});

describe("questions a failed model call or search left unchecked", () => {
  const partly = run({ scored: 8, unchecked: 2, previousId: "eval-0" });
  const before = run({ id: "eval-0", passed: 9 });

  it("are kept out of the score and counted beside it, and the totals aren't compared", () => {
    expect(mapRunRows([partly, before])[0]).toMatchObject({ passed: "8/8", percent: 100, unchecked: "2 unchecked", change: null });
    expect(mapRunHistory([partly, before], "eval-1")[1]).toMatchObject({ percent: 100, value: "8 of 8 passed, 2 couldn't be checked" });
  });

  it("are named in the run's headline, figures and list", () => {
    const view = mapRunDetail(
      {
        run: partly,
        cases: [{ id: "bw001", question: "Q", category: "single_doc", status: "unchecked", answerType: "grounded", expected: [], cited: [], citedHidden: false, latencyMs: 1000 }],
        previous: { id: "eval-0", startedAt: 1 },
        newlyFailing: [],
        newlyPassing: [],
        hidden: 0,
        fullCheckPassed: 7,
      },
      [partly, before],
    );
    expect(view.headline).toBe("8 of 8 passed, 2 couldn't be checked");
    expect(view.fullCheck).toBe("7 of 8");
    expect(view.change?.text).toBe("No change in the questions both runs checked, compared with the run of");
    expect(view.unchecked[0]).toMatchObject({ meta: "One document", reason: "A model call or a search failed, so this question wasn't scored." });
  });

  it("leave nothing to score or compare when every visible one is unchecked or hidden", () => {
    const none = run({ scored: 0, unchecked: 10, passed: 0, previousId: "eval-0" });
    const unseen = run({ scored: 0, passed: 0, previousId: "eval-0" });
    const open = (of: EvalRunListItem) =>
      mapRunDetail(
        { run: of, cases: [], previous: { id: "eval-0", startedAt: 1 }, newlyFailing: [], newlyPassing: [], hidden: 0, fullCheckPassed: 0 },
        [of, before],
      );
    expect(open(none)).toMatchObject({ headline: "None could be checked", fullCheck: null, change: { text: "Nothing to compare with the run of" } });
    expect(open(unseen).headline).toBe("No answers you can see");
    expect(mapRunRows([unseen, before])[0]).toMatchObject({ passed: "-", change: null });
    expect(mapRunHistory([none, before, run({ id: "eval-00" })], "eval-1").map((point) => point.id)).not.toContain("eval-1");
  });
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
    const running = run({ status: "running", done: 0, scored: 0, passed: 0, expectedSources: 0, expectedCited: 0, medianLatencyMs: null, answerModel: null, corpusGenerationId: null });
    expect(mapRunRows([running])[0]).toMatchObject({
      statusLabel: "Running, 0 of 10", passed: "-", percent: 0, expectedCited: "-", latency: "-", model: "-", generation: "-", change: null,
    });
  });

  it("compares a run only with the one Brain names, whatever else has the same size", () => {
    const rows = mapRunRows([
      run({ id: "d", passed: 7, previousId: "b" }),
      run({ id: "c", passed: 3 }),
      run({ id: "b", passed: 9, previousId: "a" }),
      run({ id: "a", passed: 9, previousId: "no-longer-listed" }),
    ]);
    expect(rows.map((row) => row.change)).toEqual([
      { text: "\u22122", worse: true },
      null,
      { text: "Same", worse: false },
      null,
    ]);
  });
});

describe("mapRunHistory", () => {
  it("plots completed runs only, oldest first, at most the newest 12", () => {
    const completed = Array.from({ length: 14 }, (_, i) =>
      run({ id: `eval-${14 - i}`, startedAt: 14 - i, passed: 5, previousId: i === 13 ? null : `eval-${13 - i}` }),
    );
    const history = mapRunHistory([run({ id: "now", status: "running" }), ...completed], "eval-14");
    expect(history).toHaveLength(12);
    expect(history[0]).toMatchObject({ id: "eval-3", percent: 50, value: "5 of 10 passed" });
    expect(history.at(-1)?.id).toBe("eval-14");
  });

  it("leaves out runs that asked other questions than the open one", () => {
    const runs = [
      run({ id: "mine-2", previousId: "mine-1" }),
      run({ id: "theirs-2", total: 6, done: 6, scored: 6, previousId: "theirs-1" }),
      run({ id: "mine-1" }),
      run({ id: "theirs-1", total: 6, done: 6, scored: 6 }),
    ];
    expect(mapRunHistory(runs, "mine-2").map((point) => point.id)).toEqual(["mine-1", "mine-2"]);
    expect(mapRunHistory(runs, "theirs-1").map((point) => point.id)).toEqual(["theirs-1", "theirs-2"]);
  });

  it("has no trend to show before a second run completes, or for a run that hasn't", () => {
    expect(mapRunHistory([run()], "eval-1")).toEqual([]);
    expect(mapRunHistory([run({ id: "now", status: "running" }), run({ previousId: "eval-0" }), run({ id: "eval-0" })], "now")).toEqual([]);
  });
});

describe("mapRunDetail", () => {
  const outcome = (id: string, over: Partial<EvalCaseOutcome> = {}): EvalCaseOutcome => ({
    id, question: `Question ${id}`, category: "single_doc", status: "pass", answerType: "grounded",
    expected: ["Refund Policy"], cited: ["Refund Policy"], citedHidden: false, latencyMs: 1500, ...over,
  });
  const failed = (id: string, over: Partial<EvalCaseOutcome> = {}) =>
    outcome(id, { status: "fail", answerType: "insufficient_evidence", cited: [], ...over });
  const detail = (over: Partial<EvalRunDetailResponse> = {}): EvalRunDetailResponse => ({
    run: run(),
    cases: [outcome("eval-01"), failed("eval-02"), failed("eval-03"), outcome("eval-04")],
    previous: { id: "eval-0", startedAt: 500 },
    newlyFailing: ["eval-03"],
    newlyPassing: ["eval-04"],
    hidden: 0,
    fullCheckPassed: 9,
    ...over,
  });
  const before = run({ id: "eval-0", startedAt: 500 });

  it("puts what newly fails first, then the other failures, what newly passes and the rest", () => {
    const view = mapRunDetail(detail(), [run(), before]);
    expect(view.failed.map((c) => [c.id, c.flipped])).toEqual([["eval-03", true], ["eval-02", false]]);
    expect(view.newlyPassing.map((c) => c.id)).toEqual(["eval-04"]);
    expect(view.passed.map((c) => c.id)).toEqual(["eval-01"]);
    expect(view.change).toEqual({ previousAt: 500, text: "1 newly failing and 1 newly passing since the run of", tone: "danger" });
    expect(view.passed[0]).toMatchObject({ meta: "One document · Answered · cited Refund Policy", latency: "1.5 s", reason: null });
    expect(view.versions).toBe("p-3 · real-stack-v2");
  });

  it.each([
    [{ newlyFailing: [], newlyPassing: [] }, "Same results as the run of", "muted"],
    [{ newlyFailing: [], newlyPassing: ["eval-04"] }, "1 newly passing since the run of", "success"],
  ])("says how the run compares: %j", (over, text, tone) => {
    expect(mapRunDetail(detail(over), []).change).toMatchObject({ text, tone });
  });

  it("says how much of the set was asked, with whose access and what was left out", () => {
    const { scope } = mapRunDetail(detail({ run: run({ total: 99 }) }), []);
    expect(scope).toMatch(/^99 of the 120 test questions, asked with Jordan Ellis's access\. Left out: 15 .+ and 6 about documents that aren't in the library or that Jordan Ellis can't read\.$/);
  });

  it("sets the full check's score on the same questions beside a complete run, never its score on all 120", () => {
    expect(mapRunDetail(detail(), []).fullCheck).toBe("9 of 10");
    expect(mapRunDetail(detail({ fullCheckPassed: null, run: run({ status: "running" }) }), []).fullCheck).toBeNull();
  });

  it("compares only a completed run, whatever Brain sent beside it", () => {
    for (const status of ["running", "interrupted"] as const) {
      const view = mapRunDetail(detail({ run: run({ status, done: 0, passed: 0 }), newlyFailing: [], newlyPassing: [] }), [before]);
      expect([view.change, view.differences]).toEqual([null, null]);
    }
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
    [{ scored: 8, passed: 7 }, "7 of 8 passed"],
    [{ status: "running" as const, done: 1, scored: 0, passed: 0 }, "No answers you can see yet"],
    [{ status: "running" as const, done: 3, scored: 3, passed: 2 }, "2 of 3 passed so far"],
    [{ status: "running" as const, done: 0, passed: 0 }, "No answers yet"],
    [{ status: "interrupted" as const, done: 3, scored: 3, passed: 2 }, "2 of 3 passed before it stopped"],
    [{ status: "interrupted" as const, done: 0, passed: 0 }, "Stopped before the first answer"],
  ])("leads with the score: %j", (over, headline) => {
    expect(mapRunDetail(detail({ run: run(over) }), []).headline).toBe(headline);
  });

  it.each<[string, Partial<EvalCaseOutcome>, string]>([
    ["no evidence", {}, "Found no evidence to answer from. It should have cited Refund Policy."],
    ["the wrong documents", { answerType: "grounded", cited: ["Handbook", "Price List"] }, "Cited Handbook and Price List instead of Refund Policy."],
    ["no document", { answerType: "grounded" }, "Answered without citing Refund Policy."],
    [
      "one of two documents",
      { answerType: "grounded", category: "cross_doc", expected: ["Refund Policy", "Handbook"], cited: ["Handbook"] },
      "Didn't cite Refund Policy, which the answer also needed.",
    ],
    ["the right documents, but failed", { answerType: "grounded", cited: ["Refund Policy"] }, "Cited the right documents, but the answer isn't complete."],
    [
      "an answer it should have refused",
      { answerType: "grounded", category: "unanswerable", expected: [], cited: ["Handbook"] },
      "Answered when it should have said there isn't enough evidence.",
    ],
    ["an error", { answerType: "error" }, "No answer came back."],
  ])("explains %s in plain words", (_name, over, reason) => {
    expect(mapRunDetail(detail({ cases: [failed("eval-02", over)] }), []).failed[0].reason).toBe(reason);
  });

  it("says when a citation is hidden", () => {
    const view = mapRunDetail(detail({ cases: [outcome("eval-01", { cited: [], citedHidden: true })] }), []);
    expect(view.passed[0]).toMatchObject({
      meta: "One document · Answered",
      reason: "Some documents it cited are hidden: they aren't in the library or you can't read them.",
    });
  });

  it("says how many questions an admin can't see, and never how they went", () => {
    const line = "about documents that aren't in the library or that you can't read";
    expect(mapRunDetail(detail({ hidden: 6 }), []).hidden).toBe(`6 questions ${line}, not counted here`);
    expect(mapRunDetail(detail({ hidden: 1 }), []).hidden).toBe(`1 question ${line}, not counted here`);
    expect(mapRunDetail(detail(), []).hidden).toBeNull();
  });

  it("says what's left of a running run and what an interrupted run never answered", () => {
    expect(mapRunDetail(detail({ run: run({ status: "running", done: 4 }) }), []).pendingNote).toBe("6 more to run");
    expect(mapRunDetail(detail({ run: run({ status: "interrupted", done: 4 }) }), []).pendingNote).toBe("Stopped before 6 questions");
    expect(mapRunDetail(detail({ run: run() }), []).pendingNote).toBeNull();
  });
});
