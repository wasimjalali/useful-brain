import { OverviewView } from "@/components/admin/overview/overview-view";
import { PageHeader } from "@/ui/page-header";
import { brainJson } from "@/lib/cf/brain-client";
import type {
  EvalsAdminView,
  HealthResponse,
  OverviewResponse,
  UnansweredResponse,
} from "@/lib/contracts/admin-metrics";

import { mapEvalsSummary } from "../evals/mappers";
import { mapHealth, mapKpis, mapUnanswered, rangeSubtitle } from "./mappers";
import { mapTokenUsage } from "./token-usage-mapper";
import { ScrollPane } from "@/ui/scroll-pane";

export const dynamic = "force-dynamic";

export default async function OverviewPage() {
  const [overview, unanswered, health, evals] = await Promise.all([
    brainJson<OverviewResponse>("/admin/overview?range=7d"),
    brainJson<UnansweredResponse>("/admin/unanswered?range=7d"),
    brainJson<HealthResponse>("/admin/health"),
    brainJson<EvalsAdminView>("/evaluations?view=campaign"),
  ]);
  return (
    <ScrollPane className="flex-1">
      <PageHeader subtitle={rangeSubtitle(overview.daily)} title="Overview" />
      <div className="px-4 pt-6 pb-10 min-[768px]:px-12">
      <OverviewView
        evals={mapEvalsSummary(evals)}
        kpis={mapKpis(overview)}
        system={mapHealth(health.services)}
        tokens={mapTokenUsage(overview.tokenUsage)}
        unanswered={mapUnanswered(unanswered.questions, overview.generatedAt)}
      />
      </div>
    </ScrollPane>
  );
}
