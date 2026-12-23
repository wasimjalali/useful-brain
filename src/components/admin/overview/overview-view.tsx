import type { ReactNode } from "react";

import type { StatusView } from "@/app/(app)/admin/overview/status-mapper";
import type {
  CardState,
  EvalsSummaryView,
  FactView,
  KpiView,
  SystemRowView,
  TokenUsageView,
  ToFixSummaryView,
} from "@/lib/contracts/admin-insights-view";
import { RetryAlert } from "@/ui/retry-alert";
import { SectionHeader } from "@/ui/section-header";

import { EvalsSummary } from "./evals-summary";
import { KnowledgeBase } from "./knowledge-base";
import { KpiStrip } from "./kpi-strip";
import { StatusPanel } from "./status-panel";
import { ToFixSummary } from "./to-fix-summary";
import { TokenUsage } from "./token-usage";

/** A section whose data couldn't load: its title stays, so the page keeps its shape. */
function FailedSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-3">
      <SectionHeader title={title} />
      <RetryAlert>{children}</RetryAlert>
    </section>
  );
}

/** Each part renders its own data or its own error with Retry; one failure never blanks the page. */
export function OverviewView({
  status,
  facts,
  kpis,
  toFix,
  system,
  evals,
  tokens,
}: {
  status: StatusView;
  facts: CardState<FactView[]>;
  kpis: CardState<KpiView[]>;
  /** Whatever the period: To fix has its own. */
  toFix: CardState<ToFixSummaryView>;
  system: CardState<SystemRowView[]>;
  evals: CardState<EvalsSummaryView>;
  /** Null data: no token usage this week, so the section stays out. */
  tokens: CardState<TokenUsageView | null>;
}) {
  return (
    <div className="@container flex flex-col gap-5">
      <StatusPanel status={status} system={system} />
      {kpis.ok ? <KpiStrip kpis={kpis.data} /> : <RetryAlert>{"Couldn't load the key numbers."}</RetryAlert>}
      <div className="grid gap-x-12 gap-y-9 pt-5 [grid-template-columns:repeat(auto-fit,minmax(--spacing(70),1fr))]">
        {toFix.ok ? (
          <ToFixSummary summary={toFix.data} />
        ) : (
          <FailedSection title="To fix">{"Couldn't load what there is to fix."}</FailedSection>
        )}
        {evals.ok ? (
          <EvalsSummary summary={evals.data} />
        ) : (
          <FailedSection title="Evals">{"Couldn't load the latest eval run."}</FailedSection>
        )}
        {facts.ok ? (
          <KnowledgeBase facts={facts.data} />
        ) : (
          <FailedSection title="Knowledge base">{"Couldn't load the knowledge base facts."}</FailedSection>
        )}
        {!tokens.ok ? (
          <FailedSection title="Tokens">{"Couldn't load token usage."}</FailedSection>
        ) : tokens.data ? (
          <TokenUsage usage={tokens.data} />
        ) : null}
      </div>
    </div>
  );
}
