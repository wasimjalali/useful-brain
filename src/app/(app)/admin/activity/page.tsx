import { loadActivityAction, loadChangesAction } from "@/app/admin-insights-actions";
import { ActivitySwitch } from "@/components/admin/activity/activity-switch";
import { ActivityView } from "@/components/admin/activity/activity-view";
import { ChangesView } from "@/components/admin/activity/changes-view";
import { PageHeader } from "@/ui/page-header";
import { ScrollPane } from "@/ui/scroll-pane";

import { parseAdminRange } from "@/lib/contracts/admin-metrics";

import { parseActivityView, parseChangeFilters } from "./changes";
import { parseFeedbackFilter, parseOutcome } from "./mappers";

export const dynamic = "force-dynamic";

export default async function ActivityPage({
  searchParams,
}: {
  searchParams: Promise<
    Partial<Record<"view" | "kind" | "person" | "outcome" | "feedback" | "range", string | string[]>>
  >;
}) {
  const query = await searchParams;
  const view = parseActivityView(query.view);
  return (
    <ScrollPane className="flex-1">
      <PageHeader title="Activity" />
      <div className="px-12 pt-6 pb-10">
        <ActivitySwitch view={view}>{view === "changes" ? await changes(query) : await questions(query)}</ActivitySwitch>
      </div>
    </ScrollPane>
  );
}

type Query = Awaited<Parameters<typeof ActivityPage>[0]["searchParams"]>;

async function changes(query: Query) {
  const filters = parseChangeFilters(query);
  const initial = await loadChangesAction(filters);
  return <ChangesView initial={initial.ok ? initial.data : null} initialFilters={filters} />;
}

async function questions(query: Query) {
  const outcome = parseOutcome(query.outcome);
  const feedback = parseFeedbackFilter(query.feedback);
  const range = parseAdminRange(typeof query.range === "string" ? query.range : null) ?? "7d";
  const initial = await loadActivityAction({ outcome, feedback, range });
  return (
    <ActivityView
      initial={initial.ok ? initial.data : null}
      initialFeedback={feedback}
      initialOutcome={outcome}
      range={range}
    />
  );
}
