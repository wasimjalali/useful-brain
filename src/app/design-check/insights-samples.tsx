"use client";

import { mapFeedbackFilters, mapFilters, mapRows, mapTrace } from "@/app/(app)/admin/activity/mappers";
import { mapChanges } from "@/app/(app)/admin/activity/changes";
import { mapEvalsSummary, mapFacts, mapHealth, mapKpis, mapOpenRequests, mapUnanswered } from "@/app/(app)/admin/overview/mappers";
import { mapRecentAnswers, mapStatus } from "@/app/(app)/admin/overview/status-mapper";
import { ActivityEmpty } from "@/components/admin/activity/activity-empty";
import { ActivityError } from "@/components/admin/activity/activity-error";
import { ActivityFilters } from "@/components/admin/activity/activity-filters";
import { ActivitySummary } from "@/components/admin/activity/activity-summary";
import { ActivityTable } from "@/components/admin/activity/activity-table";
import { ChangesTable } from "@/components/admin/activity/changes-table";
import { TraceTimeline } from "@/components/admin/activity/trace-timeline";
import { OverviewView } from "@/components/admin/overview/overview-view";
import { StatusPanel } from "@/components/admin/overview/status-panel";
import type { AdminChange } from "@/lib/contracts/admin-changes";
import type {
  ActivityRow,
  EvalRunListItem,
  HealthRow,
  OverviewDay,
  OverviewResponse,
  OverviewTotals,
  TurnStep,
} from "@/lib/contracts/admin-metrics";

// Overview and Activity with a week of use, which the demo doesn't have. Like the Evals samples, these go through the
// pages' own mappers from Brain's wire shapes, so the words here are the words an admin reads.

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 21, 12);
const GENERATION = "g-c305cf57-1111-4222-8333-444455556666";
const noop = () => {};
const ok = <T,>(data: T) => ({ ok: true as const, data });

function totals(questions: number, over: Partial<OverviewTotals> = {}): OverviewTotals {
  const noEvidence = Math.round(questions * 0.08);
  return {
    questions,
    grounded: questions - noEvidence,
    groundedPercent: questions === 0 ? null : 92,
    noEvidence,
    medianLatencyMs: questions === 0 ? null : 2400,
    latencySamples: questions,
    p95LatencyMs: questions === 0 ? null : 6100,
    errors: 0,
    rated: 0,
    thumbsDown: 0,
    retrievals: questions,
    keywordOnly: 0,
    ...over,
  };
}

// Saturday had no questions, so it's a gap in every chart.
const WEEK: OverviewDay[] = [
  { day: "2026-12-15", ...totals(31, { groundedPercent: 90.3, medianLatencyMs: 2900 }) },
  { day: "2026-12-16", ...totals(44, { groundedPercent: 93.2, medianLatencyMs: 2600 }) },
  { day: "2026-12-17", ...totals(38, { groundedPercent: 89.5, medianLatencyMs: 2700 }) },
  { day: "2026-12-18", ...totals(52, { groundedPercent: 94.2, medianLatencyMs: 2300, errors: 2 }) },
  { day: "2026-12-19", ...totals(0) },
  { day: "2026-12-20", ...totals(12, { groundedPercent: 91.7, medianLatencyMs: 2200 }) },
  { day: "2026-12-21", ...totals(35, { groundedPercent: 91.4, medianLatencyMs: 2100 }) },
];

const OVERVIEW: OverviewResponse = {
  range: "7d",
  generatedAt: NOW,
  current: totals(212, { groundedPercent: 91.9, errors: 2, rated: 25, thumbsDown: 3, keywordOnly: 10 }),
  previous: totals(189, { groundedPercent: 90.8, medianLatencyMs: 2600 }),
  daily: WEEK,
};

const HEALTHY: HealthRow[] = [
  { service: "corpus_db", status: "ok", detail: "ok" },
  { service: "vector_index", status: "ok", detail: "synced", generationId: GENERATION },
  { service: "index", status: "ok", detail: "active", at: NOW - 3 * DAY },
  { service: "connector_sync", status: "ok", detail: "sync_ok", at: NOW - 2 * 3_600_000 },
  { service: "workers_ai", status: "ok", detail: "last_call_ok" },
];
const SYNC_FAILED = HEALTHY.map((row) =>
  row.service === "connector_sync"
    ? { ...row, status: "warning" as const, detail: "sync_failed" as const, at: NOW - 5 * 60_000 }
    : row,
);

