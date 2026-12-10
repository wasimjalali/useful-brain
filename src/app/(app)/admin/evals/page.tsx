import { ModelChip } from "@/components/admin/evals/evals-footer";
import { EvalsView } from "@/components/admin/evals/evals-view";
import { PageHeader } from "@/ui/page-header";
import { brainJson } from "@/lib/cf/brain-client";
import type { EvalsAdminView } from "@/lib/contracts/admin-metrics";

import { mapEvals } from "./mappers";
import { ScrollPane } from "@/ui/scroll-pane";

export const dynamic = "force-dynamic";

export default async function EvalsPage() {
  const view = mapEvals(await brainJson<EvalsAdminView>("/evaluations?view=campaign"));
  return (
    <ScrollPane className="flex-1">
      <PageHeader actions={<div className="mb-[23px]"><ModelChip model={view.model} /></div>} subtitle={view.subtitle} title="Evals" />
      <div className="px-4 pt-6 pb-10 min-[768px]:px-12">
        <EvalsView view={view} />
      </div>
    </ScrollPane>
  );
}
