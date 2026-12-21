import type { FactView } from "@/lib/contracts/admin-insights-view";
import { SectionHeader, SectionLink } from "@/ui/section-header";
import { StatusDot } from "@/ui/status";

/** The knowledge base at a glance: what readers are served, and how it's searched. */
export function KnowledgeBase({ facts }: { facts: FactView[] }) {
  return (
    <section className="flex flex-col">
      <SectionHeader right={<SectionLink href="/admin/sources">Open sources</SectionLink>} title="Knowledge base" />
      <ul aria-label="Knowledge base" className="m-0 list-none p-0">
        {facts.map((fact) => (
          <li className="flex h-10 items-center justify-between gap-3 border-b border-border text-sm leading-5" key={fact.label}>
            <span className="text-foreground-3">{fact.label}</span>
            <span className="flex items-center gap-2 font-medium text-foreground">
              {fact.live !== undefined ? <StatusDot tone={fact.live ? "success" : "muted"} /> : null}
              {fact.value}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