function run(id: string, passed: number, finishedAt: number): EvalRunListItem {
  return {
    id,
    status: "completed",
    startedAt: finishedAt - 60_000,
    finishedAt,
    startedBy: "Jordan Ellis",
    total: 10,
    done: 10,
    passed,
    expectedSources: 7,
    expectedCited: passed - 2,
    medianLatencyMs: 2400,
    answerModel: null,
    corpusGenerationId: GENERATION,
    promptVersion: null,
    retrievalConfigVersion: null,
  };
}

const system = (services: HealthRow[]) => ok(mapHealth({ services, checkedAt: NOW }));
const EVALS = ok(mapEvalsSummary([run("eval-b", 9, NOW - DAY), run("eval-a", 8, NOW - 4 * DAY)]));
const QUIET_WEEK = ok(mapRecentAnswers(WEEK.map((day) => ({ ...day, errors: 0 }))));

const UNANSWERED = [
  { question: "Can contractors take parental leave?", asks: 6, lastAskedAt: NOW - 3_600_000, requests: 2, likelyDepartment: "hr" },
  { question: "What is the per diem for travel to Lagos, and does it change when the client pays for the hotel?", asks: 3, lastAskedAt: NOW - DAY, requests: 0, likelyDepartment: "finance" },
  { question: "Who approves a second monitor?", asks: 2, lastAskedAt: NOW - 2 * DAY, requests: 1 },
  { question: "Is there parking at the Toronto office?", asks: 1, lastAskedAt: NOW - 3 * DAY, requests: 0 },
];

const REQUESTS = {
  generatedAt: NOW,
  groups: [
    { ids: ["dr-1", "dr-2"], wordings: ["Can contractors take parental leave?"], askedAfter: [], lastAskedAt: NOW - 3_600_000 },
    { ids: ["dr-3"], wordings: ["And for Toronto?"], askedAfter: ["Is there parking at the Dublin office?"], lastAskedAt: NOW - 40 * DAY },
  ],
  draftOpen: true,
  canResolve: true,
};

export function OverviewSamples() {
  return (
    <div className="flex flex-col gap-10">
      <OverviewView
        days={7}
        evals={EVALS}
        facts={ok(
          mapFacts({
            active: { id: GENERATION, promotedAt: NOW - 3 * DAY, documents: 91, chunks: 988, retrieval: "hybrid" },
          }),
        )}
        kpis={ok(mapKpis(OVERVIEW))}
        requests={ok(mapOpenRequests(REQUESTS))}
        status={mapStatus(system(SYNC_FAILED), ok(mapRecentAnswers(WEEK)), EVALS)}
        system={system(SYNC_FAILED)}
        tokens={ok({
          rows: [
            { id: "m", name: "DeepSeek V4.1 Flash", detail: "1.2M in · 41.2K out" },
            { id: "today", name: "Today", detail: "18.4K in · 950 out" },
          ],
          note: "1 answer has no recorded usage.",
        })}
        unanswered={ok(mapUnanswered(UNANSWERED, NOW))}
      />
      <StatusPanel status={mapStatus(system(HEALTHY), QUIET_WEEK, EVALS)} system={system(HEALTHY)} />
    </div>
  );
}

