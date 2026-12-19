import { FilterChipMenu, FilterChips } from "@/ui/filter-chip";
import type {
  ActivityFeedbackFilterValue,
  ActivityFeedbackFilterView,
  ActivityFilterValue,
  ActivityFilterView,
} from "@/lib/contracts/admin-insights-view";

/** The outcomes most questions end in get chips; the rest sit under More outcomes. */
const COMMON = new Set<ActivityFilterValue>(["all", "answered", "no_evidence", "error"]);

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
  const common = filters.filter((filter) => COMMON.has(filter.value));
  const rare = filters.filter((filter) => !COMMON.has(filter.value));
  return (
    <div className="flex flex-wrap items-center gap-2.5">
      <FilterChips label="Filter by outcome" onChange={onChange} options={common} value={value} />
      {rare.length > 0 ? (
        <FilterChipMenu kind="Outcome" label="More outcomes" onChange={onChange} options={rare} value={value} />
      ) : null}
      <span className="flex-1" />
      <FilterChips label="Filter by feedback" onChange={onFeedbackChange} options={feedbackFilters} value={feedback} />
    </div>
  );
}
