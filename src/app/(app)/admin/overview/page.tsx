import { OverviewView } from "@/components/admin/overview/overview-view";
import { PageHeader } from "@/ui/page-header";
import { brainJson } from "@/lib/cf/brain-client";
import type { CardState } from "@/lib/contracts/admin-insights-view";
import type {
  EvalRunsResponse,
  HealthResponse,
  OverviewResponse,
  UnansweredResponse,
} from "@/lib/contracts/admin-metrics";

import { PeriodControl } from "@/components/admin/overview/period-control";
import { ADMIN_RANGE_DAYS, parseAdminRange, type AdminRange } from "@/lib/contracts/admin-metrics";
import type { OpenRequestsResponse } from "@/lib/contracts/document-requests";
import type { SourcesSummaryResponse } from "@/lib/contracts/sources";

import {
  mapEvalsSummary,
  mapFacts,
  mapHealth,
  mapKpis,
  mapOpenRequests,
  mapUnanswered,
  rangeSubtitle,
} from "./mappers";
import { mapRecentAnswers, mapStatus } from "./status-mapper";
import { mapTokenUsage } from "./token-usage-mapper";
import { ScrollPane } from "@/ui/scroll-pane";

export const dynamic = "force-dynamic";

/** A card's data, mapped; a failed read or a mapping that throws fails that card alone. */
async function card<T, V>(
  load: Promise<T>,
  map: (data: T) => V,
): Promise<CardState<V>> {
  try {
    return { ok: true, data: map(await load) };
  } catch (error) {
    console.error(
      "overview_card_failed",
      error instanceof Error ? error.name : "unknown",
    );
    return { ok: false };
  }
}

export default async function OverviewPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string | string[] }>;
}) {
  // An unknown range reads as the default rather than failing the page.
  const { range: rangeParam } = await searchParams;
  const range: AdminRange = parseAdminRange(typeof rangeParam === "string" ? rangeParam : null) ?? "7d";
  const overviewRead = brainJson<OverviewResponse>(`/admin/overview?range=${range}`);
  const [kpis, subtitle, answers, requests, unanswered, system, evals, tokens, facts] = await Promise.all(
    [
      card(overviewRead, mapKpis),
      card(overviewRead, (o) => rangeSubtitle(o.daily, o.range)),
      card(overviewRead, (o) => mapRecentAnswers(o.daily)),
      card(brainJson<OpenRequestsResponse>("/admin/document-requests"), mapOpenRequests),
      card(brainJson<UnansweredResponse>(`/admin/unanswered?range=${range}`), (u) =>
        mapUnanswered(u.questions, u.generatedAt),
      ),
      card(brainJson<HealthResponse>("/admin/health"), mapHealth),
      card(brainJson<EvalRunsResponse>("/admin/evals/runs"), (r) =>
        mapEvalsSummary(r.runs),
      ),
      card(overviewRead, (o) => mapTokenUsage(o.tokenUsage)),
      card(brainJson<SourcesSummaryResponse>("/admin/sources/summary"), mapFacts),
    ],
  );
  return (
    <ScrollPane className="flex-1">
      <PageHeader
        actions={<PeriodControl range={range} />}
        subtitle={subtitle.ok ? subtitle.data : `Last ${ADMIN_RANGE_DAYS[range]} days`}
        title="Overview"
      />
      <div className="px-12 pt-6 pb-10">
        <OverviewView
          days={ADMIN_RANGE_DAYS[range]}
          evals={evals}
          facts={facts}
          kpis={kpis}
          requests={requests}
          status={mapStatus(system, answers, evals)}
          system={system}
          tokens={tokens}
          unanswered={unanswered}
        />
      </div>
    </ScrollPane>
  );
}
