"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";

import { uploadHref } from "@/app/(app)/admin/overview/mappers";
import type {
  CardState,
  EvalsSummaryView,
  FactView,
  KpiView,
  SystemRowView,
  TokenUsageView,
  UnansweredView,
} from "@/lib/contracts/admin-insights-view";

import { CardError } from "./card-error";
import { EvalsSummary } from "./evals-summary";
import { FactsStrip } from "./facts-strip";
import { KpiStrip } from "./kpi-strip";
import { SectionHeader } from "./section-header";
import { SystemHealth } from "./system-health";
import { TokenUsage } from "./token-usage";
import { UnansweredList } from "./unanswered-list";

/** Each card renders its own data or its own error with Retry; one failure never blanks the page. */
export function OverviewView({
  facts,
  kpis,
  unanswered,
  system,
  evals,
  tokens,
}: {
  facts: CardState<FactView[]>;
  kpis: CardState<KpiView[]>;
  unanswered: CardState<UnansweredView[]>;
  system: CardState<SystemRowView[]>;
  evals: CardState<EvalsSummaryView>;
  /** Null data: no token usage this week, so the card stays out. */
  tokens: CardState<TokenUsageView | null>;
}) {
  const router = useRouter();
  const [retrying, startRetry] = useTransition();
  const retry = () => startRetry(() => router.refresh());
  const failed = (what: string) => <CardError onRetry={retry} retrying={retrying} what={what} />;
  return (
    <div className="flex flex-col gap-10">
      {facts.ok ? <FactsStrip facts={facts.data} /> : failed("the knowledge base facts")}
      {kpis.ok ? <KpiStrip kpis={kpis.data} /> : failed("the key numbers")}
      <div className="grid gap-12 lg:grid-cols-[minmax(0,1fr)_380px]">
        {unanswered.ok ? (
          <UnansweredList
            items={unanswered.data}
            onAddDocument={(item) => router.push(uploadHref(item.question))}
          />
        ) : (
          <section className="flex min-w-0 flex-col gap-3">
            <SectionHeader title="Unanswered questions" />
            {failed("unanswered questions")}
          </section>
        )}
        <div className="flex flex-col gap-10">
          {system.ok ? (
            <SystemHealth rows={system.data} />
          ) : (
            <section className="flex flex-col gap-3">
              <SectionHeader title="System" />
              {failed("system health")}
            </section>
          )}
          {evals.ok ? (
            <EvalsSummary onOpenEvals={() => router.push("/admin/evals")} summary={evals.data} />
          ) : (
            <section className="flex flex-col gap-3">
              <SectionHeader title="Evals" />
              {failed("the latest eval run")}
            </section>
          )}
          {!tokens.ok ? (
            <section className="flex flex-col gap-3">
              <SectionHeader title="Tokens" />
              {failed("token usage")}
            </section>
          ) : tokens.data ? (
            <TokenUsage usage={tokens.data} />
          ) : null}
        </div>
      </div>
    </div>
  );
}
