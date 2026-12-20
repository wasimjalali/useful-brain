import type { EvalRunView } from "@/lib/contracts/admin-insights-view";

/** The chart's floor and ceiling, as pass rates: every run sits between them, so a 60% run draws a stub. */
const LO = 60;
const HI = 100;
/** The tallest bar, in pixels, and the shortest, so a run at or under the floor still shows. */
const MAX_BAR = 120;
const MIN_BAR = 6;

export function barHeight(passed: number, total: number): number {
  const rate = total ? (passed / total) * 100 : LO;
  const scaled =
    ((Math.min(Math.max(rate, LO), HI) - LO) / (HI - LO)) * MAX_BAR;
  return Math.max(MIN_BAR, Math.round(scaled));
}

function describe(runs: EvalRunView[]): string {
  const first = runs[0];
  const last = runs[runs.length - 1];
  if (!first || !last) return "Pass rate by run: no runs";
  if (first === last)
    return `Pass rate by run: ${last.passed} of ${last.total} at ${last.name}`;
  return `Pass rate by run, from ${first.passed} of ${first.total} at ${first.name} to ${last.passed} of ${last.total} at ${last.name}`;
}

/**
 * One bar per benchmark run, the latest in ink, each with its score above and its name below (up to two lines, in a
 * fixed-height row so every bar starts on the same baseline). Seven "118/120" scores need a 368px chart; below that the
 * score drops its total (the chart's label keeps both).
 */
export function RunsChart({ runs }: { runs: EvalRunView[] }) {
  return (
    <div className="@container">
      <div
        aria-label={describe(runs)}
        className="flex h-[192px] items-end gap-2 pt-2"
        role="img"
      >
        {runs.map((run, i) => {
          const latest = i === runs.length - 1;
          return (
            <div
              className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5"
              key={run.id}
            >
              <span className="font-mono text-[10.5px] leading-4 text-foreground-3">
                {run.passed}
                <span className="hidden @min-[368px]:inline">{`/${run.total}`}</span>
              </span>
              <span
                className={`block w-full max-w-[34px] rounded-t-md rounded-b-xs ${latest ? "bg-foreground" : "bg-fill-hover"}`}
                data-latest={latest ? "true" : "false"}
                data-testid="run-bar"
                style={{ height: barHeight(run.passed, run.total) }}
              />
              <span className="line-clamp-2 h-8 max-w-full text-center text-[11px] leading-4 break-words text-muted-foreground">
                {run.name}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
