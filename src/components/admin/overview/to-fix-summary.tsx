import type { ToFixSummaryView } from "@/lib/contracts/admin-insights-view";
import { SectionHeader, SectionLink } from "@/ui/section-header";

/** How much there is to fix, and the way there. */
export function ToFixSummary({ summary }: { summary: ToFixSummaryView }) {
  return (
    <section aria-label="To fix" className="flex flex-col">
      <SectionHeader right={<SectionLink href="/admin/to-fix">See all</SectionLink>} title="To fix" />
      <p className="m-0 pt-3.5 text-base leading-5 font-medium text-foreground">{summary.headline}</p>
      {summary.detail ? <p className="m-0 pt-0.5 text-xs leading-4 text-muted-foreground">{summary.detail}</p> : null}
    </section>
  );
}
