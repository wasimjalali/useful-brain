import type { EvalRunView } from "@/lib/contracts/admin-insights-view";
import { ColumnChart } from "@/ui/column-chart";

function describe(runs: EvalRunView[]): string {
  const first = runs[0];
  const last = runs[runs.length - 1];
  if (!first || !last) return "Pass rate by run: no runs";
  if (first === last)
    return `Pass rate by run: ${last.passed} of ${last.total} at ${last.name}`;
  return `Pass rate by run, from ${first.passed} of ${first.total} at ${first.name} to ${last.passed} of ${last.total} at ${last.name}`;
}

/** One column per benchmark run, the latest in ink, each with its score and name. Heights are true shares of 100%. */
export function RunsChart({ runs }: { runs: EvalRunView[] }) {
  return (
    <ColumnChart
      className="[--column-height:--spacing(28)]"
      columns={runs.map((run, index) => {
        const percent = run.total ? (run.passed / run.total) * 100 : 0;
        return {
          id: run.id,
          percent,
          value: `${run.passed} of ${run.total} passed (${Math.round(percent)}%)`,
          short: `${run.passed}/${run.total}`,
          name: run.name,
          current: index === runs.length - 1,
        };
      })}
      label={describe(runs)}
      labels
    />
  );
}
