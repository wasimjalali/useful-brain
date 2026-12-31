import { describe, expect, it } from "vitest";

import type { CardState, EvalsSummaryView, SystemRowView, ToFixSummaryView } from "@/lib/contracts/admin-insights-view";
import type { OverviewDay } from "@/lib/contracts/admin-metrics";

import { mapRecentAnswers, mapStatus, type RecentAnswers } from "./status-mapper";

const ok = <T,>(data: T): CardState<T> => ({ ok: true, data });
const failed = { ok: false } as const;

const healthy: SystemRowView[] = [{ id: "db", name: "Corpus database", status: "ok", detail: "Healthy" }];
const answers = (over: Partial<RecentAnswers> = {}) => ok({ questions: 214, failed: 0, ...over });
const evals = (change: number | null) =>
  ok<EvalsSummaryView>({
    running: false,
    latest: { passed: 8, total: 10, expectedCited: 6, expectedSources: 7, finishedAt: 0, change, unchecked: 0 },
  });

const toFix = (total = 0, detail = "") =>
  ok<ToFixSummaryView>({ total, headline: total === 0 ? "Nothing to fix" : total === 1 ? "1 thing to fix" : `${total} things to fix`, detail });

describe("mapStatus", () => {
  it("leads with what there is to fix, linked, and never calls that healthy", () => {
    const status = mapStatus(ok(healthy), answers(), evals(0), toFix(7, "6 questions · 1 disagreement"));
    expect(status).toEqual({
      headline: "7 things to fix",
      href: "/admin/to-fix",
      note: "6 questions · 1 disagreement",
      problems: [],
    });
  });

  it("keeps the failed checks under To fix's count, and says when a check couldn't load", () => {
    const status = mapStatus(failed, answers({ failed: 1 }), evals(0), toFix(1, "1 question"));
    expect(status.headline).toBe("1 thing to fix");
    expect(status.note).toBe("1 question. Some checks couldn't load, so there may be more.");
    expect(status.problems.map((p) => p.name)).toEqual(["1 answer failed"]);
  });

  it("never calls it healthy when To fix couldn't load", () => {
    expect(mapStatus(ok(healthy), answers(), evals(0), failed).headline).toBe("Some checks couldn't load");
  });

  it("says everything is healthy only when every check came back healthy", () => {
    expect(mapStatus(ok(healthy), answers(), evals(0), toFix())).toEqual({
      headline: "Everything is healthy",
      href: null,
      note: "No failed questions in the last 7 days",
      problems: [],
    });
    expect(mapStatus(ok(healthy), answers({ questions: 0 }), evals(1), toFix()).note).toBe("No questions in the last 7 days");
  });

  it.each([
    ["system", failed, answers(), evals(0)],
    ["answers", ok(healthy), failed, evals(0)],
    ["evals", ok(healthy), answers(), failed],
  ] as const)("never calls it healthy when %s couldn't load", (_, system, recent, summary) => {
    expect(mapStatus(system, recent, summary, toFix()).headline).toBe("Some checks couldn't load");
  });

  it("names each problem with its screen, the worst first", () => {
    const system: SystemRowView[] = [
      ...healthy,
      { id: "sync", name: "Connector sync", status: "warning", detail: "Last sync failed 5 min ago", href: "/admin/sources" },
      { id: "ai", name: "Workers AI", status: "error", detail: "Rate limited" },
    ];
    const status = mapStatus(ok(system), answers({ failed: 2 }), evals(-1), toFix());
    expect(status.headline).toBe("4 things need a look");
    expect(status.problems.map((p) => [p.name, p.detail, p.tone, p.href])).toEqual([
      ["Workers AI", "rate limited", "danger", null],
      ["2 answers failed", "of 214 questions in the last 7 days", "danger", "/admin/activity?outcome=error"],
      ["Connector sync", "last sync failed 5 min ago", "warning", "/admin/sources"],
      ["Evals dropped", "from 9 to 8 of 10 passed", "warning", "/admin/evals"],
    ]);
  });

  it("on an install with nothing live yet, says to add documents, and calls only a real fault a problem", () => {
    const system: SystemRowView[] = [
      { id: "vector_index-no_active_generation", name: "Search index", status: "warning", detail: "Nothing live yet" },
      { id: "workers_ai-no_calls_yet", name: "Workers AI", status: "warning", detail: "No calls yet" },
    ];
    const start = { headline: "No documents are live yet", href: "/admin/sources", note: "Upload documents in Sources, then promote the draft they build." };
    expect(mapStatus(ok(system), answers({ questions: 0 }), null, toFix())).toEqual({ ...start, problems: [] });
    const fault: SystemRowView = { id: "workers_ai-last_call_failed", name: "Workers AI", status: "error", detail: "Last call failed" };
    expect(mapStatus(ok([system[0], fault]), answers({ questions: 0 }), null, toFix())).toEqual({
      ...start,
      problems: [expect.objectContaining({ name: "Workers AI", tone: "danger" })],
    });
    // Once documents are live, a model nobody has called yet is worth a look again.
    expect(mapStatus(ok([system[1]]), answers({ questions: 0 }), null, toFix()).headline).toBe("1 thing needs a look");
  });

  it("warns that there may be more when a problem shows but a check couldn't load", () => {
    expect(mapStatus(failed, answers({ failed: 1, questions: 1 }), evals(null), toFix())).toEqual({
      headline: "1 thing needs a look",
      href: null,
      note: "Some checks couldn't load, so there may be more.",
      problems: [
        expect.objectContaining({ name: "1 answer failed", detail: "of 1 question in the last 7 days" }),
      ],
    });
  });
});

