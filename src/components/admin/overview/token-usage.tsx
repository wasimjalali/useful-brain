import type { TokenUsageView } from "@/lib/contracts/admin-insights-view";
import { SectionHeader } from "@/ui/section-header";

export function TokenUsage({ usage }: { usage: TokenUsageView }) {
  return (
    <section aria-label="Tokens" className="flex flex-col">
      <SectionHeader right="This week" title="Tokens" />
      <ul className="m-0 list-none p-0">
        {usage.rows.map((row) => (
          <li className="flex h-10 items-center justify-between gap-3 border-b border-border" key={row.id}>
            <span className="min-w-0 truncate text-sm leading-5 text-foreground-3">{row.name}</span>
            <span className="font-mono text-xs leading-4 whitespace-nowrap text-foreground">{row.detail}</span>
          </li>
        ))}
      </ul>
      {usage.note ? <p className="m-0 pt-2.5 text-xs leading-4 text-muted-foreground">{usage.note}</p> : null}
    </section>
  );
}
