import Link from "next/link";

import { toFixHeadline } from "@/app/(app)/admin/overview/mappers";
import type {
  ActivityFeedbackFilterValue,
  ActivityFilterValue,
  ActivityFilterView,
  ActivityOutcome,
} from "@/lib/contracts/admin-insights-view";
import { thumbsPhrase } from "@/app/(app)/admin/activity/mappers";
import { ADMIN_RANGE_DAYS, type AdminRange } from "@/lib/contracts/admin-metrics";
import { cn } from "@/lib/utils";
import { HEADLINE, HEADLINE_LINK } from "@/ui/panel";
import type { StatusTone } from "@/ui/status";

import { OUTCOME_TONE, wentWrong } from "./outcome-tone";

type OutcomeCount = ActivityFilterView & { value: ActivityOutcome };

const SEGMENT: Record<StatusTone, string> = {
  success: "bg-success",
  warning: "bg-warning-text",
  danger: "bg-destructive",
  ink: "bg-foreground",
  muted: "bg-foreground-3",
  faint: "bg-fill-hover",
};

function headline(total: number, wrong: number, feedback: ActivityFeedbackFilterValue): string {
  if (feedback !== "any") return `${total === 0 ? "No" : total} ${thumbsPhrase(feedback)}`;
  if (wrong === 0) return "Nothing needs a look";
  return `${wrong} of ${total} ${total === 1 ? "question needs" : "questions need"} a look`;
}

/** What went as it should first and what failed last, so the end of the bar is the part to look at. */
const BAR_ORDER: StatusTone[] = ["success", "faint", "ink", "muted", "warning", "danger"];
const place = (outcome: OutcomeCount) => BAR_ORDER.indexOf(OUTCOME_TONE[outcome.value]);

export function ToFixLink({ total }: { total: number }) {
  return (
    <Link className={HEADLINE_LINK} href="/admin/to-fix">
      {toFixHeadline(total)}
    </Link>
  );
}

/**
 * The week in one line, then as one bar split by how questions ended. The filters under it are its legend: they carry
 * the same dots, names and counts, so the bar itself is only the picture.
 */
export function ActivitySummary({
  filters,
  value,
  feedback,
  range = "7d",
  toFix,
}: {
  filters: ActivityFilterView[];
  value: ActivityFilterValue;
  feedback: ActivityFeedbackFilterValue;
  range?: AdminRange;
  /** How much there is to fix, whatever the period; null when it couldn't be read. */
  toFix: number | null;
}) {
  const period = `in the last ${ADMIN_RANGE_DAYS[range]} days`;
  const total = filters.find((filter) => filter.value === "all")?.count ?? 0;
  const outcomes = filters
    .filter((filter): filter is OutcomeCount => filter.value !== "all" && filter.count > 0)
    .sort((a, b) => place(a) - place(b));
  const wrong = outcomes.filter((outcome) => wentWrong(outcome.value)).reduce((sum, outcome) => sum + outcome.count, 0);
  const count = `${total} ${total === 1 ? "question" : "questions"} ${period}`;
  // What there is to fix leads; the week's failures follow it.
  const leads = feedback === "any" && toFix !== null && toFix > 0;
  const unknown = feedback === "any" && toFix === null && wrong === 0;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 className={HEADLINE}>
          {/* With To fix unread, a clean week can't be called "Nothing needs a look": the count leads instead. */}
          {leads ? <ToFixLink total={toFix} /> : unknown ? count : headline(total, wrong, feedback)}
        </h2>
        {unknown ? null : (
          <p className="m-0 text-sm leading-5 text-foreground-3">
            {/* The headline already says how many questions there were, unless it says something else. */}
            {leads && wrong > 0
              ? `${headline(total, wrong, feedback)} ${period}`
              : leads || (feedback === "any" && wrong === 0)
                ? count
                : `I${period.slice(1)}`}
          </p>
        )}
      </div>
      <div aria-hidden="true" className="flex h-2 gap-0.5" data-slot="outcome-bar">
        {outcomes.map((outcome) => (
          <span
            // One failure among hundreds still shows: a segment never gets thinner than 4px.
            className={cn(
              "min-w-1 rounded-xs transition-opacity duration-(--app-dur-tone)",
              SEGMENT[OUTCOME_TONE[outcome.value]],
              value !== "all" && value !== outcome.value && "opacity-30",
            )}
            data-outcome={outcome.value}
            key={outcome.value}
            style={{ flexGrow: outcome.count, flexBasis: 0 }}
          />
        ))}
      </div>
    </div>
  );
}
