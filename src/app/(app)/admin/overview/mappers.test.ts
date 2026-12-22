import { describe, expect, it } from "vitest";

import type { EvalRunListItem, OverviewResponse, HealthRow, OverviewTotals, UnansweredQuestion } from "@/lib/contracts/admin-metrics";

import type { SourcesResponse } from "@/lib/contracts/sources";

import { mapEvalsSummary, mapFacts, mapHealth, mapKpis, mapOpenRequests, mapUnanswered, rangeSubtitle, timeAgo, uploadHref } from "./mappers";

const totals = (over: Partial<OverviewTotals> = {}): OverviewTotals => ({
  questions: 214,
  grounded: 196,
  groundedPercent: 91.6,
  noEvidence: 18,
  medianLatencyMs: 2400,
  latencySamples: 200,
  p95LatencyMs: 6100,
  errors: 4,
  rated: 25,
  thumbsDown: 3,
  retrievals: 200,
  keywordOnly: 10,
  ...over,
});
const day = (d: string, over: Partial<OverviewTotals> = {}) => ({ day: d, ...totals(), ...over });
const daily = [
  day("2026-10-02"), day("2026-10-03"), day("2026-10-04"), day("2026-10-05"),
  day("2026-10-06"), day("2026-10-07"), day("2026-10-08"),
];
const overview = (current = totals(), previous = totals({ questions: 191, groundedPercent: 90.8, medianLatencyMs: 2600 })): OverviewResponse => ({
  range: "7d", generatedAt: 0, current, previous, daily,
});

describe("rangeSubtitle", () => {
  it("collapses the month when both ends share it", () => {
    expect(rangeSubtitle(daily)).toBe("Last 7 days · 2 to 8 Oct 2026");
  });
  it("keeps both months across a month boundary", () => {
    const d = [day("2026-09-28"), day("2026-10-04")];
    expect(rangeSubtitle(d)).toBe("Last 7 days · 28 Sep to 4 Oct 2026");
  });
  it("fails loud on empty data", () => {
    expect(() => rangeSubtitle([])).toThrow();
  });
  it("names the 30-day range", () => {
    expect(rangeSubtitle([day("2026-09-09"), day("2026-10-08")], "30d")).toBe("Last 30 days · 9 Sep to 8 Oct 2026");
  });
});

describe("mapKpis", () => {
  it("compares a 30-day range with the 30 days before", () => {
    const [q, g] = mapKpis({ ...overview(), range: "30d" });
    expect(q.delta).toBe("12% more than the 30 days before");
    expect(mapKpis({ ...overview(totals(), totals({ questions: 0, groundedPercent: null })), range: "30d" })[1].delta).toBe(
      "No data for the 30 days before",
    );
    expect(g.value).toBe("91.6%");
  });

  it("builds four numbers, each saying how it moved in words and what explains it", () => {
    const [q, g, n, m] = mapKpis(overview());
    expect(q).toMatchObject({ label: "Questions", value: "214", delta: "12% more than the 7 days before", note: "4 failed" });
    expect(g).toMatchObject({ label: "Answered with citations", value: "91.6%", delta: "0.8 points higher", note: "3 of 25 rated thumbs down" });
    expect(n).toMatchObject({ label: "No evidence", value: "18", delta: "8.4% of questions", note: "10 of 200 searches keyword-only" });
    expect(m).toMatchObject({ label: "Median answer", value: "2.4 s", delta: "0.2 s faster", note: "95% within 6.1 s" });
  });

  it("says the other direction too, and when nothing moved", () => {
    const [q, g, , m] = mapKpis(overview(totals({ questions: 100, groundedPercent: 80, medianLatencyMs: 3100 }), totals({ questions: 200 })));
    expect([q.delta, g.delta, m.delta]).toEqual(["50% fewer than the 7 days before", "11.6 points lower", "0.7 s slower"]);
    expect(mapKpis(overview(totals(), totals())).map((kpi) => kpi.delta)).toEqual([
      "Same as the 7 days before", "No change", "8.4% of questions", "No change",
    ]);
  });

  it("handles a window with no questions, latency, ratings or searches", () => {
    const empty = totals({
      questions: 0, grounded: 0, groundedPercent: null, noEvidence: 0, medianLatencyMs: null, latencySamples: 0,
      p95LatencyMs: null, errors: 0, rated: 0, thumbsDown: 0, retrievals: 0, keywordOnly: 0,
    });
    const [q, g, n, m] = mapKpis(overview(empty, empty));
    expect(q).toMatchObject({ value: "0", delta: "No questions in the 7 days before", note: null });
    expect(g).toMatchObject({ value: null, delta: "No data for the 7 days before", note: null });
    expect(n).toMatchObject({ value: "0", delta: "No questions", note: null });
    expect(m).toMatchObject({ value: null, delta: "No data for the 7 days before", note: null });
  });

  it("keeps a day without questions in its place, as a gap", () => {
    const o = overview();
    o.daily = o.daily.map((d, i) => (i === 2 ? { ...d, questions: 0, noEvidence: 0, groundedPercent: null, medianLatencyMs: null } : d));
    const [q, g, n, m] = mapKpis(o);
    for (const kpi of [q, g, n, m]) expect(kpi.days).toHaveLength(7);
    expect(q.days[2]).toEqual({ day: "2026-10-04", name: "Sun 4 Oct", percent: 0, value: "0 questions" });
    for (const kpi of [g, n, m]) expect(kpi.days[2]).toMatchObject({ percent: null, value: "No questions" });
  });

  it("draws a share on the full 0 to 100%, and a count from zero to its largest day", () => {
    const o = overview();
    o.daily = o.daily.map((d, i) => ({ ...d, questions: i === 0 ? 50 : 200, groundedPercent: 97 }));
    const [q, g] = mapKpis(o);
    expect([q.share, q.days[0].percent, q.days[1].percent]).toEqual([false, 25, 100]);
    expect([g.share, g.days[0].percent]).toEqual([true, 97]);
  });

  it("doesn't divide by zero when every day is zero", () => {
    const o = overview();
    o.daily = o.daily.map((d) => ({ ...d, questions: 0 }));
    expect(mapKpis(o)[0].days.every((d) => d.percent === 0)).toBe(true);
  });
});

