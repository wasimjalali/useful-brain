import { EvalRunDetail } from "@/components/admin/evals/eval-run-detail";
import { EvalRuns } from "@/components/admin/evals/eval-runs";
import { HistoricalBenchmark } from "@/components/admin/evals/evals-view";
import { RunEvalsButton } from "@/components/admin/evals/run-evals-button";
import { brainJson } from "@/lib/cf/brain-client";
import type { EvalRunDetailResponse, EvalRunsResponse, EvalsAdminView } from "@/lib/contracts/admin-metrics";
import { MANUAL_EVAL_SET } from "@/lib/eval/manual-eval-set";
import { EmptyState } from "@/ui/empty-state";
import { InlineAlert } from "@/ui/inline-alert";
import { PageHeader } from "@/ui/page-header";
import { ScrollPane } from "@/ui/scroll-pane";

import { mapEvals, mapRunDetail, mapRunRow } from "./mappers";

export const dynamic = "force-dynamic";

const HEADING = "m-0 border-b border-border pb-2.5 text-xs leading-4 font-medium text-muted-foreground";

/** Each section loads on its own: the frozen benchmark still shows when the run history can't load, and the reverse. */
async function settle<T>(load: () => Promise<T>): Promise<{ ok: true; data: T } | { ok: false }> {
  try {
    return { ok: true, data: await load() };
  } catch (error) {
    console.error("evals_section_failed", error instanceof Error ? error.name : "unknown");
    return { ok: false };
  }
}

export default async function EvalsPage({ searchParams }: { searchParams: Promise<{ run?: string }> }) {
  const { run } = await searchParams;
  const [runs, campaign] = await Promise.all([
    settle(async () => (await brainJson<EvalRunsResponse>("/admin/evals/runs")).runs),
    settle(async () => mapEvals(await brainJson<EvalsAdminView>("/evaluations?view=campaign"))),
  ]);
  const rows = runs.ok ? runs.data.map(mapRunRow) : [];
  const selectedId = rows.some((row) => row.id === run) ? run! : (rows[0]?.id ?? null);
  const detail = selectedId
    ? await settle(async () =>
        mapRunDetail(await brainJson<EvalRunDetailResponse>(`/admin/evals/runs/${encodeURIComponent(selectedId)}`)),
      )
    : null;
  const running = rows.some((row) => row.status === "running");

  return (
    <ScrollPane className="flex-1">
      <PageHeader
        actions={<RunEvalsButton questions={MANUAL_EVAL_SET.length} running={!runs.ok || running} />}
        subtitle={`${MANUAL_EVAL_SET.length} questions on the live model and the active generation, run when you ask`}
        title="Evals"
      />
      <div className="flex flex-col gap-14 px-4 pt-6 pb-10 min-[768px]:px-12">
        <section aria-label="Runs" className="flex flex-col gap-6">
          <h2 className={HEADING}>Runs</h2>
          {!runs.ok ? (
            <InlineAlert>{"Couldn't load eval runs. Reload the page to try again."}</InlineAlert>
          ) : rows.length === 0 ? (
            <EmptyState compact description="Run evals to check answers on the live model." title="No eval runs yet" />
          ) : (
            <>
              <EvalRuns runs={rows} selectedId={selectedId} />
              {detail && !detail.ok ? (
                <InlineAlert>{"Couldn't load this run. Reload the page to try again."}</InlineAlert>
              ) : detail?.ok ? (
                <EvalRunDetail detail={detail.data} />
              ) : null}
            </>
          )}
        </section>
        {campaign.ok ? (
          <HistoricalBenchmark view={campaign.data} />
        ) : (
          <InlineAlert>{"Couldn't load the historical benchmark."}</InlineAlert>
        )}
      </div>
    </ScrollPane>
  );
}
