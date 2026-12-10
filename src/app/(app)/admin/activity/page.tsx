import { loadActivityAction } from "@/app/admin-insights-actions";
import { ActivityView } from "@/components/admin/activity/activity-view";
import { PageHeader } from "@/ui/page-header";
import { ScrollPane } from "@/ui/scroll-pane";

export const dynamic = "force-dynamic";

export default async function ActivityPage() {
  const initial = await loadActivityAction({ outcome: "all" });
  return (
    <ScrollPane className="flex-1">
      <PageHeader title="Activity" />
      <div className="px-4 pt-6 pb-10 min-[768px]:px-12">
        <ActivityView initial={initial.ok ? initial.data : null} />
      </div>
    </ScrollPane>
  );
}
