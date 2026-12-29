import type { EvalsSummaryView } from "@/lib/contracts/admin-insights-view";
import { SectionHeader, SectionLink } from "@/ui/section-header";
import { Stat, StatList } from "@/ui/stat";

import { LocalTime } from "../activity/local-time";

function changeText(change: number | null): string | null {
  if (change === null) return null;
  if (change === 0) return "Same as last time";
  return `${Math.abs(change)} ${change > 0 ? "more" : "fewer"} than last time`;
}

/** The newest completed eval run, and whether one is running now. */
export function EvalsSummary({ summary }: { summary: EvalsSummaryView }) {
  const { latest, running } = summary;
  return (
    <section aria-label="Evals" className="flex flex-col">
      <SectionHeader right={<SectionLink href="/admin/evals">Open evals</SectionLink>} title="Evals" />
      {latest ? (
        <div className="flex flex-col gap-3 pt-3.5">
          <StatList>
            <Stat label="Questions passed" note={latest.unchecked ? `${latest.unchecked} couldn't be checked` : changeText(latest.change)} value={latest.total ? `${latest.passed} of ${latest.total}` : "-"} />
            <Stat label="Right documents cited" value={`${latest.expectedCited} of ${latest.expectedSources}`} />
          </StatList>
          <p className="m-0 text-xs leading-4 text-muted-foreground">
            {"Latest run "}
            <LocalTime at={latest.finishedAt} />
            {running ? ", and one is running now" : null}
          </p>
        </div>
      ) : (
        <p className="m-0 pt-3.5 text-sm leading-5 text-foreground-3">
          {running ? "The first run is in progress" : "No eval runs yet"}
        </p>
      )}
    </section>
  );
}
