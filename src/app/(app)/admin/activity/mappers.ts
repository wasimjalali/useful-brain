import type {
  ActivityFeedbackFilterValue,
  ActivityFeedbackFilterView,
  ActivityFilterValue,
  ActivityFilterView,
  ActivityOutcome,
  ActivityRowView,
  TraceStepView,
} from "@/lib/contracts/admin-insights-view";
import {
  ACTIVITY_OUTCOMES,
  type ActivityResponse,
  type ActivityRow,
  type TurnStep,
} from "@/lib/contracts/admin-metrics";

export const OUTCOME_LABEL: Record<ActivityOutcome, string> = {
  answered: "Answered",
  no_evidence: "No evidence",
  invalid_citation: "Invalid citation",
  must_retrieve: "Skipped search",
  approved: "Approved",
  denied: "Denied",
  expired: "Expired",
  error: "Error",
};

const EMPTY: Record<ActivityOutcome, string> = {
  answered: "No answered questions",
  no_evidence: "No questions without evidence",
  invalid_citation: "No answers with invalid citations",
  must_retrieve: "No answers that skipped the search",
  approved: "No approved actions",
  denied: "No denied actions",
  expired: "No expired approvals",
  error: "No errors",
};

/** The outcome a link names (Overview links to the failed answers); anything else shows them all. */
export function parseOutcome(value: string | string[] | undefined): ActivityFilterValue {
  return ACTIVITY_OUTCOMES.find((outcome) => outcome === value) ?? "all";
}

export function activityHref(outcome: ActivityFilterValue): string {
  return outcome === "all" ? "/admin/activity" : `/admin/activity?outcome=${outcome}`;
}

/** The empty state's title for the picked outcome and feedback. */
export function emptyMessage(outcome: ActivityFilterValue, feedback: ActivityFeedbackFilterValue = "any"): string {
  const thumbs = feedback === "up" ? "thumbs up" : "thumbs down";
  if (outcome === "all") {
    return feedback === "any" ? "No activity in the last 7 days" : `No ${thumbs} in the last 7 days`;
  }
  return `${EMPTY[outcome]}${feedback === "any" ? "" : ` with ${thumbs}`} in the last 7 days`;
}

export function mapRows(rows: ActivityRow[]): ActivityRowView[] {
  return rows.map((r) => ({
    id: r.messageId,
    createdAt: r.createdAt,
    person: r.person,
    question: r.question,
    outcome: r.outcome,
    sources: r.sources,
    latency: r.latencyMs === null ? "-" : `${(r.latencyMs / 1000).toFixed(1)} s`,
    feedback: r.feedback,
  }));
}

export function mapFeedbackFilters(counts: ActivityResponse["feedbackCounts"]): ActivityFeedbackFilterView[] {
  return [
    { value: "any", label: "Any feedback" },
    { value: "up", label: "Thumbs up", count: counts.up },
    { value: "down", label: "Thumbs down", count: counts.down },
  ];
}

export function mapFilters(total: number, counts: ActivityResponse["counts"]): ActivityFilterView[] {
  return [
    { value: "all" as ActivityFilterValue, label: "All", count: total },
    ...ACTIVITY_OUTCOMES.map((o) => ({ value: o as ActivityFilterValue, label: OUTCOME_LABEL[o], count: counts[o] })),
  ];
}

export function mapTrace(steps: TurnStep[]): TraceStepView[] {
  return steps.map((s) => {
    const entries = Object.entries(s.detail).map(([k, v]) => `${k}: ${v === null ? "-" : String(v)}`);
    return {
      step: s.step.replace("_", " "),
      detail: entries.length ? entries.join(" · ") : "-",
      duration: s.durationMs === null ? "-" : `${s.durationMs} ms`,
    };
  });
}
