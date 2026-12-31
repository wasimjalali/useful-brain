import Link from "next/link";

import type { EvalRunRowView } from "@/app/(app)/admin/evals/mappers";
import { Spinner } from "@/components/ui/spinner";
import { Meter } from "@/ui/meter";
import { StatusDot } from "@/ui/status";

import { LocalTime } from "../activity/local-time";
import { runHref } from "./run-href";

/**
 * The newest run, while it's running or when it stopped early, above the last finished one: a new run never takes
 * away the answer the page already has. `open` is when that run is itself the one shown below.
 */
export function RunStatus({ run, open }: { run: EvalRunRowView; open: boolean }) {
  if (run.status === "completed") return null;
  const running = run.status === "running";
  return (
    <section
      aria-label={running ? "Run in progress" : "Interrupted run"}
      className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl bg-fill px-5 py-3 text-sm leading-5 text-foreground"
    >
      {running ? (
        <>
          <Spinner className="text-foreground-3" label="Eval run in progress" />
          <span className="font-medium">{`${run.done} of ${run.total} questions answered`}</span>
          <Meter
            className="w-40 bg-fill-hover"
            label="Eval run progress"
            percent={(run.done / run.total) * 100}
            valueText={`${run.done} of ${run.total}`}
          />
          <span className="text-foreground-3">{`Started by ${run.startedBy}`}</span>
        </>
      ) : (
        <>
          <StatusDot tone="warning" />
          <span>
            {"The run of "}
            <LocalTime at={run.startedAt} />
            {` stopped after ${run.done} of ${run.total} questions. It stops if the library, the app or ${run.startedBy}'s access changes, if today's questions run out or if it gets stuck. Run evals again for a full result.`}
          </span>
        </>
      )}
      {open || run.done === 0 ? null : (
        <Link className="ub-ring ml-auto rounded-xs font-medium underline underline-offset-2 transition-colors duration-(--app-dur-tone) hover:text-foreground-3" href={runHref(run.id)} scroll={false}>
          {running ? "See answers so far" : "See its answers"}
        </Link>
      )}
    </section>
  );
}