describe("mapStatus with the company's questions today", () => {
  const today = (count: number) => mapStatus(ok(healthy), answers({ today: count }), evals(0), toFix());

  it("isn't healthy once they're used up, or nearly", () => {
    expect(today(1799).headline).toBe("Everything is healthy");
    expect(today(1800)).toMatchObject({
      headline: "1 thing needs a look",
      problems: [{ name: "Today's questions are nearly used up", detail: "1,800 of the company's 2,000 asked, and the count starts again at midnight UTC", tone: "warning", href: null }],
    });
    expect(today(2000).problems).toMatchObject([
      { name: "Today's questions are used up", detail: "all 2,000 are asked, so nobody can ask another before midnight UTC", tone: "danger" },
    ]);
  });
});

describe("mapStatus with something idle", () => {
  const paused: SystemRowView = { id: "connector-drive-hr-0", name: "Google Drive, HR policies", status: "idle", detail: "Paused", href: "/admin/overview?settings=google-drive" };

  it("lists it, linked and last, without calling it urgent or everything healthy", () => {
    expect(mapStatus(ok([...healthy, paused]), answers(), evals(0), toFix())).toMatchObject({
      headline: "Nothing urgent",
      problems: [{ name: "Google Drive, HR policies", detail: "paused", tone: "faint", href: paused.href }],
    });
    const status = mapStatus(ok([paused]), answers({ failed: 1 }), evals(-1), toFix());
    expect(status.headline).toBe("2 things need a look");
    expect(status.problems.map((problem) => problem.tone)).toEqual(["danger", "warning", "faint"]);
    expect(mapStatus(ok([paused]), failed, evals(0), toFix())).toMatchObject({ headline: "Some checks couldn't load", note: null });
  });

  it("stays healthy while something is only on its way", () => {
    const syncing: SystemRowView = { id: "connector-drive", name: "Google Drive", status: "idle", detail: "Syncing" };
    expect(mapStatus(ok([...healthy, syncing]), answers(), evals(0), toFix())).toMatchObject({ headline: "Everything is healthy", problems: [] });
  });
});

describe("mapRecentAnswers", () => {
  it("counts the last 7 days whatever the period", () => {
    const daily = Array.from({ length: 30 }, () => ({ questions: 10, errors: 1 }) as OverviewDay);
    expect(mapRecentAnswers({ daily })).toEqual({ questions: 70, failed: 7 });
    expect(mapRecentAnswers({ daily, questionsToday: 12 }).today).toBe(12);
  });
});