const ROWS: ActivityRow[] = [
  { messageId: "a1", createdAt: NOW - 40 * 60_000, person: "Maya Chen", question: "How much parental leave do I get, and when am I eligible?", outcome: "answered", sources: 2, latencyMs: 1800, feedback: "up", feedbackReason: null },
  { messageId: "a2", createdAt: NOW - 70 * 60_000, person: "Priya Raman", question: "Can contractors take parental leave?", outcome: "no_evidence", sources: 0, latencyMs: 640, feedback: "down", feedbackReason: null },
  { messageId: "a3", createdAt: NOW - 95 * 60_000, person: "Jordan Ellis", question: "Create a ticket for the laptop return", outcome: "denied", sources: 1, latencyMs: 2400, feedback: null, feedbackReason: null },
  { messageId: "a4", createdAt: NOW - DAY, person: "Sam Okafor", question: "What is the refund window for an annual plan that was upgraded halfway through the year?", outcome: "error", sources: 0, latencyMs: 30_200, feedback: null, feedbackReason: null },
  { messageId: "a5", createdAt: NOW - DAY - 9 * 60_000, person: "Maya Chen", question: "Who approves travel over 5,000 dollars?", outcome: "answered", sources: 1, latencyMs: 2100, feedback: null, feedbackReason: null },
  { messageId: "a6", createdAt: NOW - DAY - 50 * 60_000, person: "Alex Moreau", question: "What does the security policy say about USB drives?", outcome: "invalid_citation", sources: 3, latencyMs: 3300, feedback: null, feedbackReason: null },
];

const FILTERS = mapFilters(212, {
  answered: 189,
  no_evidence: 16,
  invalid_citation: 1,
  must_retrieve: 0,
  approved: 2,
  denied: 1,
  expired: 1,
  error: 2,
});

// A ticket turn: the proposal and its approval nest under Write answer, which opens because it has them.
const STEPS: TurnStep[] = [
  { seq: 1, step: "rewrite", detail: { queryTokens: 9 }, durationMs: null },
  { seq: 2, step: "retrieve", detail: { mode: "hybrid", generation: "g-c305cf57", readable: 148, candidates: 12, searches: 1 }, durationMs: 1320 },
  { seq: 3, step: "rerank", detail: { floor: 0.05, chunk1: "c-1", score1: 0.91, chunk2: "c-2", score2: 0.74 }, durationMs: null },
  { seq: 4, step: "generate", detail: { model: "@cf/deepseek-ai/deepseek-v4.1-flash-1017", citations: 1, toolProposals: 1 }, durationMs: 1080 },
  { seq: 5, step: "tool_call", detail: { tool: "create_ticket" }, durationMs: null },
  { seq: 6, step: "approval", detail: { state: "pending" }, durationMs: null },
  { seq: 7, step: "result", detail: { answerType: "grounded" }, durationMs: null },
];

const CHANGES: AdminChange[] = [
  { id: "c1", at: NOW - 35 * 60_000, actor: "Jordan Ellis", action: "person.role", target: "Priya Raman", details: { role: "admin" } },
  { id: "c2", at: NOW - 80 * 60_000, actor: "Jordan Ellis", action: "generation.auto_promote", target: null, details: { folder: "HR policies", draft: { total: 6, added: 4, changed: 1, removed: 1, names: ["Parental Leave Policy", "Travel and Expenses", "Remote Work"] } } },
  { id: "c3", at: NOW - DAY, actor: "Maya Chen", action: "document.readers", target: null, details: { readers: { kind: "departments", names: ["hr", "legal"] } } },
  { id: "c4", at: NOW - DAY - 20 * 60_000, actor: "Maya Chen", action: "connector.revoke", target: "Support desk", details: {} },
];

export function ActivitySamples() {
  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-4">
        <ActivitySummary feedback="any" filters={FILTERS} value="all" />
        <ActivityFilters
          feedback="any"
          feedbackFilters={mapFeedbackFilters({ up: 22, down: 3, wrong: 0, outdated: 0, incomplete: 0, missing_source: 0 })}
          filters={FILTERS}
          onChange={noop}
          onFeedbackChange={noop}
          value="all"
        />
        <ActivityTable hasMore loadTrace={noop} onLoadMore={noop} rows={mapRows(ROWS)} traces={{}} />
      </div>
      <div className="rounded-card bg-fill px-4 py-3.5">
        <TraceTimeline steps={mapTrace(STEPS)} total="2.4 s" />
      </div>
      <ChangesTable rows={mapChanges({ changes: CHANGES, people: [], nextCursor: null }).rows} />
      <ActivityEmpty message="No denied actions in the last 7 days" onShowAll={noop} />
      <ActivityError onRetry={noop} />
    </div>
  );
}
