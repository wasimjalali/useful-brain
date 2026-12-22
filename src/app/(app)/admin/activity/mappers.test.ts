import { describe, expect, it } from "vitest";

import type { ActivityResponse, ActivityRow, TurnStep } from "@/lib/contracts/admin-metrics";

import { activityHref, emptyMessage, mapFeedbackFilters, mapFilters, mapRows, mapTrace, parseFeedbackFilter, parseOutcome } from "./mappers";

const row = (over: Partial<ActivityRow> = {}): ActivityRow => ({
  messageId: "m1", createdAt: Date.UTC(2026, 9, 8, 9, 42), person: "Maya Chen", question: "Q?", outcome: "answered", sources: 3, latencyMs: 3400, feedback: "down", feedbackReason: null, ...over,
});

describe("mapRows", () => {
  it("keeps the timestamp for local display, formats latency and keeps missing values as placeholders", () => {
    expect(mapRows([row()])[0]).toEqual({
      id: "m1", createdAt: Date.UTC(2026, 9, 8, 9, 42), person: "Maya Chen", question: "Q?", outcome: "answered", sources: 3, latency: "3.4 s", feedback: "down", feedbackReason: null,
    });
    expect(mapRows([row({ latencyMs: null, feedback: null })])[0]).toMatchObject({ latency: "-", feedback: null });
  });
});

describe("mapFilters", () => {
  it("lists All first with the total, then each outcome, its own label and count", () => {
    const counts: ActivityResponse["counts"] = {
      answered: 189, no_evidence: 18, invalid_citation: 3, must_retrieve: 1, approved: 4, denied: 1, expired: 2, error: 2,
    };
    const f = mapFilters(220, counts);
    expect(f.map((x) => `${x.label} ${x.count}`)).toEqual([
      "All 220", "Answered 189", "No evidence 18", "Invalid citation 3", "Skipped search 1", "Approved 4", "Denied 1", "Expired 2", "Error 2",
    ]);
    expect(f[0].value).toBe("all");
  });
});

describe("mapFeedbackFilters", () => {
  it("offers any feedback, then thumbs up and down with their counts", () => {
    expect(mapFeedbackFilters({ up: 4, down: 1, wrong: 0, outdated: 0, incomplete: 0, missing_source: 0 })).toEqual([
      { value: "any", label: "Any feedback" },
      { value: "up", label: "Thumbs up", count: 4 },
      { value: "down", label: "Thumbs down", count: 1 },
      { value: "wrong", label: "Wrong", count: 0 },
      { value: "outdated", label: "Outdated", count: 0 },
      { value: "incomplete", label: "Incomplete", count: 0 },
      { value: "missing_source", label: "Missing source", count: 0 },
    ]);
  });
});

describe("mapTrace", () => {
  it("names steps, flattens detail and shows durations", () => {
    const steps: TurnStep[] = [
      { seq: 1, step: "tool_call", detail: { tool: "search_knowledge", calls: 2 }, durationMs: 120 },
      { seq: 2, step: "result", detail: {}, durationMs: null },
    ];
    expect(mapTrace(steps)).toEqual([
      { step: "tool call", detail: "tool: search_knowledge · calls: 2", duration: "120 ms" },
      { step: "result", detail: "-", duration: "-" },
    ]);
  });
});

describe("emptyMessage", () => {
  it("phrases the empty state for the picked outcome and feedback", () => {
    expect(emptyMessage("all")).toBe("No activity in the last 7 days");
    expect(emptyMessage("denied")).toBe("No denied actions in the last 7 days");
    expect(emptyMessage("expired")).toBe("No expired approvals in the last 7 days");
    expect(emptyMessage("all", "down")).toBe("No thumbs down in the last 7 days");
    expect(emptyMessage("answered", "up")).toBe("No answered questions with thumbs up in the last 7 days");
  });
});

describe("the outcome in the URL", () => {
  it("reads back what it wrote", () => {
    for (const outcome of ["answered", "invalid_citation", "error"] as const) {
      const url = new URL(activityHref(outcome), "https://brain.test");
      expect(parseOutcome(url.searchParams.get("outcome") ?? undefined)).toBe(outcome);
    }
    expect(activityHref("all")).toBe("/admin/activity");
  });

  it("shows everything for an outcome it doesn't know", () => {
    expect(parseOutcome(undefined)).toBe("all");
    expect(parseOutcome("nonsense")).toBe("all");
    expect(parseOutcome(["error", "denied"])).toBe("all");
  });
});

describe("feedback links and empty states", () => {
  it("keeps the outcome, feedback and period in a link, and names a reason when nothing matches", () => {
    expect(activityHref("all", "down", "30d")).toBe("/admin/activity?feedback=down&range=30d");
    expect(activityHref("error")).toBe("/admin/activity?outcome=error");
    expect(parseFeedbackFilter("outdated")).toBe("outdated");
    expect(parseFeedbackFilter("meh")).toBe("any");
    expect(emptyMessage("all", "missing_source", "30d")).toBe("No thumbs down marked Missing source in the last 30 days");
  });
});
