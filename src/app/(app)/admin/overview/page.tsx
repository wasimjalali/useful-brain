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

import {
  mapEvalsSummary,
  mapHealth,
  mapKpis,
  mapUnanswered,
  rangeSubtitle,
} from "./mappers";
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

export default async function OverviewPage() {
  const overviewRead = brainJson<OverviewResponse>("/admin/overview?range=7d");
  const [kpis, subtitle, unanswered, system, evals, tokens] = await Promise.all(
    [
      card(overviewRead, mapKpis),
      card(overviewRead, (o) => rangeSubtitle(o.daily)),
      card(brainJson<UnansweredResponse>("/admin/unanswered?range=7d"), (u) =>
        mapUnanswered(u.questions, u.generatedAt),
      ),
      card(brainJson<HealthResponse>("/admin/health"), mapHealth),
      card(brainJson<EvalRunsResponse>("/admin/evals/runs"), (r) =>
        mapEvalsSummary(r.runs),
      ),
      card(overviewRead, (o) => mapTokenUsage(o.tokenUsage)),
    ],
  );
  return (
    <ScrollPane className="flex-1">
      <PageHeader
        subtitle={subtitle.ok ? subtitle.data : "Last 7 days"}
        title="Overview"
      />
      <div className="px-4 pt-6 pb-10 min-[768px]:px-12">
        <OverviewView
          evals={evals}
          kpis={kpis}
          system={system}
          tokens={tokens.ok ? tokens.data : null}
          unanswered={unanswered}
        />
      </div>
    </ScrollPane>
  );
}
