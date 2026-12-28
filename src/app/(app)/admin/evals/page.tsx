import { EvalRuns } from "@/components/admin/evals/eval-runs";
import { HistoricalBenchmark } from "@/components/admin/evals/evals-view";
import { RunEvalsButton } from "@/components/admin/evals/run-evals-button";
import { RunReport } from "@/components/admin/evals/run-report";
import { RunStatus } from "@/components/admin/evals/run-status";
import { ClipboardCheckIcon } from "@/components/icons";
import { brainJson } from "@/lib/cf/brain-client";
import {
  LATEST_EVAL_RUN,
  type EvalRunDetailResponse,
  type EvalRunsResponse,
  type EvalsAdminView,
} from "@/lib/contracts/admin-metrics";
import { MANUAL_EVAL_SET } from "@/lib/eval/manual-eval-set";
import { AppError } from "@/lib/rag/app-errors";
import { PageHeader } from "@/ui/page-header";
import { Panel, PANEL_TITLE } from "@/ui/panel";
import { RetryAlert } from "@/ui/retry-alert";
import { ScrollPane } from "@/ui/scroll-pane";

import { mapEvals, mapRunDetail, mapRunHistory, mapRunRows } from "./mappers";

export const dynamic = "force-dynamic";

/** Each section loads on its own: the frozen benchmark still shows when the run history can't load, and the reverse. */
async function settle<T>(load: () => Promise<T>): Promise<{ ok: true; data: T } | { ok: false }> {
  try {
    return { ok: true, data: await load() };
  } catch (error) {
    console.error("evals_section_failed", error instanceof Error ? error.name : "unknown");
    return { ok: false };
  }
}

const readRun = (id: string) => brainJson<EvalRunDetailResponse>(`/admin/evals/runs/${encodeURIComponent(id)}`);

/** The run the page most likely opens; null when there's no such run (no runs yet, or an old address). */
async function readRunIfAny(id: string): Promise<EvalRunDetailResponse | null> {
  try {
    return await readRun(id);
  } catch (error) {
    if (error instanceof AppError && error.code === "NOT_FOUND") return null;
    throw error;
  }
}

export default async function EvalsPage({ searchParams }: { searchParams: Promise<{ run?: string }> }) {
  const { run } = await searchParams;
  // The open run is asked for beside the list, not after it: each read in a row makes a first visit slower.
  const asked = run || LATEST_EVAL_RUN;
  const [runs, opened, campaign] = await Promise.all([
    settle(async () => (await brainJson<EvalRunsResponse>("/admin/evals/runs")).runs),
    settle(() => readRunIfAny(asked)),
    settle(async () => mapEvals(await brainJson<EvalsAdminView>("/evaluations?view=campaign"))),
  ]);
  const list = runs.ok ? runs.data : [];
  const rows = mapRunRows(list);
  const newest = rows[0];
  // The page opens on the newest finished run, so a run in progress doesn't hide the last full result.
  const latest = rows.find((row) => row.status === "completed") ?? newest;
  const selected = rows.find((row) => row.id === run) ?? latest;
  // Read again when the list settles on another run (the address named one that isn't there) or on newer progress: a
  // report older than the list would still say running after the page stopped polling.
  const read = opened.ok ? opened.data : null;
  const current =
    read && read.run.id === selected?.id && read.run.status === selected.status && read.run.done === selected.done;
  // A failed read of the run to show isn't tried twice; a failed read of any other says nothing about this one.
  const failed = !opened.ok && (asked === LATEST_EVAL_RUN || asked === selected?.id);
  const detail =
    selected && !failed
      ? await settle(async () => mapRunDetail(current ? read : await readRun(selected.id), list))
      : null;
  const running = rows.some((row) => row.status === "running");

  return (
    <ScrollPane className="flex-1">
      <PageHeader
        actions={<RunEvalsButton questions={MANUAL_EVAL_SET.length} running={running} unavailable={!runs.ok} />}
        subtitle={`${MANUAL_EVAL_SET.length} questions on the live model and the active generation, run when you ask`}
        title="Evals"
      />
      <div className="flex flex-col gap-5 px-12 pt-6 pb-10">
        {!runs.ok ? (
          <RetryAlert>{"Couldn't load eval runs."}</RetryAlert>
        ) : !newest || !selected ? (
          <Panel className="flex-row items-center gap-4 py-5" label="Runs">
            <span className="grid size-10 flex-none place-items-center rounded-lg bg-fill text-foreground-3">
              <ClipboardCheckIcon className="size-5" />
            </span>
            <span className="flex min-w-0 flex-col gap-0.5">
              <h2 className={PANEL_TITLE}>No eval runs yet</h2>
              <span className="text-sm leading-5 text-foreground-3">
                {`A run asks ${MANUAL_EVAL_SET.length} questions and checks that each answer cites the right document, or says when there isn't enough evidence.`}
              </span>
            </span>
          </Panel>
        ) : (
          <>
            <RunStatus open={newest.id === selected.id} run={newest} />
            {detail?.ok ? (
              <RunReport
                detail={detail.data}
                history={mapRunHistory(list)}
                key={detail.data.id}
                latest={selected.status === "completed" && selected.id === latest?.id}
              />
            ) : (
              <RetryAlert>{"Couldn't load this run."}</RetryAlert>
            )}
            <Panel label="Runs">
              <h2 className={PANEL_TITLE}>Runs</h2>
              <EvalRuns runs={rows} selectedId={selected.id} />
            </Panel>
          </>
        )}
        {campaign.ok ? (
          <HistoricalBenchmark view={campaign.data} />
        ) : (
          <RetryAlert>{"Couldn't load the historical benchmark."}</RetryAlert>
        )}
      </div>
    </ScrollPane>
  );
}
