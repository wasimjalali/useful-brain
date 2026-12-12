import type { EvalsPageView } from "@/app/(app)/admin/evals/mappers";

import { CategoryBars } from "./category-bars";
import { ModelChip } from "./model-chip";
import { FailuresList } from "./failures-list";
import { RetrievalMetrics } from "./retrieval-metrics";
import { RunsChart } from "./runs-chart";

const HEADING = "m-0 border-b border-border pb-2.5 text-xs leading-4 font-medium text-muted-foreground";

/** The frozen Northwind campaign, labelled as history: it never changes when evals run here. */
export function HistoricalBenchmark({ view }: { view: EvalsPageView }) {
  return (
    <section aria-label="Historical benchmark" className="flex flex-col gap-8">
      <div className="flex items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="m-0 text-base leading-6 font-semibold text-foreground">{view.heading}</h2>
          <p className="m-0 text-[13px] leading-5 text-foreground-3">{view.subtitle}</p>
        </div>
        <ModelChip model={view.model} />
      </div>
      <div className="grid gap-14 lg:grid-cols-[minmax(0,1fr)_340px]">
        <section aria-label="Pass rate by run">
          <RunsChart runs={view.runs} />
        </section>
        <section aria-label="Last benchmark run by category" className="flex flex-col">
          <h3 className={HEADING}>Last benchmark run by category</h3>
          <CategoryBars categories={view.categories} />
          <RetrievalMetrics metrics={view.metrics} />
        </section>
      </div>
      <section aria-label="Remaining failures">
        <h3 className={HEADING}>{`Remaining failures ${view.failureCount} of ${view.total}`}</h3>
        <FailuresList failures={view.failures} />
      </section>
    </section>
  );
}
