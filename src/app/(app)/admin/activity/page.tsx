import { loadActivityAction } from "@/app/admin-insights-actions";
import { ActivityView } from "@/components/admin/activity/activity-view";
import { PageHeader } from "@/ui/page-header";
import { ScrollPane } from "@/ui/scroll-pane";

import { parseAdminRange } from "@/lib/contracts/admin-metrics";

import { parseFeedbackFilter, parseOutcome } from "./mappers";

export const dynamic = "force-dynamic";

export default async function ActivityPage({
  searchParams,
}: {
  searchParams: Promise<{ outcome?: string | string[]; feedback?: string | string[]; range?: string | string[] }>;
}) {
  const query = await searchParams;
  const outcome = parseOutcome(query.outcome);
  const feedback = parseFeedbackFilter(query.feedback);
  const range = parseAdminRange(typeof query.range === "string" ? query.range : null) ?? "7d";
  const initial = await loadActivityAction({ outcome, feedback, range });
  return (
    <ScrollPane className="flex-1">
      <PageHeader title="Activity" />
      <div className="px-12 pt-6 pb-10">
        <ActivityView
          initial={initial.ok ? initial.data : null}
          initialFeedback={feedback}
          initialOutcome={outcome}
          range={range}
        />
      </div>
    </ScrollPane>
  );
}
