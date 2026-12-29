import { describe, expect, it } from "vitest";

import type { CardState, EvalsSummaryView, SystemRowView } from "@/lib/contracts/admin-insights-view";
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

describe("mapStatus", () => {
  it("says everything is healthy only when every check came back healthy", () => {
    expect(mapStatus(ok(healthy), answers(), evals(0))).toEqual({
      headline: "Everything is healthy",
      note: "No failed answers in the last 7 days",
      problems: [],
    });
    expect(mapStatus(ok(healthy), answers({ questions: 0 }), evals(1)).note).toBe("No questions in the last 7 days");
  });

  it.each([
    ["system", failed, answers(), evals(0)],
    ["answers", ok(healthy), failed, evals(0)],
    ["evals", ok(healthy), answers(), failed],
  ] as const)("never calls it healthy when %s couldn't load", (_, system, recent, summary) => {
    expect(mapStatus(system, recent, summary).headline).toBe("Some checks couldn't load");
  });

  it("names each problem with its screen, the worst first", () => {
    const system: SystemRowView[] = [
      ...healthy,
      { id: "sync", name: "Connector sync", status: "warning", detail: "Last sync failed 5 min ago", href: "/admin/sources" },
      { id: "ai", name: "Workers AI", status: "error", detail: "Rate limited" },
    ];
    const status = mapStatus(ok(system), answers({ failed: 2 }), evals(-1));
    expect(status.headline).toBe("4 things need a look");
    expect(status.problems.map((p) => [p.name, p.detail, p.tone, p.href])).toEqual([
      ["Workers AI", "rate limited", "danger", null],
      ["2 answers failed", "of 214 questions in the last 7 days", "danger", "/admin/activity?outcome=error"],
      ["Connector sync", "last sync failed 5 min ago", "warning", "/admin/sources"],
      ["Evals dropped", "from 9 to 8 of 10 passed", "warning", "/admin/evals"],
    ]);
  });

  it("warns that there may be more when a problem shows but a check couldn't load", () => {
    expect(mapStatus(failed, answers({ failed: 1, questions: 1 }), evals(null))).toEqual({
      headline: "1 thing needs a look",
      note: "Some checks couldn't load, so there may be more.",
      problems: [
        expect.objectContaining({ name: "1 answer failed", detail: "of 1 question in the last 7 days" }),
      ],
    });
  });
});

describe("mapRecentAnswers", () => {
  it("counts the last 7 days whatever the period", () => {
    const daily = Array.from({ length: 30 }, () => ({ questions: 10, errors: 1 }) as OverviewDay);
    expect(mapRecentAnswers(daily)).toEqual({ questions: 70, failed: 7 });
  });
});
