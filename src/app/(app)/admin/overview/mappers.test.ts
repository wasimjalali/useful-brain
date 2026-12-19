import { describe, expect, it } from "vitest";

import type { EvalRunListItem, OverviewResponse, HealthRow, OverviewTotals, UnansweredQuestion } from "@/lib/contracts/admin-metrics";

import type { SourcesResponse } from "@/lib/contracts/sources";

import { mapEvalsSummary, mapFacts, mapHealth, mapKpis, mapUnanswered, rangeSubtitle, timeAgo, uploadHref } from "./mappers";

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
    expect(q.delta).toBe("+12% on the 30 days before");
    expect(mapKpis({ ...overview(totals(), totals({ questions: 0, groundedPercent: null })), range: "30d" })[1].delta).toBe(
      "No data the 30 days before",
    );
    expect(g.value).toBe("91.6%");
  });

  it("builds eight cells with deltas and weekday labels from the data", () => {
    const [q, g, n, m, p95, e, down, kw] = mapKpis(overview());
    expect(q).toMatchObject({ label: "Questions", value: "214", delta: "+12% on the 7 days before", startLabel: "Fri", endLabel: "Thu" });
    expect(g).toMatchObject({ label: "Answered with citations", value: "91.6%", delta: "+0.8 pts" });
    expect(n).toMatchObject({ label: "No evidence", value: "18", delta: "8.4% of questions" });
    expect(m).toMatchObject({ label: "Median answer", value: "2.4 s", delta: "−0.2 s" });
    expect(p95).toMatchObject({ label: "p95 answer", value: "6.1 s", delta: "No change" });
    expect(e).toMatchObject({ label: "Errors", value: "1.9%", delta: "4 of 214 questions" });
    expect(down).toMatchObject({ label: "Thumbs down", value: "12.0%", delta: "3 of 25 rated" });
    expect(kw).toMatchObject({ label: "Keyword-only search", value: "5.0%", delta: "10 of 200 searches" });
    expect(q.points).toHaveLength(7);
    expect(e.points).toHaveLength(7);
  });
  it("handles a window with no questions, latency, ratings or searches", () => {
    const empty = totals({
      questions: 0, grounded: 0, groundedPercent: null, noEvidence: 0, medianLatencyMs: null, latencySamples: 0,
      p95LatencyMs: null, errors: 0, rated: 0, thumbsDown: 0, retrievals: 0, keywordOnly: 0,
    });
    const [q, g, n, m, p95, e, down, kw] = mapKpis(overview(empty, empty));
    expect(q.delta).toBe("No questions the 7 days before");
    expect(g).toMatchObject({ value: "-", delta: "No data the 7 days before" });
    expect(n.delta).toBe("No questions");
    expect(m).toMatchObject({ value: "-", delta: "No data the 7 days before" });
    expect(p95.value).toBe("-");
    expect(e).toMatchObject({ value: "-", delta: "No questions yet" });
    expect(down).toMatchObject({ value: "-", delta: "No ratings yet" });
    expect(kw).toMatchObject({ value: "-", delta: "No searches yet" });
  });
  it("shows no change when the median did not move", () => {
    const [, , , m] = mapKpis(overview(totals(), totals()));
    expect(m.delta).toBe("No change");
  });
  it("drops days without a value from the percent and latency sparklines", () => {
    const o = overview();
    o.daily = o.daily.map((d, i) => (i === 2 ? { ...d, groundedPercent: null, medianLatencyMs: null } : d));
    const [, g, , m] = mapKpis(o);
    expect(g.points).toHaveLength(6);
    expect(m.points).toHaveLength(6);
  });
});

describe("mapUnanswered", () => {
  const now = Date.UTC(2026, 9, 8, 12);
  const q = (over: Partial<UnansweredQuestion> = {}): UnansweredQuestion => ({
    question: "Is there parking?", asks: 3, lastAskedAt: now - 3600_000, requests: 1, likelyDepartment: "HR", ...over,
  });
  it("joins the present parts only", () => {
    expect(mapUnanswered([q()], now)[0].meta).toBe("Last asked today · 1 document request · likely HR");
    expect(mapUnanswered([q({ requests: 0, likelyDepartment: undefined })], now)[0].meta).toBe("Last asked today");
    expect(mapUnanswered([q({ requests: 2, lastAskedAt: now - 3 * 86_400_000 })], now)[0].meta).toBe("Last asked 3 days ago · 2 document requests · likely HR");
    expect(mapUnanswered([q({ lastAskedAt: now - 86_400_000 })], now)[0].meta).toContain("yesterday");
  });
  it("keeps ask counts", () => {
    expect(mapUnanswered([q()], now)[0]).toMatchObject({ question: "Is there parking?", asks: 3 });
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
    expect(rows[6]).toMatchObject({ name: "Index", detail: "Building a draft" });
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
      latest: { passed: 9, total: 10, expectedCited: 6, expectedSources: 7, finishedAt: 2000 },
    });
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
