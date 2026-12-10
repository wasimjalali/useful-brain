import { ArrowRightIcon } from "@/components/icons";
import { Item, ItemGroup } from "@/components/ui/item";
import type { EvalsSummaryView } from "@/lib/contracts/admin-insights-view";

import { SectionHeader } from "./section-header";

const STAT = "flex-col flex-nowrap items-stretch gap-0.5 rounded-none border-0 p-0 text-[length:inherit]";

export function EvalsSummary({
  summary,
  onOpenEvals,
}: {
  summary: EvalsSummaryView;
  onOpenEvals: () => void;
}) {
  return (
    <section className="flex flex-col">
      <SectionHeader
        right={<span className="text-muted-foreground">{`Latest run ${summary.latestRunLabel}`}</span>}
        title="Evals"
      />
      <ItemGroup className="grid grid-cols-2 gap-0 pb-3 pt-3.5">
        <Item className={STAT} role="listitem">
          <span className="text-[22px] font-semibold leading-7 tracking-[-0.02em]">
            {summary.passed}
            <span className="font-medium text-muted-foreground">{`/${summary.total}`}</span>
          </span>
          <span className="text-xs leading-4 text-foreground-3">Questions passed</span>
        </Item>
        <Item className={STAT} role="listitem">
          <span
            className={`text-[22px] font-semibold leading-7 tracking-[-0.02em] ${
              summary.aclLeaks === 0 ? "text-success" : "text-destructive"
            }`}
          >
            {summary.aclLeaks}
          </span>
          <span className="text-xs leading-4 text-foreground-3">ACL leaks</span>
        </Item>
      </ItemGroup>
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