describe("mapUnanswered", () => {
  const now = Date.UTC(2026, 9, 8, 12);
  const q = (over: Partial<UnansweredQuestion> = {}): UnansweredQuestion => ({
    question: "Is there parking?", asks: 3, lastAskedAt: now - 3600_000, requests: 1, likelyDepartment: "HR", ...over,
  });
  it("joins the present parts only", () => {
    expect(mapUnanswered([q()], now)[0].meta).toBe("Asked 3 times, last today · 1 document request · likely HR");
    expect(mapUnanswered([q({ asks: 1, requests: 0, likelyDepartment: undefined })], now)[0].meta).toBe("Asked once, today");
    expect(mapUnanswered([q({ requests: 2, lastAskedAt: now - 3 * 86_400_000 })], now)[0].meta).toBe("Asked 3 times, last 3 days ago · 2 document requests · likely HR");
    expect(mapUnanswered([q({ lastAskedAt: now - 86_400_000 })], now)[0].meta).toContain("yesterday");
  });
});

describe("mapOpenRequests", () => {
  it("heads a group with its newest wording and says how many people asked, and when last", () => {
    const now = Date.UTC(2026, 9, 8, 12);
    const view = mapOpenRequests({
      generatedAt: now,
      draftOpen: true,
      canResolve: false,
      groups: [
        { ids: ["dr-2", "dr-1"], wordings: ["Is there parking?", "is there PARKING?"], askedAfter: ["Is there a gym?"], lastAskedAt: now - 86_400_000 },
        { ids: ["dr-3"], wordings: ["Gym"], askedAfter: [], lastAskedAt: now - 40 * 86_400_000 },
      ],
    });
    expect(view).toEqual({
      draftOpen: true,
      canResolve: false,
      items: [
        { requestIds: ["dr-2", "dr-1"], question: "Is there parking?", wordings: ["Is there parking?", "is there PARKING?"], askedAfter: ["Is there a gym?"], meta: "2 people asked, last yesterday" },
        { requestIds: ["dr-3"], question: "Gym", wordings: ["Gym"], askedAfter: [], meta: "1 person asked, 40 days ago" },
      ],
    });
  });
});

describe("mapHealth", () => {
  const now = Date.UTC(2026, 9, 8, 12);
  const row = (over: Partial<HealthRow>): HealthRow => ({ service: "corpus_db", status: "ok", detail: "ok", ...over });
  const health = (services: HealthRow[]) => mapHealth({ services, checkedAt: now });
  it("maps closed codes to copy", () => {
    const rows = health([
      row({ service: "vector_index", detail: "synced", generationId: "g-c305cf57" }),
      row({ service: "workers_ai", detail: "no_calls_yet" }),
      row({ service: "corpus_db", status: "error", detail: "last_call_failed" }),
      row({ service: "corpus_db", detail: "ok" }),
      row({ service: "vector_index", status: "warning", detail: "drift" }),
      row({ service: "vector_index", status: "warning", detail: "stale_audit" }),
      row({ service: "index", detail: "draft_in_progress" }),
      row({ service: "connector_sync", detail: "sync_running" }),
    ]);
    expect(rows[0]).toMatchObject({ name: "Vector index", detail: "Synced to g-c305cf57", mono: true });
    expect(rows[1].detail).toBe("No calls yet");
    expect(rows[2]).toMatchObject({ name: "Corpus database", status: "error", detail: "Last call failed" });
    expect(rows[3]).toMatchObject({ name: "Corpus database", detail: "Healthy" });
    expect(rows[4].detail).toBe("Out of sync");
    expect(rows[4].mono).toBeFalsy();
    expect(rows[5].detail).toBe("Last audit over 14 days ago");
    expect(rows[6]).toMatchObject({ name: "Active generation", detail: "Building a draft", href: "/admin/sources" });
    expect(rows[7]).toMatchObject({ name: "Connector sync", detail: "Syncing" });
  });
  it("says how long ago the index went live and the last sync ran or failed", () => {
    const rows = health([
      row({ service: "index", detail: "active", at: now - 3 * 86_400_000 }),
      row({ service: "connector_sync", detail: "sync_ok", at: now - 2 * 3_600_000 }),
      row({ service: "connector_sync", status: "warning", detail: "sync_failed", at: now - 5 * 60_000 }),
      row({ service: "index", status: "warning", detail: "draft_failed", at: now - 86_400_000 }),
    ]);
    expect(rows.map((r) => r.detail)).toEqual([
      "Updated 3 days ago",
      "Synced 2 hours ago",
      "Last sync failed 5 min ago",
      "A newer draft failed 1 day ago",
    ]);
  });
});

