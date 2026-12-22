import { isReason } from "@/app/(app)/admin/activity/mappers";
import type {
  ActivityFeedbackFilterValue,
  ActivityFeedbackFilterView,
  ActivityFilterValue,
  ActivityFilterView,
} from "@/lib/contracts/admin-insights-view";
import { FilterChipMenu, FilterChips, type FilterChipOption } from "@/ui/filter-chip";
import { StatusDot } from "@/ui/status";

import { OUTCOME_TONE, wentWrong } from "./outcome-tone";

/** The outcomes most questions end in always show. */
const COMMON = new Set<ActivityFilterValue>(["all", "answered", "no_evidence", "error"]);

/** Something that went wrong this week shows too, instead of waiting under More outcomes. */
const inView = ({ value, count }: ActivityFilterView) =>
  COMMON.has(value) || (value !== "all" && wentWrong(value) && count > 0);

const withDot = (filter: ActivityFilterView): FilterChipOption<ActivityFilterValue> => ({
  ...filter,
  dot: filter.value === "all" ? undefined : <StatusDot tone={OUTCOME_TONE[filter.value]} />,
});

/** One quiet row (two when it's narrow): how a question ended, then what its asker thought of the answer. */
export function ActivityFilters({
  filters,
  value,
  onChange,
  feedbackFilters,
  feedback,
  onFeedbackChange,
}: {
  filters: ActivityFilterView[];
  value: ActivityFilterValue;
  onChange: (value: ActivityFilterValue) => void;
  feedbackFilters: ActivityFeedbackFilterView[];
  feedback: ActivityFeedbackFilterValue;
  onFeedbackChange: (value: ActivityFeedbackFilterValue) => void;
}) {
  const rare = filters.filter((filter) => !inView(filter));
  // The reasons are a closer look at the bad answers, so they show only with those picked.
  const bad = feedback === "down" || isReason(feedback);
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1.5">
      <div className="flex min-w-0 flex-wrap items-center gap-0.5">
        <FilterChips
          label="Filter by outcome"
          onChange={onChange}
          options={filters.filter(inView).map(withDot)}
          value={value}
        />
        {rare.length > 0 ? (
          <FilterChipMenu
            kind="Outcome"
            label="More outcomes"
            onChange={onChange}
            options={rare.map(withDot)}
            value={value}
          />
        ) : null}
      </div>
      <FilterChips
        label="Filter by feedback"
        onChange={onFeedbackChange}
        options={feedbackFilters.filter((filter) => !isReason(filter.value))}
        value={bad ? "down" : feedback}
      />
      {bad ? (
        <FilterChips
          className="ml-auto basis-full justify-end"
          label="Filter by reason"
          onChange={onFeedbackChange}
          options={[
            { value: "down", label: "Any reason" },
            ...feedbackFilters.filter((filter) => isReason(filter.value)),
          ]}
          value={feedback}
        />
      ) : null}
    </div>
  );
}
