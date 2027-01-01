"use client";

import { mapFeedbackFilters, mapFilters, mapRows, mapTrace } from "@/app/(app)/admin/activity/mappers";
import { mapChanges } from "@/app/(app)/admin/activity/changes";
import { mapEvalsSummary, mapHealth, mapKpis, mapToFixSummary } from "@/app/(app)/admin/overview/mappers";
import { connectorRows } from "@/app/(app)/admin/overview/connector-rows";
import { mapRecentAnswers, mapStatus } from "@/app/(app)/admin/overview/status-mapper";
import { ActivityEmpty } from "@/components/admin/activity/activity-empty";
import { ActivityError } from "@/components/admin/activity/activity-error";
import { ActivityFilters } from "@/components/admin/activity/activity-filters";
import { ActivitySummary } from "@/components/admin/activity/activity-summary";
import { ActivityTable } from "@/components/admin/activity/activity-table";
import { ChangesTable } from "@/components/admin/activity/changes-table";
import { TraceTimeline } from "@/components/admin/activity/trace-timeline";
import { AnswerForm, answerDraftFrom } from "@/components/admin/to-fix/answer-dialog";
import { ToFixWorkspace } from "@/components/admin/to-fix/to-fix-workspace";
import { FixedForm } from "@/components/admin/to-fix/fixed-dialog";
import { FixForm, fixDraftFrom } from "@/components/admin/to-fix/fix-dialog";
import { ConflictForm } from "@/components/admin/to-fix/conflict-dialog";
import { DraftCheckNotice } from "@/components/admin/sources/draft-check";
import type { ConflictCheck, DraftAnswerResponse, RecentChangesResponse, SuggestFixResponse, ToFixConflict, ToFixItem } from "@/lib/contracts/to-fix";
import { Dialog as DialogRoot } from "@/components/ui/dialog";
import { DIALOG_PANEL } from "@/ui/dialog";
import { mapToFix } from "@/app/(app)/admin/to-fix/mappers";
import { OverviewView } from "@/components/admin/overview/overview-view";
import { StatusPanel } from "@/components/admin/overview/status-panel";
import { MODELS } from "@/lib/models/models";
import type { AdminChange } from "@/lib/contracts/admin-changes";
import type { DriveFolderStatus } from "@/lib/contracts/drive-connector";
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
  { service: "openrouter", status: "ok", detail: "last_call_ok", at: NOW - 2 * 3_600_000 },
];
const folder = (lastSync: DriveFolderStatus["lastSync"]): DriveFolderStatus => ({
  id: "hr", name: "HR policies", url: "https://drive.google.com/drive/folders/hr", state: "connected", readers: { kind: "everyone" },
  autoPublish: { on: false, by: null, stopped: false, held: false }, revision: 1, documents: 12, waiting: false, unsynced: false,
  failingSince: lastSync?.status === "failed" ? lastSync.finishedAt : null, unpublishedSince: null,
  rereadsWaiting: 0, nextCheckAt: null, lastSync, lastChange: null, issues: [],
});
const SYNCED = folder({ status: "no_changes", startedAt: NOW - 2 * 3_600_000, finishedAt: NOW - 2 * 3_600_000, error: null });
const SYNC_FAILED = folder({ status: "failed", startedAt: NOW - 5 * 60_000, finishedAt: NOW - 5 * 60_000, error: "Google Drive didn't answer." });

function run(id: string, passed: number, finishedAt: number): EvalRunListItem {
  return {
    id,
    status: "completed",
    startedAt: finishedAt - 60_000,
    finishedAt,
    startedBy: "Jordan Ellis",
    total: 99,
    done: 99,
    scored: 99,
    passed,
    unchecked: 0,
    expectedSources: 88,
    expectedCited: passed - 11,
    medianLatencyMs: 2400,
    answerModel: null,
    corpusGenerationId: GENERATION,
    promptVersion: null,
    retrievalConfigVersion: null,
    previousId: null,
  };
}

function system(drive: DriveFolderStatus) {
  const rows = mapHealth({ services: HEALTHY, checkedAt: NOW });
  return ok([...rows, ...connectorRows({ drive: { shareAddress: null, folders: [drive] }, github: null }, rows, NOW)]);
}
const EVALS = ok(mapEvalsSummary([{ ...run("eval-b", 96, NOW - DAY), previousId: "eval-a" }, run("eval-a", 95, NOW - 4 * DAY)]));
const QUIET_WEEK = ok(mapRecentAnswers({ daily: WEEK.map((day) => ({ ...day, errors: 0 })) }));

