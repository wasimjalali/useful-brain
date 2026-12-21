import { loadActivityAction } from "@/app/admin-insights-actions";
import { ActivityView } from "@/components/admin/activity/activity-view";
import { PageHeader } from "@/ui/page-header";
import { ScrollPane } from "@/ui/scroll-pane";

import { parseOutcome } from "./mappers";

export const dynamic = "force-dynamic";

export default async function ActivityPage({
  searchParams,
}: {
  searchParams: Promise<{ outcome?: string | string[] }>;
}) {
  const outcome = parseOutcome((await searchParams).outcome);
  const initial = await loadActivityAction({ outcome });
  return (
    <ScrollPane className="flex-1">
      <PageHeader title="Activity" />
      <div className="px-12 pt-6 pb-10">
        <ActivityView initial={initial.ok ? initial.data : null} initialOutcome={outcome} key={outcome} />
      </div>
    </ScrollPane>
  );
}
