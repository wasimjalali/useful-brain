import type { HistoryEntryView } from "@/lib/contracts/admin-manage-view";
import { SectionHeader } from "@/ui/section-header";
import { StatusLabel } from "@/ui/status-label";

function HistoryList({ label, entries, empty }: { label: string; entries: HistoryEntryView[]; empty: string }) {
  return (
    <section aria-label={label} className="flex min-w-0 flex-col">
      <SectionHeader title={label} />
      {entries.length === 0 ? (
        <p className="py-3 text-[13px] leading-5 text-foreground-3">{empty}</p>
      ) : (
        <ul className="flex flex-col">
          {entries.map((entry) => (
            <li className="flex min-w-0 gap-3 border-b border-border py-2.5" key={entry.id}>
              <span className="w-24 shrink-0 text-[13px] leading-5 text-foreground-3">{entry.dateLabel}</span>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="min-w-0 truncate text-[13px] leading-5 font-medium">{entry.title}</span>
                  <StatusLabel tone={entry.tone}>{entry.outcome}</StatusLabel>
                </div>
                {entry.detail || entry.code ? (
                  <p className="m-0 text-xs leading-4 wrap-anywhere text-foreground-3">
                    {entry.detail}
                    {entry.code ? <span className="ml-1.5 font-mono text-[11px]">{entry.code}</span> : null}
                  </p>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Closed drafts and connector syncs, with what went wrong when something did. */
export function SourcesHistory({ drafts, syncs }: { drafts: HistoryEntryView[]; syncs: HistoryEntryView[] }) {
  return (
    <div className="grid gap-x-12 gap-y-8 [grid-template-columns:repeat(auto-fit,minmax(--spacing(80),1fr))]">
      <HistoryList empty="No drafts closed yet." entries={drafts} label="Past drafts" />
      <HistoryList empty="No syncs yet." entries={syncs} label="Past syncs" />
    </div>
  );
}
