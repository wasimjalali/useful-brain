import Link from "next/link";

import { FULL_CHECK_DAY, type EvalHistoryPoint, type EvalRunDetailView } from "@/app/(app)/admin/evals/mappers";
import { cn } from "@/lib/utils";
import { ColumnChart } from "@/ui/column-chart";
import { HEADLINE, Panel } from "@/ui/panel";
import { Stat, StatList } from "@/ui/stat";
import { StatusDot } from "@/ui/status";

import { LocalTime } from "../activity/local-time";
import { RunCases } from "./run-cases";
import { runHref } from "./run-href";

const KIND = { running: "Run in progress", completed: "Earlier run", interrupted: "Interrupted run" } as const;

/**
 * One run, answering "is quality fine, and did it change?" from the top down: the score, what flipped and what else
 * changed since the run before, the figures behind it, then its questions with the failures first. The trend beside
 * the score also picks the run to show.
 */
export function RunReport({
  detail,
  history,
  latest,
}: {
  detail: EvalRunDetailView;
  history: EvalHistoryPoint[];
  /** This is the newest completed run, the one the page opens on. */
  latest: boolean;
}) {
  const { change } = detail;
  return (
    <Panel className="gap-6 py-5" label="Run detail">
      <div className="flex flex-wrap items-start justify-between gap-x-10 gap-y-5">
        <div className="flex min-w-72 flex-1 flex-col">
          <p className="m-0 flex flex-wrap gap-x-1.5 text-xs leading-4 text-muted-foreground">
            <span>
              {`${latest ? "Latest run" : KIND[detail.status]} · `}
              <LocalTime at={detail.startedAt} />
              {` · ${detail.startedBy}`}
            </span>
            {latest ? null : (
              <Link
                className="ub-ring rounded-xs text-foreground underline underline-offset-2 transition-colors duration-(--app-dur-tone) hover:text-foreground-3"
                href="/admin/evals"
                scroll={false}
              >
                Show the latest run
              </Link>
            )}
          </p>
          <h2 className={cn(HEADLINE, "mt-1.5")}>{detail.headline}</h2>
          {change ? (
            <div className="mt-1.5 flex items-baseline gap-2 text-sm leading-5 text-foreground">
              <StatusDot tone={change.tone} />
              <div className="min-w-0">
                <p className="m-0">
                  {`${change.text} `}
                  <LocalTime at={change.previousAt} />
                </p>
                {detail.differences ? <p className="m-0 text-foreground-3">{detail.differences}</p> : null}
              </div>
            </div>
          ) : detail.status === "completed" ? (
            <p className="mt-1.5 mb-0 text-sm leading-5 text-foreground-3">No earlier run asked the same questions with the same answer key.</p>
          ) : null}
          <p className="mt-3 mb-0 max-w-prose text-sm leading-5 text-foreground-3">{detail.scope}</p>
        </div>
        {history.length > 0 ? (
          <div className="flex max-w-72 min-w-0 flex-col gap-2">
            <span aria-hidden="true" className="text-xs leading-4 text-muted-foreground">
              Passed, by run
            </span>
            <ColumnChart
              columns={history.map((run) => ({
                id: run.id,
                percent: run.percent,
                value: run.value,
                name: <LocalTime at={run.startedAt} />,
                current: run.id === detail.id,
                href: runHref(run.id),
              }))}
              label="Questions passed in each completed run, oldest first"
            />
          </div>
        ) : null}
      </div>
      <StatList className="border-y border-border py-4">
        <Stat label="Right documents cited" note={detail.expectedCited.note} value={detail.expectedCited.value} />
        {detail.fullCheck ? <Stat label="Full check scored" note={`Same questions, ${FULL_CHECK_DAY}`} value={detail.fullCheck} /> : null}
        <Stat label="Median answer" note={detail.latency.note} value={detail.latency.value} />
        <Stat hint={detail.modelId} label="Model" value={detail.model} />
        <Stat hint={detail.generationId} label="Generation" mono value={detail.generation} />
      </StatList>
      <RunCases detail={detail} />
      {detail.versions ? (
        <p className="m-0 text-xs leading-4 text-muted-foreground">
          {"Prompt and retrieval versions: "}
          <span className="font-mono text-2xs wrap-anywhere">{detail.versions}</span>
        </p>
      ) : null}
    </Panel>
  );
}
