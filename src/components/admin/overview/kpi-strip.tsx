import Link from "next/link";

import type { KpiView } from "@/lib/contracts/admin-insights-view";
import { ColumnChart } from "@/ui/column-chart";

/**
 * The key numbers, each with how it moved, the figure that explains it and one column per day. Days with nothing to
 * measure keep their place as a gap.
 */
export function KpiStrip({ kpis }: { kpis: KpiView[] }) {
  return (
    <div className="@container">
      <ul
        aria-label="Key numbers"
        // Each tile draws its own left and top hairline, pulled under the frame's edge, so any wrap stays ruled.
        className="m-0 grid list-none grid-cols-2 overflow-hidden rounded-2xl border border-border bg-card p-0 @min-[720px]:grid-cols-4"
      >
        {kpis.map((kpi) => (
          <li className="-mt-px -ml-px flex min-w-0 flex-col gap-4 border-t border-l border-border px-5 py-4.5" key={kpi.id}>
            <div className="flex flex-col">
              <span className="text-xs leading-4 text-muted-foreground">{kpi.label}</span>
              <span className={`text-2xl leading-9 font-semibold tracking-tight ${kpi.value === null ? "text-muted-foreground" : "text-foreground"}`}>
                {kpi.value ?? "-"}
              </span>
              <span className="text-xs leading-4 text-foreground-3">{kpi.delta}</span>
              {kpi.note ? (
                <span className="mt-0.5 text-xs leading-4 text-muted-foreground">
                  {kpi.noteHref ? (
                    <Link className="ub-ring rounded-xs underline underline-offset-2 hover:text-foreground" href={kpi.noteHref}>
                      {kpi.note}
                    </Link>
                  ) : (
                    kpi.note
                  )}
                </span>
              ) : null}
            </div>
            <ColumnChart
              className="mt-auto [--column-height:--spacing(12)]"
              columns={kpi.days.map((day, index) => ({
                id: day.day,
                percent: day.percent,
                value: day.value,
                name: day.name,
                current: index === kpi.days.length - 1,
              }))}
              fill
              label={`${kpi.label} by day, oldest first`}
              track={kpi.share}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
