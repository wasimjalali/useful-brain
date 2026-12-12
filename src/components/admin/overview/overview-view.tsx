"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";

import { uploadHref } from "@/app/(app)/admin/overview/mappers";
import type {
  CardState,
  EvalsSummaryView,
  KpiView,
  SystemRowView,
  UnansweredView,
} from "@/lib/contracts/admin-insights-view";

import { CardError } from "./card-error";
import { EvalsSummary } from "./evals-summary";
import { KpiStrip } from "./kpi-strip";
import { SectionHeader } from "./section-header";
import { SystemHealth } from "./system-health";
import { UnansweredList } from "./unanswered-list";

/** Each card renders its own data or its own error with Retry; one failure never blanks the page. */
export function OverviewView({
  kpis,
  unanswered,
  system,
  evals,
}: {
  kpis: CardState<KpiView[]>;
  unanswered: CardState<UnansweredView[]>;
  system: CardState<SystemRowView[]>;
  evals: CardState<EvalsSummaryView>;
}) {
  const router = useRouter();
  const [retrying, startRetry] = useTransition();
  const retry = () => startRetry(() => router.refresh());
  const failed = (what: string) => <CardError onRetry={retry} retrying={retrying} what={what} />;
  return (
    <div className="flex flex-col gap-10">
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
        </div>
      </div>
    </div>
  );
}
