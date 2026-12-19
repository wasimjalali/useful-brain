import type { FactView } from "@/lib/contracts/admin-insights-view";

/** The knowledge base at a glance, as one hairline row of label and value pairs. */
export function FactsStrip({ facts }: { facts: FactView[] }) {
  return (
    <ul
      aria-label="Knowledge base"
      className="m-0 flex list-none flex-wrap gap-x-10 gap-y-3 border-y border-border px-1 py-3.5"
    >
      {facts.map((fact) => (
        <li className="flex flex-col gap-0.5" key={fact.label}>
          <span className="text-xs leading-4 text-muted-foreground">{fact.label}</span>
          <span className="flex items-center gap-1.5 text-[14px] leading-5 font-medium text-foreground">
            {fact.live !== undefined ? (
              <span
                aria-hidden="true"
                className={fact.live ? "size-1.5 rounded-full bg-success" : "size-1.5 rounded-full bg-muted-foreground"}
                data-live={fact.live ? "" : undefined}
              />
            ) : null}
            {fact.value}
          </span>
        </li>
      ))}
    </ul>
  );
}
