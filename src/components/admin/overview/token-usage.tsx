import type { TokenUsageView } from "@/lib/contracts/admin-insights-view";
import { SectionHeader } from "@/ui/section-header";

export function TokenUsage({ usage }: { usage: TokenUsageView }) {
  return (
    <section aria-label="Usage" className="flex flex-col">
      <SectionHeader right="This week" title="Usage" />
      <ul className="m-0 list-none p-0">
        {usage.rows.map((row) => (
          // In a narrow column the figures go under the name, so neither is cut.
          <li className="flex min-h-10 flex-wrap items-center justify-between gap-x-3 border-b border-border py-2" key={row.id}>
            <span className="min-w-0 text-sm leading-5 text-foreground-3">{row.name}</span>
            <span className="ml-auto font-mono text-xs leading-4 whitespace-nowrap text-foreground">{row.detail}</span>
          </li>
        ))}
      </ul>
      {usage.note ? <p className="m-0 pt-2.5 text-xs leading-4 text-muted-foreground">{usage.note}</p> : null}
    </section>
  );
}
