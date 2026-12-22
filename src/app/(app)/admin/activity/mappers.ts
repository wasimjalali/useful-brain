import type {
  ActivityFeedbackFilterValue,
  ActivityFeedbackFilterView,
  ActivityFilterValue,
  ActivityFilterView,
  ActivityOutcome,
  ActivityRowView,
  TraceStepView,
} from "@/lib/contracts/admin-insights-view";
import { FEEDBACK_REASONS, type FeedbackReason } from "@/lib/contracts/chat";
import { FEEDBACK_REASON_LABEL } from "@/lib/labels";
import {
  ACTIVITY_FEEDBACK,
  ACTIVITY_OUTCOMES,
  ADMIN_RANGE_DAYS,
  type ActivityFeedback,
  type AdminRange,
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

/** The feedback a link names (Overview links to the bad answers); anything else shows them all. */
export function parseFeedbackFilter(value: string | string[] | undefined): ActivityFeedbackFilterValue {
  return ACTIVITY_FEEDBACK.find((feedback) => feedback === value) ?? "any";
}

export function activityHref(
  outcome: ActivityFilterValue,
  feedback: ActivityFeedbackFilterValue = "any",
  range: AdminRange = "7d",
): string {
  const query = new URLSearchParams();
  if (outcome !== "all") query.set("outcome", outcome);
  if (feedback !== "any") query.set("feedback", feedback);
  if (range !== "7d") query.set("range", range);
  return query.size === 0 ? "/admin/activity" : `/admin/activity?${query}`;
}

export const isReason = (value: ActivityFeedbackFilterValue): value is FeedbackReason =>
  (FEEDBACK_REASONS as readonly string[]).includes(value);

/** "thumbs up", "thumbs down" or "thumbs down marked Outdated". */
export function thumbsPhrase(feedback: ActivityFeedback): string {
  return isReason(feedback) ? `thumbs down marked ${FEEDBACK_REASON_LABEL[feedback]}` : `thumbs ${feedback}`;
}

/** The empty state's title for the picked outcome and feedback. */
export function emptyMessage(
  outcome: ActivityFilterValue,
  feedback: ActivityFeedbackFilterValue = "any",
  range: AdminRange = "7d",
): string {
  const period = `in the last ${ADMIN_RANGE_DAYS[range]} days`;
  const thumbs = feedback === "any" ? null : thumbsPhrase(feedback);
  if (outcome === "all") return `No ${thumbs ?? "activity"} ${period}`;
  return `${EMPTY[outcome]}${thumbs ? ` with ${thumbs}` : ""} ${period}`;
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
    feedbackReason: r.feedbackReason,
  }));
}

export function mapFeedbackFilters(counts: ActivityResponse["feedbackCounts"]): ActivityFeedbackFilterView[] {
  return [
    { value: "any", label: "Any feedback" },
    { value: "up", label: "Thumbs up", count: counts.up },
    { value: "down", label: "Thumbs down", count: counts.down },
    ...FEEDBACK_REASONS.map((reason) => ({ value: reason, label: FEEDBACK_REASON_LABEL[reason], count: counts[reason] })),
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
