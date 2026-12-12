import { Card } from "@/components/ui/card";
import { Item } from "@/components/ui/item";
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

/** Four to a row: a line left of every cell but the first in its row, and above every cell after the first row. */
const EDGE = [
  "",
  "shadow-[inset_1px_0_0_var(--border)]",
  "shadow-[inset_0_1px_0_var(--border)]",
  "shadow-[inset_1px_0_0_var(--border),inset_0_1px_0_var(--border)]",
];

export function KpiStrip({ kpis }: { kpis: KpiView[] }) {
  return (
    <Card
      aria-label="Key numbers"
      className="grid grid-cols-4 gap-0 border-0 bg-fill-picked py-0 text-[length:inherit] shadow-[0_0_0_1px_var(--app-edge),var(--elevation-float)]"
      role="group"
    >
      {kpis.map((k, i) => (
        <Item
          className={`min-w-0 flex-col flex-nowrap items-stretch gap-1 rounded-none border-0 px-5 pb-4 pt-[18px] text-[length:inherit] ${EDGE[(i % 4 ? 1 : 0) + (i >= 4 ? 2 : 0)]}`}
          key={k.id}
        >
          <span className="text-xs leading-4 font-medium text-muted-foreground">{k.label}</span>
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-[28px] font-semibold leading-9 tracking-[-0.02em] text-foreground">
              {k.value}
            </span>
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
        </Item>
      ))}
    </Card>
  );
}
