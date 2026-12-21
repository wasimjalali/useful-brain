import type { EvalsPageView } from "@/app/(app)/admin/evals/mappers";
import { Stat, StatList } from "@/ui/stat";

import { CategoryBars } from "./category-bars";
import { CARD_TITLE, EvalsCard } from "./evals-card";
import { FailuresList } from "./failures-list";
import { ModelChip } from "./model-chip";
import { RunsChart } from "./runs-chart";

/** The frozen Northwind campaign, labelled as history: it never changes when evals run here. */
export function HistoricalBenchmark({ view }: { view: EvalsPageView }) {
  return (
    <>
      <EvalsCard className="gap-5" label="Historical benchmark">
        <div className="flex items-start gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <h2 className={CARD_TITLE}>Historical benchmark</h2>
            <p className="m-0 text-sm leading-5 text-foreground-3">{view.subtitle}</p>
          </div>
          <ModelChip model={view.model} />
        </div>
        {/* Two columns only once the chart gets the 368px its full scores need, then equal halves as the page widens. */}
        <div className="@container">
          <div className="grid grid-cols-1 items-center gap-8 @min-[688px]:grid-cols-[minmax(368px,1fr)_minmax(0,1fr)]">
            <section aria-label="Pass rate by run">
              <RunsChart runs={view.runs} />
            </section>
            <section aria-label="Last benchmark run by category">
              <CategoryBars categories={view.categories} />
            </section>
          </div>
        </div>
        <StatList className="border-t border-border pt-4">
          {view.metrics.map((metric) => (
            <Stat key={metric.id} label={metric.label} mono note={metric.note} tone={metric.tone} value={metric.value} />
          ))}
        </StatList>
      </EvalsCard>
      <EvalsCard className="gap-1 pb-2" label="Remaining failures">
        <div className="flex items-baseline gap-2 pb-1.5">
          <h2 className={CARD_TITLE}>Remaining failures</h2>
          <span className="text-sm leading-5 text-muted-foreground">{`${view.failureCount} of ${view.total}`}</span>
        </div>
        <FailuresList failures={view.failures} />
      </EvalsCard>
    </>
  );
}
