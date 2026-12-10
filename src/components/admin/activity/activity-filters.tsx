import { FilterChips } from "@/ui/filter-chip";
import type { ActivityFilterValue, ActivityFilterView } from "@/lib/contracts/admin-insights-view";

export function ActivityFilters({
  filters,
  value,
  onChange,
}: {
  filters: ActivityFilterView[];
  value: ActivityFilterValue;
  onChange: (value: ActivityFilterValue) => void;
}) {
  return <FilterChips label="Filter by outcome" onChange={onChange} options={filters} value={value} />;
}