export function OverviewSamples() {
  return (
    <div className="flex flex-col gap-10">
      <OverviewView
        evals={EVALS}
        kpis={ok(mapKpis(OVERVIEW))}
        status={mapStatus(system(SYNC_FAILED), ok(mapRecentAnswers({ daily: WEEK })), EVALS, ok(mapToFixSummary({ questions: 6, documents: 3, conflicts: 0 })))}
        system={system(SYNC_FAILED)}
        tokens={ok({
          rows: [
            { id: "m", name: "DeepSeek V4.1 Flash", detail: "1.2M in · 41.2K out · $0.29" },
            { id: "today", name: "Today", detail: "18.4K in · 950 out · under $0.01" },
          ],
          note: "1 answer has no recorded usage. Costs are for answers only. OpenRouter shows the whole bill.",
        })}
        toFix={ok(mapToFixSummary({ questions: 6, documents: 3, conflicts: 0 }))}
      />
      <StatusPanel status={mapStatus(system(SYNCED), QUIET_WEEK, EVALS, ok(mapToFixSummary({ questions: 0, documents: 0, conflicts: 0 })))} system={system(SYNCED)} />
    </div>
  );
}

const TO_FIX: ToFixItem[] = [
  {
    kind: "question", id: "q-1", wordings: ["What's the company match on our 401(k)?"], askedAfter: [], people: 6, noAnswer: 6,
    withFile: 0, requestIds: ["dr-1", "dr-2"], votes: [], lastAt: NOW - 3_600_000, document: null, rewritten: false, waiting: false, answeredSince: false,
  },
  {
    kind: "question", id: "q-2", wordings: ["And in Dublin?"], askedAfter: ["What's the daily meal limit when I travel?"], people: 4, noAnswer: 0,
    withFile: 0, requestIds: [], votes: [{ reason: "outdated", people: 3 }, { reason: null, people: 1 }], lastAt: NOW - DAY,
    document: { id: "d-1", title: "Travel and Expenses Policy", fileName: "travel.md", synced: false, inDraft: false }, rewritten: false, waiting: false, answeredSince: false,
  },
  {
    kind: "overdue", id: "d-2", reviewBy: "2026-09-01", people: 3,
    document: { id: "d-2", title: "Vendor Security Checklist", fileName: "vendor.md", synced: false, inDraft: false },
  },
  {
    kind: "question", id: "q-4", wordings: ["Can I keep my laptop when I leave?"], askedAfter: [], people: 1, noAnswer: 1,
    withFile: 0, requestIds: ["dr-3"], votes: [], lastAt: NOW - 3 * DAY, document: null, rewritten: false, waiting: false, answeredSince: true,
  },
  {
    kind: "question", id: "q-3", wordings: ["Can contractors join the wellbeing programme?"], askedAfter: [], people: 2, noAnswer: 2,
    withFile: 0, requestIds: [], votes: [], lastAt: NOW - 2 * DAY, document: null, rewritten: false, waiting: true, answeredSince: false,
  },
];

const ANSWER: DraftAnswerResponse = {
  title: "Parental leave for contractors",
  body: "Contractors get [Fill in: whether contractors get parental leave].\n\nEmployees can take 16 weeks of paid parental leave after 6 months of service [1]. Contractors are engaged through a statement of work, which sets their time off [2].",
  sources: [
    {
      documentId: "d-leave",
      title: "Parental Leave Policy",
      section: "Eligibility",
      text: "Regular employees with at least 6 months of service can take 16 weeks of paid parental leave.",
      readers: { kind: "everyone", names: [] },
    },
    {
      documentId: "d-contractors",
      title: "Contractor Engagement Guide",
      section: "Time off",
      text: "A contractor's statement of work sets their hours and time off. Brightwell's leave policies don't apply unless it says so.",
      readers: { kind: "departments", names: ["hr"] },
    },
  ],
  restricted: [{ title: "Contractor Engagement Guide", readers: { kind: "departments", names: ["hr"] } }],
  askers: [
    { roles: ["standard"], departments: ["hr"] },
    { roles: ["standard"], departments: ["engineering"] },
    { roles: ["standard"], departments: ["support"] },
  ],
};

const ADDED = { ok: true as const, data: { ok: true as const, generationId: "g-1", documentId: "upl-1" } };

const FIX: SuggestFixResponse = {
  document: { id: "d-travel", title: "Travel and Expenses Policy", fileName: "travel-and-expenses.pdf" },
  version: "v1",
  route: "upload",
  section: "Meals",
  before: "The daily meal limit is $60 in every office.",
  at: 120,
  after: "The daily meal limit is $75 in Denver and Toronto and [Fill in: Dublin limit] in Dublin.",
  sources: [
    {
      documentId: "d-rates",
      title: "2027 Travel Rates",
      section: "Meals",
      text: "From 1 January 2027 the daily meal limit in Denver and Toronto is $75.",
      readers: { kind: "everyone", names: [] },
    },
  ],
  tooWide: [],
};

const CHANGED: RecentChangesResponse = {
  people: 4,
  changes: [
    { fileId: "uf-1", documentId: "d-1", title: "Travel and Expenses Policy", fileName: "travel.pdf", liveAt: null, readable: 4 },
    { fileId: "uf-2", documentId: "d-3", title: "Dublin Office Guide", fileName: "dublin.md", liveAt: NOW - DAY, readable: 1 },
    { fileId: "uf-3", documentId: "d-4", title: "Finance Close Calendar", fileName: "close.xlsx", liveAt: NOW - 2 * DAY, readable: 0 },
  ],
};

