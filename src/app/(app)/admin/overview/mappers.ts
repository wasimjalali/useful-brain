import { activityHref } from "@/app/(app)/admin/activity/mappers";
import { passedDiff } from "@/app/(app)/admin/evals/mappers";
import { MONTHS, timeAgo } from "@/lib/format";
import type {
  EvalsSummaryView,
  KpiDayView,
  KpiView,
  SystemRowView,
  ToFixSummaryView,
} from "@/lib/contracts/admin-insights-view";
import type {
  AdminRange,
  EvalRunListItem,
  HealthDetailCode,
  HealthResponse,
  HealthService,
  OverviewDay,
  OverviewResponse,
} from "@/lib/contracts/admin-metrics";
import { ADMIN_RANGE_DAYS, STALE_AUDIT_MS } from "@/lib/contracts/admin-metrics";
import type { ToFixSummaryResponse } from "@/lib/contracts/to-fix";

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

/**
 * Sources with the upload dialog open, carrying the question the document should answer: on one line and no longer than
 * the dialog shows, which is also what sign-in can bring back (return-path.ts).
 */
export function uploadHref(question?: string): string {
  const query = new URLSearchParams({ upload: "1" });
  const line = question?.replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, 300).replace(/[\uD800-\uDBFF]$/, "").trim();
  if (line) query.set("question", line);
  return `/admin/sources?${query.toString()}`;
}

export const toFixHeadline = (total: number) =>
  total === 0 ? "Nothing to fix" : `${total} ${total === 1 ? "thing" : "things"} to fix`;

/** To fix in two lines: how many problems, and what they are. */
export function mapToFixSummary({ questions, documents, conflicts }: ToFixSummaryResponse): ToFixSummaryView {
  const total = questions + documents + conflicts;
  const parts = [
    ...(questions > 0 ? [`${questions} ${questions === 1 ? "question" : "questions"}`] : []),
    ...(documents > 0 ? [`${documents} ${documents === 1 ? "document" : "documents"}`] : []),
    ...(conflicts > 0 ? [`${conflicts} ${conflicts === 1 ? "disagreement" : "disagreements"}`] : []),
  ];
  return {
    total,
    headline: toFixHeadline(total),
    detail: parts.join(DOT),
  };
}

const SERVICE_NAME: Record<HealthService, string> = {
  corpus_db: "Document storage",
  vector_index: "Search index",
  index: "Live documents",
  openrouter: "AI models",
};

/** Where a problem with a service can be looked into. The rest have no screen of their own. */
const SERVICE_HREF: Partial<Record<HealthService, string>> = {
  vector_index: "/admin/sources",
  index: "/admin/sources",
};

const DETAIL_COPY: Record<HealthDetailCode, string> = {
  ok: "Healthy",
  unreachable: "Unreachable",
  synced: "Up to date",
  no_active_generation: "Nothing live yet",
  no_audit: "Not audited yet",
  audit_partial: "Audit incomplete",
  audit_unsupported: "Audit unavailable",
  drift: "Out of sync",
  needs_reindex: "Needs a Re-index in Sources: until then, search goes by words only",
  stale_audit: `Last audit over ${Math.round(STALE_AUDIT_MS / DAY_MS)} days ago`,
  no_calls_yet: "No calls yet",
  last_call_ok: "Worked",
  last_call_failed: "Last call failed",
  timeout: "Last call timed out",
  rate_limited: "Rate limited",
  key_refused: "Key refused by OpenRouter",
  credits_used_up: "No OpenRouter credits left",
  request_refused: "Last call refused by OpenRouter",
  no_provider: "No approved provider was free",
  active: "Updated",
  draft_failed: "A newer draft failed",
  draft_in_progress: "Building a draft",
  draft_checks_failed: "The draft failed its checks",
  draft_checks_paused: "The draft's checks are paused for today",
  draft_ready: "A draft is ready to promote",
  draft_stuck: "The draft hasn't moved for hours",
};

/** Codes whose copy ends with how long ago the row's evidence happened. */
const AGED = new Set<HealthDetailCode>(["active", "draft_failed", "last_call_ok"]);

export function mapHealth(health: HealthResponse): SystemRowView[] {
  return health.services.map((r) => {
    let detail = DETAIL_COPY[r.detail];
    if (AGED.has(r.detail) && r.at !== undefined) detail = `${detail} ${timeAgo(r.at, health.checkedAt)}`;
    return {
      id: `${r.service}-${r.detail}`,
      name: SERVICE_NAME[r.service],
      status: r.status,
      detail,
      ...(SERVICE_HREF[r.service] ? { href: SERVICE_HREF[r.service] } : {}),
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
          total: latest.scored,
          unchecked: latest.unchecked,
          expectedCited: latest.expectedCited,
          expectedSources: latest.expectedSources,
          finishedAt: latest.finishedAt ?? latest.startedAt,
          change: passedDiff(latest, runs),
        }
      : null,
  };
}
