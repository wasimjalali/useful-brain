import { Item, ItemGroup } from "@/components/ui/item";
import type { TokenUsageView } from "@/lib/contracts/admin-insights-view";

import { SectionHeader } from "./section-header";

const ROW = "h-10 flex-nowrap gap-2.5 rounded-none border-0 border-b border-border p-0 text-[length:inherit]";

export function TokenUsage({ usage }: { usage: TokenUsageView }) {
  return (
    <section aria-label="Tokens" className="flex flex-col">
      <SectionHeader right={<span className="text-muted-foreground">This week</span>} title="Tokens" />
      <ItemGroup className="gap-0">
        {usage.rows.map((row) => (
          <Item className={ROW} key={row.id} role="listitem">
            <span className="flex-1 text-[13px] text-foreground">{row.name}</span>
            <span className="font-mono text-xs leading-4 tabular-nums text-foreground-3">{row.detail}</span>
          </Item>
        ))}
      </ItemGroup>
      {usage.note ? <p className="m-0 pt-2.5 text-xs leading-4 text-muted-foreground">{usage.note}</p> : null}
    </section>
  );
}
