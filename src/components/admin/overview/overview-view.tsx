import type { ReactNode } from "react";

import type { StatusView } from "@/app/(app)/admin/overview/status-mapper";
import type {
  CardState,
  EvalsSummaryView,
  FactView,
  KpiView,
  OpenRequestsView,
  SystemRowView,
  TokenUsageView,
  UnansweredView,
} from "@/lib/contracts/admin-insights-view";
import { RetryAlert } from "@/ui/retry-alert";
import { SectionHeader } from "@/ui/section-header";

import { EvalsSummary } from "./evals-summary";
import { KnowledgeBase } from "./knowledge-base";
import { KpiStrip } from "./kpi-strip";
import { OpenRequests } from "./open-requests";
import { StatusPanel } from "./status-panel";
import { TokenUsage } from "./token-usage";
import { UnansweredList } from "./unanswered-list";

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
  days,
  facts,
  kpis,
  requests,
  unanswered,
  system,
  evals,
  tokens,
}: {
  status: StatusView;
  /** The picked period, in days. */
  days: number;
  facts: CardState<FactView[]>;
  kpis: CardState<KpiView[]>;
  /** Every open request, whatever the period. */
  requests: CardState<OpenRequestsView>;
  unanswered: CardState<UnansweredView[]>;
  system: CardState<SystemRowView[]>;
  evals: CardState<EvalsSummaryView>;
  /** Null data: no token usage this week, so the section stays out. */
  tokens: CardState<TokenUsageView | null>;
}) {
  return (
    <div className="@container flex flex-col gap-5">
      <StatusPanel status={status} system={system} />
      {kpis.ok ? <KpiStrip kpis={kpis.data} /> : <RetryAlert>{"Couldn't load the key numbers."}</RetryAlert>}
      <div className="grid gap-x-12 gap-y-10 pt-5 @min-[880px]:grid-cols-[minmax(0,1fr)_--spacing(80)]">
        <div className="flex min-w-0 flex-col gap-10">
          {requests.ok ? (
            <OpenRequests requests={requests.data} />
          ) : (
            <FailedSection title="Open requests">{"Couldn't load the open requests."}</FailedSection>
          )}
          {unanswered.ok ? (
            <UnansweredList days={days} items={unanswered.data} />
          ) : (
            <FailedSection title="Unanswered questions">{"Couldn't load unanswered questions."}</FailedSection>
          )}
        </div>
        {/* One column beside the questions; side by side under them on a narrow page. */}
        <div className="grid min-w-0 content-start gap-x-12 gap-y-9 [grid-template-columns:repeat(auto-fit,minmax(--spacing(70),1fr))]">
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
    </div>
  );
}
