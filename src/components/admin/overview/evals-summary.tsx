import { ArrowRightIcon } from "@/components/icons";
import { Item, ItemGroup } from "@/components/ui/item";
import type { EvalsSummaryView } from "@/lib/contracts/admin-insights-view";

import { LocalTime } from "../activity/local-time";
import { SectionHeader } from "./section-header";

const STAT = "flex-col flex-nowrap items-stretch gap-0.5 rounded-none border-0 p-0 text-[length:inherit]";
const VALUE = "text-[22px] font-semibold leading-7 tracking-[-0.02em]";

export function EvalsSummary({
  summary,
  onOpenEvals,
}: {
  summary: EvalsSummaryView;
  onOpenEvals: () => void;
}) {
  const { latest, running } = summary;
  const right = running ? (
    <span className="text-muted-foreground">Running now</span>
  ) : latest ? (
    <span className="text-muted-foreground">
      Latest run <LocalTime at={latest.finishedAt} />
    </span>
  ) : null;
  return (
    <section className="flex flex-col">
      <SectionHeader right={right} title="Evals" />
      {latest ? (
        <ItemGroup className="grid grid-cols-2 gap-0 pb-3 pt-3.5">
          <Item className={STAT} role="listitem">
            <span className={VALUE}>
              {latest.passed}
              <span className="font-medium text-muted-foreground">{`/${latest.total}`}</span>
            </span>
            <span className="text-xs leading-4 text-foreground-3">Questions passed</span>
          </Item>
          <Item className={STAT} role="listitem">
            <span className={VALUE}>
              {latest.expectedCited}
              <span className="font-medium text-muted-foreground">{`/${latest.expectedSources}`}</span>
            </span>
            <span className="text-xs leading-4 text-foreground-3">Expected source cited</span>
          </Item>
        </ItemGroup>
      ) : (
        <p className="m-0 pb-3 pt-3.5 text-[13px] leading-5 text-foreground-3">
          {running ? "The first run is in progress." : "No eval runs yet. Run the check from Evals."}
        </p>
      )}
      <button
        className="ub-ring inline-flex w-max items-center gap-1 rounded-sm text-xs leading-4 font-medium text-foreground-3 transition-colors duration-[120ms] hover:text-foreground"
        onClick={onOpenEvals}
        type="button"
      >
        Open evals
        <ArrowRightIcon className="size-[13px]" />
      </button>
    </section>
  );
}
