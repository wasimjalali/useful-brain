import { FilterChips } from "@/ui/filter-chip";
import type {
  ActivityFeedbackFilterValue,
  ActivityFeedbackFilterView,
  ActivityFilterValue,
  ActivityFilterView,
} from "@/lib/contracts/admin-insights-view";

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
  return (
    <div className="flex flex-col gap-2.5">
      <FilterChips label="Filter by outcome" onChange={onChange} options={filters} value={value} />
      <FilterChips label="Filter by feedback" onChange={onFeedbackChange} options={feedbackFilters} value={feedback} />
    </div>
  );
}
