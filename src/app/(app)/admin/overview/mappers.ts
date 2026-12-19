import { departmentLabel, shortGenerationId } from "@/lib/labels";
import type {
  EvalsSummaryView,
  FactView,
  KpiView,
  SystemRowView,
  UnansweredView,
} from "@/lib/contracts/admin-insights-view";
import type {
  AdminRange,
  EvalRunListItem,
  HealthDetailCode,
  HealthResponse,
  HealthService,
  OverviewDay,
  OverviewResponse,
  OverviewTotals,
  UnansweredQuestion,
} from "@/lib/contracts/admin-metrics";
import { ADMIN_RANGE_DAYS, STALE_AUDIT_MS } from "@/lib/contracts/admin-metrics";
import type { SourcesResponse } from "@/lib/contracts/sources";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MINUS = "−";
const DOT = " · ";
const DAY_MS = 86_400_000;

function parseDay(day: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function rangeSubtitle(daily: OverviewDay[], range: AdminRange = "7d"): string {
  if (daily.length === 0) throw new Error("overview has no daily points");
  const first = parseDay(daily[0].day);
  const last = parseDay(daily[daily.length - 1].day);
  const from = `${first.getUTCDate()}${first.getUTCMonth() === last.getUTCMonth() ? "" : ` ${MONTHS[first.getUTCMonth()]}`}`;
  return `Last ${ADMIN_RANGE_DAYS[range]} days${DOT}${from} to ${last.getUTCDate()} ${MONTHS[last.getUTCMonth()]} ${last.getUTCFullYear()}`;
}

const signed = (n: number, text: string) => `${n < 0 ? MINUS : "+"}${text}`;

/** Share of `part` in `whole` as a percent with one decimal, or null when there's nothing to share. */
function rate(part: number, whole: number): number | null {
  return whole === 0 ? null : Math.round((part / whole) * 1000) / 10;
}

/** A rate's change in points on the window before, or why there's none. */
function pointsDelta(current: number | null, previous: number | null, before: string): string {
  if (current === null || previous === null) return `No data ${before}`;
  const diff = Math.round((current - previous) * 10) / 10;
  return diff === 0 ? "No change" : `${signed(diff, Math.abs(diff).toFixed(1))} pts`;
}

function secondsDelta(current: number | null, previous: number | null, before: string): string {
  if (current === null || previous === null) return `No data ${before}`;
  const diff = Math.round((current - previous) / 100) / 10;
  return diff === 0 ? "No change" : `${signed(diff, Math.abs(diff).toFixed(1))} s`;
}

const seconds = (ms: number | null) => (ms === null ? "-" : `${(ms / 1000).toFixed(1)} s`);
const percent = (value: number | null) => (value === null ? "-" : `${value.toFixed(1)}%`);

/** "3 of 250 questions", or `none` when nothing was counted. */
function ofTotal(part: number, whole: number, noun: string, none: string): string {
  return whole === 0 ? none : `${part} of ${whole} ${noun}`;
}

export function mapKpis(o: OverviewResponse): KpiView[] {
  const { current: c, previous: p, daily } = o;
  const days = ADMIN_RANGE_DAYS[o.range];
  const before = `the ${days} days before`;
  // A week's ends read as weekdays; a month's as dates.
  const endName = (day: string) => {
    const date = parseDay(day);
    return days <= 7 ? WEEKDAYS[date.getUTCDay()] : `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
  };
  const startLabel = endName(daily[0].day);
  const endLabel = endName(daily[daily.length - 1].day);
  const ends = { startLabel, endLabel };
  const series = (pick: (d: OverviewDay) => number | null) =>
    daily.map(pick).filter((v): v is number => v !== null);
  const errorRate = (t: OverviewTotals) => rate(t.errors, t.questions);
  const downRate = (t: OverviewTotals) => rate(t.thumbsDown, t.rated);
  const keywordRate = (t: OverviewTotals) => rate(t.keywordOnly, t.retrievals);

  const questionsDelta =
    p.questions === 0
      ? `No questions ${before}`
      : `${signed(c.questions - p.questions, `${Math.abs(Math.round(((c.questions - p.questions) / p.questions) * 100))}%`)} on ${before}`;

  return [
    {
      id: "questions",
      label: "Questions",
      value: String(c.questions),
      delta: questionsDelta,
      points: series((d) => d.questions),
      ...ends,
    },
    {
      id: "grounded",
      label: "Answered with citations",
      value: percent(c.groundedPercent),
      delta: pointsDelta(c.groundedPercent, p.groundedPercent, before),
      points: series((d) => d.groundedPercent),
      ...ends,
    },
    {
      id: "no-evidence",
      label: "No evidence",
      value: String(c.noEvidence),
      delta: c.questions === 0 ? "No questions" : `${((c.noEvidence / c.questions) * 100).toFixed(1)}% of questions`,
      points: series((d) => d.noEvidence),
      ...ends,
    },
    {
      id: "median",
      label: "Median answer",
      value: seconds(c.medianLatencyMs),
      delta: secondsDelta(c.medianLatencyMs, p.medianLatencyMs, before),
      points: series((d) => d.medianLatencyMs),
      ...ends,
    },
    {
      id: "p95",
      label: "p95 answer",
      value: seconds(c.p95LatencyMs),
      delta: secondsDelta(c.p95LatencyMs, p.p95LatencyMs, before),
      points: series((d) => d.p95LatencyMs),
      ...ends,
    },
    {
      id: "errors",
      label: "Errors",
      value: percent(errorRate(c)),
      delta: ofTotal(c.errors, c.questions, "questions", "No questions yet"),
      points: series(errorRate),
      ...ends,
    },
    {
      id: "thumbs-down",
      label: "Thumbs down",
      value: percent(downRate(c)),
      delta: ofTotal(c.thumbsDown, c.rated, "rated", "No ratings yet"),
      points: series(downRate),
      ...ends,
    },
    {
      id: "keyword-only",
      label: "Keyword-only search",
      value: percent(keywordRate(c)),
      delta: ofTotal(c.keywordOnly, c.retrievals, "searches", "No searches yet"),
      points: series(keywordRate),
      ...ends,
    },
  ];
}

function lastAsked(at: number, now: number): string {
  const days = Math.floor((now - at) / DAY_MS);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  return `${days} days ago`;
}

/** Sources with the upload dialog open, carrying the question the document should answer. */
export function uploadHref(question?: string): string {
  const query = new URLSearchParams({ upload: "1" });
  if (question) query.set("question", question);
  return `/admin/sources?${query.toString()}`;
}

export function mapUnanswered(items: UnansweredQuestion[], now: number): UnansweredView[] {
  return items.map((u) => {
    const parts = [`Last asked ${lastAsked(u.lastAskedAt, now)}`];
    if (u.requests > 0) parts.push(`${u.requests} document request${u.requests === 1 ? "" : "s"}`);
    if (u.likelyDepartment) parts.push(`likely ${departmentLabel(u.likelyDepartment)}`);
    return { id: u.question, question: u.question, meta: parts.join(DOT), asks: u.asks };
  });
}

const SERVICE_NAME: Record<HealthService, string> = {
  corpus_db: "Corpus database",
  vector_index: "Vector index",
  index: "Index",
  connector_sync: "Connector sync",
  workers_ai: "Workers AI",
  ai_gateway: "AI Gateway (Gemini)",
};

const DETAIL_COPY: Record<HealthDetailCode, string> = {
  ok: "Healthy",
  unreachable: "Unreachable",
  synced: "Synced",
  no_active_generation: "No active generation",
  no_audit: "Not audited yet",
  audit_partial: "Audit incomplete",
  audit_unsupported: "Audit unavailable",
  drift: "Out of sync",
  stale_audit: `Last audit over ${Math.round(STALE_AUDIT_MS / DAY_MS)} days ago`,
  no_calls_yet: "No calls yet",
  last_call_ok: "Healthy",
  last_call_failed: "Last call failed",
  timeout: "Last call timed out",
  rate_limited: "Rate limited",
  active: "Updated",
  draft_failed: "A newer draft failed",
  draft_in_progress: "Building a draft",
  sync_ok: "Synced",
  sync_running: "Syncing",
  sync_failed: "Last sync failed",
};

/** Codes whose copy ends with how long ago the row's evidence happened. */
const AGED = new Set<HealthDetailCode>(["active", "sync_ok", "draft_failed", "sync_failed"]);

export function timeAgo(at: number, now: number): string {
  const minutes = Math.max(0, Math.floor((now - at) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  const days = Math.floor(hours / 24);
  return `${days} ${days === 1 ? "day" : "days"} ago`;
}

export function mapHealth(health: HealthResponse): SystemRowView[] {
  return health.services.map((r) => {
    const synced = r.detail === "synced";
    let detail = synced && r.generationId ? `Synced to ${shortGenerationId(r.generationId)}` : DETAIL_COPY[r.detail];
    if (AGED.has(r.detail) && r.at !== undefined) detail = `${detail} ${timeAgo(r.at, health.checkedAt)}`;
    return {
      id: `${r.service}-${r.detail}`,
      name: SERVICE_NAME[r.service],
      status: r.status,
      detail,
      mono: synced && Boolean(r.generationId),
      ...(synced && r.generationId ? { title: r.generationId } : {}),
    };
  });
}

/** The Evals card: the newest completed run, and whether one is running now. */
export function mapEvalsSummary(runs: EvalRunListItem[]): EvalsSummaryView {
  const latest = runs.find((run) => run.status === "completed");
  return {
    running: runs.some((run) => run.status === "running"),
    latest: latest
      ? {
          passed: latest.passed,
          total: latest.total,
          expectedCited: latest.expectedCited,
          expectedSources: latest.expectedSources,
          finishedAt: latest.finishedAt ?? latest.startedAt,
        }
      : null,
  };
}

/** The knowledge base at a glance: the active generation, its documents and chunks, and how it's searched. */
export function mapFacts(sources: SourcesResponse): FactView[] {
  const active = sources.active;
  if (!active) return [{ label: "Active generation", value: "None yet", live: false }];
  return [
    { label: "Active generation", value: "Live", live: true },
    { label: "Documents", value: active.documents.toLocaleString("en-US") },
    { label: "Chunks", value: active.chunks.toLocaleString("en-US") },
    { label: "Retrieval", value: active.retrieval === "hybrid" ? "Hybrid" : "Keyword" },
  ];
}