const clashing = (id: string, title: string, section: string, text: string, words: string, inDraft = false): ToFixConflict["a"] => ({
  document: { id, title, fileName: `${id}.md`, synced: false, inDraft },
  effectiveDate: inDraft ? "2027-01-01" : "2025-06-01",
  section,
  text,
  start: text.indexOf(words),
  end: text.indexOf(words) + words.length,
});

const CONFLICT: ToFixConflict = {
  kind: "conflict",
  id: "cf-1",
  difference: "Laptops are replaced after 3 or 4 years",
  a: clashing("d-it", "IT Equipment Handbook", "Replacement", "Every laptop is replaced after 3 years. Ask IT for a loan unit while yours is set up.", "replaced after 3 years"),
  b: clashing("d-budget", "Budget Policy 2027", "Equipment", "Finance plans to replace laptops after 4 years. Phones are leased.", "replace laptops after 4 years", true),
  people: 0,
  foundAt: NOW,
};
const check = (status: ConflictCheck["status"], partial = false): ConflictCheck => ({ status, at: NOW, partial });

/** What comparing a draft says in each state, under the draft on Sources. */
export function DraftCheckSamples() {
  return (
    <div className="flex flex-col gap-6">
      <DraftCheckNotice onOpen={noop} onRetry={noop} result={{ check: check("running"), conflicts: [] }} />
      <DraftCheckNotice onOpen={noop} onRetry={noop} result={{ check: check("done"), conflicts: [CONFLICT] }} />
      <DraftCheckNotice onOpen={noop} onRetry={noop} result={{ check: check("done", true), conflicts: [] }} />
      <DraftCheckNotice onOpen={noop} onRetry={noop} result="failed" />
    </div>
  );
}

/** The writing windows' insides stand still here, in a closed dialog's context for their Cancel button. */
export function ToFixSamples() {
  const actions = {
    closeQuestion: async () => ({ ok: true as const, data: { closed: true } }),
    stillCorrect: async () => ({ ok: true as const, data: { ok: true as const, generationId: "g-1", actionId: "da-1" } }),
    draftAnswer: async () => ({ ok: true as const, data: ANSWER }),
    addAnswer: async () => ADDED,
    suggestFix: async () => ({ ok: true as const, data: FIX }),
    addFix: async () => ADDED,
    replaceDocument: async () => ({ ok: true as const, data: { ...ADDED.data, batchId: "ub-1", fileId: "uf-1" } }),
    putFile: async () => ({ ok: true as const }),
    notAConflict: async () => ({ ok: true as const, data: { ok: true as const } }),
    recentChanges: async () => ({ ok: true as const, data: CHANGED }),
    markFixed: async () => ({ ok: true as const, data: { ok: true as const, live: false } }),
  };
  const view = mapToFix({ generatedAt: NOW, items: TO_FIX, draftOpen: true, canAct: true, check: null });
  return (
    <div className="flex flex-col gap-10">
      <ToFixWorkspace actions={actions} view={view} />
      <ToFixWorkspace actions={actions} view={{ ...view, rows: [], waiting: [] }} />
      <DialogRoot>
        <div className={`${DIALOG_PANEL} max-w-4xl pt-5`}>
          <AnswerForm
            busy={false}
            draft={{ ...answerDraftFrom(ANSWER, ""), dates: { effectiveDate: "2026-12-23", reviewBy: "2027-12-23" }, readers: { scope: "everyone", groups: [] } }}
            error={null}
            onChange={noop}
            onRetry={noop}
            onSave={noop}
          />
        </div>
      </DialogRoot>
      <DialogRoot>
        <div className={`${DIALOG_PANEL} max-w-4xl pt-5`}>
          <FixForm busy={false} draft={fixDraftFrom(FIX)} error={null} onChange={noop} onSave={noop} onUpload={noop} />
        </div>
      </DialogRoot>
      <DialogRoot>
        <div className={`${DIALOG_PANEL} max-w-4xl pt-5`}>
          <ConflictForm busy={false} conflict={CONFLICT} error={null} onFix={noop} onNotAConflict={noop} />
        </div>
      </DialogRoot>
      <DialogRoot>
        <div className={`${DIALOG_PANEL} max-w-lg pt-5`}>
          <FixedForm busy={false} documentId="d-1" error={null} found={CHANGED} onSave={noop} />
        </div>
      </DialogRoot>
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
  { seq: 2, step: "retrieve", detail: { mode: "hybrid", generation: "g-c305cf57", shared: 148, candidates: 12, searches: 1 }, durationMs: 1320 },
  { seq: 3, step: "rerank", detail: { floor: 0.05, score1: 0.91, score2: 0.74 }, durationMs: null },
  { seq: 4, step: "generate", detail: { model: MODELS.answer.id, provider: "DeepInfra", citations: 1, toolProposals: 1 }, durationMs: 1080 },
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
        <ActivitySummary feedback="any" filters={FILTERS} toFix={6} value="all" />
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
