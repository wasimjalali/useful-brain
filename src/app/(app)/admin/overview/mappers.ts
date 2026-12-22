import { activityHref } from "@/app/(app)/admin/activity/mappers";
import { passedDiff } from "@/app/(app)/admin/evals/mappers";
import { MONTHS } from "@/lib/format";
import { departmentLabel, shortGenerationId } from "@/lib/labels";
import type {
  EvalsSummaryView,
  FactView,
  KpiDayView,
  KpiView,
  OpenRequestsView,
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
  UnansweredQuestion,
} from "@/lib/contracts/admin-metrics";
import { ADMIN_RANGE_DAYS, STALE_AUDIT_MS } from "@/lib/contracts/admin-metrics";
import type { OpenRequestsResponse } from "@/lib/contracts/document-requests";
import type { SourcesSummaryResponse } from "@/lib/contracts/sources";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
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

/** A change in words ("0.2 s faster"), so nobody has to work out which sign is good news. */
function change(
  current: number | null,
  previous: number | null,
  { unit, up, down, before }: { unit: string; up: string; down: string; before: string },
): string {
  if (current === null || previous === null) return `No data for ${before}`;
  const diff = Math.round((current - previous) * 10) / 10;
  return diff === 0 ? "No change" : `${Math.abs(diff).toFixed(1)} ${unit} ${diff > 0 ? up : down}`;
}

const inSeconds = (ms: number | null) => (ms === null ? null : ms / 1000);
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

