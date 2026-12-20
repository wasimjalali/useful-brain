import type { ReactNode } from "react";

import type { EvalsPageView } from "@/app/(app)/admin/evals/mappers";
import { cn } from "@/lib/utils";

import { CategoryBars } from "./category-bars";
import { FailuresList } from "./failures-list";
import { ModelChip } from "./model-chip";
import { RetrievalMetrics } from "./retrieval-metrics";
import { RunsChart } from "./runs-chart";

/** One of the Evals page's cards: a hairline-edged section named by its label. */
export function EvalsCard({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <section
      aria-label={label}
      className={cn(
        "flex min-w-0 flex-col gap-3 rounded-2xl border border-border bg-card px-5 py-[18px] text-card-foreground",
        className,
      )}
    >
      {children}
    </section>
  );
}

export const CARD_TITLE = "m-0 text-sm leading-5 font-semibold text-foreground";

/** The frozen Northwind campaign, labelled as history: it never changes when evals run here. */
export function HistoricalBenchmark({ view }: { view: EvalsPageView }) {
  return (
    <>
      <EvalsCard className="gap-[18px]" label="Historical benchmark">
        <div className="flex flex-wrap items-start gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <h2 className={CARD_TITLE}>Historical benchmark</h2>
            <p className="m-0 text-[13px] leading-5 text-foreground-3">{view.subtitle}</p>
          </div>
          <ModelChip model={view.model} />
        </div>
        {/* Two columns only once the chart gets the 368px its full scores need (368 + the 28px gap + 320). */}
        <div className="@container">
          <div className="grid grid-cols-1 gap-7 @min-[716px]:grid-cols-[minmax(0,1fr)_320px]">
            <section aria-label="Pass rate by run">
              <RunsChart runs={view.runs} />
            </section>
            <section aria-label="Last benchmark run by category" className="flex flex-col gap-3.5">
              <CategoryBars categories={view.categories} />
              <RetrievalMetrics metrics={view.metrics} />
            </section>
          </div>
        </div>
      </EvalsCard>
      <EvalsCard className="gap-1" label="Remaining failures">
        <div className="flex items-baseline gap-2 pb-1.5">
          <h2 className={CARD_TITLE}>Remaining failures</h2>
          <span className="text-xs leading-4 text-muted-foreground">{`${view.failureCount} of ${view.total}`}</span>
        </div>
        <FailuresList failures={view.failures} />
      </EvalsCard>
    </>
  );
}
