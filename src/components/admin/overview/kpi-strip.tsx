import { Card } from "@/components/ui/card";
import type { KpiView } from "@/lib/contracts/admin-insights-view";

const W = 120;
const H = 28;

export function sparklinePoints(values: number[]): string {
  if (values.length === 0) return "";
  const min = Math.min(...values);
  const range = Math.max(...values) - min || 1;
  const step = values.length > 1 ? W / (values.length - 1) : 0;
  return values
    .map((v, i) => `${(i * step).toFixed(1)},${(H - 2 - ((v - min) / range) * (H - 4)).toFixed(1)}`)
    .join(" ");
}

/**
 * The key numbers: the first four as tiles with their trend over the window, the rest as one quieter line under them
 * (label, value and what it's out of).
 */
export function KpiStrip({ kpis }: { kpis: KpiView[] }) {
  const tiles = kpis.slice(0, 4);
  const more = kpis.slice(4);
  return (
    <div aria-label="Key numbers" className="flex flex-col gap-4" role="group">
      <Card
        className="gap-0 border-0 bg-fill-picked py-0 text-[length:inherit] shadow-[0_0_0_1px_var(--app-edge),var(--elevation-float)]"
      >
        <ul aria-label="Main numbers" className="m-0 grid list-none grid-cols-2 p-0 lg:grid-cols-4">
          {tiles.map((k, i) => (
            <li
              className={`flex min-w-0 flex-col gap-1 px-5 pb-4 pt-[18px] ${i % 4 ? "lg:shadow-[inset_1px_0_0_var(--border)]" : ""} ${i % 2 ? "shadow-[inset_1px_0_0_var(--border)]" : ""} ${i >= 2 ? "max-lg:shadow-[inset_0_1px_0_var(--border)]" : ""}`}
              key={k.id}
            >
              <span className="text-xs leading-4 font-medium text-muted-foreground">{k.label}</span>
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="text-[28px] font-semibold leading-9 tracking-[-0.02em] text-foreground">{k.value}</span>
                <span className="text-xs leading-4 text-foreground-3">{k.delta}</span>
              </div>
              <svg
                aria-hidden="true"
                className="mt-1.5 h-7 w-full overflow-visible"
                preserveAspectRatio="none"
                viewBox={`0 0 ${W} ${H}`}
              >
                <polyline
                  fill="none"
                  points={sparklinePoints(k.points)}
                  stroke="var(--foreground)"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={1.5}
                  vectorEffect="non-scaling-stroke"
                />
              </svg>
              <div className="flex justify-between text-[11px] text-muted-foreground">
                <span>{k.startLabel}</span>
                <span>{k.endLabel}</span>
              </div>
            </li>
          ))}
        </ul>
      </Card>
      {more.length > 0 ? (
        <ul aria-label="More numbers" className="m-0 flex list-none flex-wrap gap-x-8 gap-y-2 px-1 text-[12.5px] leading-5">
          {more.map((k) => (
            <li className="flex items-baseline gap-1.5" key={k.id}>
              <span className="text-foreground-3">{k.label}</span>
              <span className="font-medium text-foreground">{k.value}</span>
              <span className="text-muted-foreground">{k.delta}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