export function mapKpis(o: OverviewResponse): KpiView[] {
  const { current: c, previous: p, daily } = o;
  const before = `the ${ADMIN_RANGE_DAYS[o.range]} days before`;
  const dayName = (day: string) => {
    const date = parseDay(day);
    return `${WEEKDAYS[date.getUTCDay()]} ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
  };
  /** One column a day. A day with nothing to measure keeps its place, so the days stay in step. */
  const days = (pick: (d: OverviewDay) => number | null, say: (value: number) => string, share = false): KpiDayView[] => {
    const largest = Math.max(0, ...daily.map((d) => pick(d) ?? 0));
    return daily.map((d) => {
      const value = pick(d);
      const percent = value === null ? null : share ? value : largest === 0 ? 0 : (value / largest) * 100;
      return { day: d.day, name: dayName(d.day), percent, value: value === null ? "No questions" : say(value) };
    });
  };
  const questions = (n: number) => `${n} ${n === 1 ? "question" : "questions"}`;
  const growth = p.questions === 0 ? 0 : Math.round(((c.questions - p.questions) / p.questions) * 100);

  return [
    {
      id: "questions",
      label: "Questions",
      value: String(c.questions),
      delta:
        p.questions === 0
          ? `No questions in ${before}`
          : growth === 0
            ? `Same as ${before}`
            : `${Math.abs(growth)}% ${growth > 0 ? "more" : "fewer"} than ${before}`,
      note: c.questions === 0 ? null : c.errors === 0 ? "None failed" : `${c.errors} failed`,
      days: days((d) => d.questions, questions),
      share: false,
    },
    {
      id: "grounded",
      label: "Answered with citations",
      value: c.groundedPercent === null ? null : `${c.groundedPercent.toFixed(1)}%`,
      delta: change(c.groundedPercent, p.groundedPercent, { unit: "points", up: "higher", down: "lower", before }),
      note: c.rated === 0 ? null : `${c.thumbsDown} of ${c.rated} rated thumbs down`,
      ...(c.thumbsDown > 0 ? { noteHref: activityHref("all", "down", o.range) } : {}),
      days: days((d) => d.groundedPercent, (v) => `${v.toFixed(1)}% with citations`, true),
      share: true,
    },
    {
      id: "no-evidence",
      label: "No evidence",
      value: String(c.noEvidence),
      delta: c.questions === 0 ? "No questions" : `${((c.noEvidence / c.questions) * 100).toFixed(1)}% of questions`,
      note: c.retrievals === 0 ? null : `${c.keywordOnly} of ${c.retrievals} searches keyword-only`,
      days: days((d) => (d.questions === 0 ? null : d.noEvidence), (v) => `${questions(v)} without evidence`),
      share: false,
    },
    {
      id: "median",
      label: "Median answer",
      value: c.medianLatencyMs === null ? null : seconds(c.medianLatencyMs),
      delta: change(inSeconds(c.medianLatencyMs), inSeconds(p.medianLatencyMs), {
        unit: "s",
        up: "slower",
        down: "faster",
        before,
      }),
      note: c.p95LatencyMs === null ? null : `95% within ${seconds(c.p95LatencyMs)}`,
      days: days((d) => d.medianLatencyMs, (v) => `${seconds(v)} median`),
      share: false,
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
    const parts = [`Asked ${u.asks === 1 ? "once" : `${u.asks} times`}, ${u.asks === 1 ? "" : "last "}${lastAsked(u.lastAskedAt, now)}`];
    if (u.requests > 0) parts.push(`${u.requests} document request${u.requests === 1 ? "" : "s"}`);
    if (u.likelyDepartment) parts.push(`likely ${departmentLabel(u.likelyDepartment)}`);
    return { id: u.question, question: u.question, meta: parts.join(DOT) };
  });
}

export function mapOpenRequests(response: OpenRequestsResponse): OpenRequestsView {
  return {
    draftOpen: response.draftOpen,
    canResolve: response.canResolve,
    items: response.groups.map((group) => {
      const people = group.ids.length;
      const last = lastAsked(group.lastAskedAt, response.generatedAt);
      return {
        requestIds: group.ids,
        question: group.wordings[0],
        wordings: group.wordings,
        askedAfter: group.askedAfter,
        meta: people === 1 ? `1 person asked, ${last}` : `${people} people asked, last ${last}`,
      };
    }),
  };
}

const SERVICE_NAME: Record<HealthService, string> = {
  corpus_db: "Corpus database",
  vector_index: "Vector index",
  index: "Active generation",
  connector_sync: "Connector sync",
  workers_ai: "Workers AI",
  ai_gateway: "AI Gateway (Gemini)",
};

/** Where a problem with a service can be looked into. The rest have no screen of their own. */
const SERVICE_HREF: Partial<Record<HealthService, string>> = {
  vector_index: "/admin/sources",
  index: "/admin/sources",
  connector_sync: "/admin/sources",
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
      ...(SERVICE_HREF[r.service] ? { href: SERVICE_HREF[r.service] } : {}),
    };
  });
}

/** The Evals card: the newest completed run, and whether one is running now. */
export function mapEvalsSummary(runs: EvalRunListItem[]): EvalsSummaryView {
  const at = runs.findIndex((run) => run.status === "completed");
  const latest = at === -1 ? undefined : runs[at];
  return {
    running: runs.some((run) => run.status === "running"),
    latest: latest
      ? {
          passed: latest.passed,
          total: latest.total,
          expectedCited: latest.expectedCited,
          expectedSources: latest.expectedSources,
          finishedAt: latest.finishedAt ?? latest.startedAt,
          change: passedDiff(latest, runs.slice(at + 1)),
        }
      : null,
  };
}

/** The knowledge base at a glance: the active generation, its documents and chunks, and how it's searched. */
export function mapFacts(sources: SourcesSummaryResponse): FactView[] {
  const active = sources.active;
  if (!active) return [{ label: "Active generation", value: "None yet", live: false }];
  return [
    { label: "Active generation", value: "Live", live: true },
    { label: "Documents", value: active.documents.toLocaleString("en-US") },
    { label: "Chunks", value: active.chunks.toLocaleString("en-US") },
    { label: "Retrieval", value: active.retrieval === "hybrid" ? "Hybrid" : "Keyword" },
  ];
}