describe("timeAgo", () => {
  it("counts down from days to just now, and never goes negative", () => {
    const now = 10 * 86_400_000;
    expect(timeAgo(now - 2 * 86_400_000, now)).toBe("2 days ago");
    expect(timeAgo(now - 3_600_000, now)).toBe("1 hour ago");
    expect(timeAgo(now - 30_000, now)).toBe("just now");
    expect(timeAgo(now + 60_000, now)).toBe("just now");
  });
});

describe("uploadHref", () => {
  it("opens the upload dialog and carries the question, encoded", () => {
    expect(uploadHref()).toBe("/admin/sources?upload=1");
    expect(uploadHref("Is there parking & a gym?")).toBe("/admin/sources?upload=1&question=Is+there+parking+%26+a+gym%3F");
  });
});

describe("mapEvalsSummary", () => {
  const run = (over: Partial<EvalRunListItem>): EvalRunListItem => ({
    id: "eval-1", status: "completed", startedAt: 1000, finishedAt: 2000, startedBy: "Jordan Ellis", total: 10, done: 10,
    passed: 9, expectedSources: 7, expectedCited: 6, medianLatencyMs: 2000, answerModel: null, corpusGenerationId: null,
    promptVersion: null, retrievalConfigVersion: null, ...over,
  });
  it("reads the newest completed run and notes one running", () => {
    expect(mapEvalsSummary([run({ id: "eval-2", status: "running", finishedAt: null }), run({})])).toEqual({
      running: true,
      latest: { passed: 9, total: 10, expectedCited: 6, expectedSources: 7, finishedAt: 2000, change: null },
    });
  });
  it("sets the newest completed run against the one of its size before it", () => {
    const change = (...runs: EvalRunListItem[]) => mapEvalsSummary(runs).latest?.change;
    expect(change(run({ passed: 8 }), run({ status: "interrupted", passed: 2 }), run({ passed: 9 }))).toBe(-1);
    expect(change(run({ passed: 9 }), run({ passed: 9 }))).toBe(0);
    expect(change(run({ passed: 9 }), run({ passed: 5, total: 6 }))).toBeNull();
  });
  it("is empty before the first run completes", () => {
    expect(mapEvalsSummary([])).toEqual({ running: false, latest: null });
    expect(mapEvalsSummary([run({ status: "interrupted" })]).latest).toBeNull();
  });
});

describe("mapFacts", () => {
  const sources = (active: SourcesResponse["active"]): SourcesResponse => ({
    active,
    draft: null,
    documents: [],
    pastGenerations: [],
    history: { drafts: [], syncs: [] },
  });
  it("reads the active generation's documents, chunks and retrieval", () => {
    expect(mapFacts(sources({ id: "g-1", promotedAt: 0, documents: 91, chunks: 988, retrieval: "keyword" }))).toEqual([
      { label: "Active generation", value: "Live", live: true },
      { label: "Documents", value: "91" },
      { label: "Chunks", value: "988" },
      { label: "Retrieval", value: "Keyword" },
    ]);
    expect(mapFacts(sources({ id: "g-1", promotedAt: 0, documents: 1200, chunks: 15400, retrieval: "hybrid" }))[3]).toEqual({
      label: "Retrieval",
      value: "Hybrid",
    });
  });
  it("says so when nothing is live", () => {
    expect(mapFacts(sources(null))).toEqual([{ label: "Active generation", value: "None yet", live: false }]);
  });
});

describe("the thumbs-down note", () => {
  it("links to the period's bad answers, and only when there are some", () => {
    const totals = { questions: 4, grounded: 4, groundedPercent: 100, noEvidence: 0, medianLatencyMs: null, latencySamples: 0, p95LatencyMs: null, errors: 0, rated: 2, thumbsDown: 1, retrievals: 0, keywordOnly: 0 };
    const kpi = (thumbsDown: number) =>
      mapKpis({ range: "30d", generatedAt: 0, current: { ...totals, thumbsDown }, previous: totals, daily: [] })[1];
    expect(kpi(1).noteHref).toBe("/admin/activity?feedback=down&range=30d");
    expect(kpi(0).noteHref).toBeUndefined();
  });
});
