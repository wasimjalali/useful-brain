import { RotateCcwIcon } from "@/components/icons";
import type { HistoryEntryView, PastGenerationView } from "@/lib/contracts/admin-manage-view";
import { Button } from "@/ui/button";
import { StatusLabel } from "@/ui/status-label";
import { Tip } from "@/ui/tip";

import { SectionHeader } from "../overview/section-header";

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** Generations that were live before and are kept, newest first, each one a roll back away. */
export function PastGenerations({
  generations,
  busy,
  onRollback,
}: {
  generations: PastGenerationView[];
  busy: boolean;
  onRollback: (generation: PastGenerationView) => void;
}) {
  return (
    <section aria-label="Past generations" className="flex flex-col">
      <SectionHeader title="Past generations" />
      {generations.length === 0 ? (
        <p className="py-3 text-[13px] leading-5 text-foreground-3">
          None yet. The generation a promotion replaces shows here.
        </p>
      ) : (
        <ul className="flex flex-col">
          {generations.map((generation) => (
            <li className="flex items-center gap-3 border-b border-border py-2.5" key={generation.id}>
              <span className="text-[13px] leading-5 font-medium">{generation.liveLabel}</span>
              <span className="text-[13px] leading-5 text-foreground-3">
                {plural(generation.documents, "document")} · {plural(generation.chunks, "chunk")}
                {generation.promotedBy ? ` · promoted by ${generation.promotedBy}` : ""}
              </span>
              <span className="flex-1" />
              <Button
                disabled={busy}
                icon={<RotateCcwIcon className="size-3.5" />}
                onClick={() => onRollback(generation)}
                size={32}
                variant="secondary"
              >
                Roll back
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function HistoryList({ label, entries, empty }: { label: string; entries: HistoryEntryView[]; empty: string }) {
  return (
    <section aria-label={label} className="flex min-w-0 flex-col">
      <SectionHeader title={label} />
      {entries.length === 0 ? (
        <p className="py-3 text-[13px] leading-5 text-foreground-3">{empty}</p>
      ) : (
        <ul className="flex flex-col">
          {entries.map((entry) => (
            <li className="flex min-w-0 items-center gap-3 border-b border-border py-2.5" key={entry.id}>
              <span className="w-24 shrink-0 text-[13px] leading-5 text-foreground-3">{entry.dateLabel}</span>
              <span className="min-w-0 shrink truncate text-[13px] leading-5 font-medium">{entry.title}</span>
              <StatusLabel tone={entry.tone}>{entry.outcome}</StatusLabel>
              {entry.detail || entry.code ? (
                <Tip text={[entry.detail, entry.code].filter(Boolean).join(" ")}>
                  <span className="min-w-0 flex-1 truncate text-xs leading-4 text-foreground-3">
                    {entry.detail}
                    {entry.code ? <span className="ml-1.5 font-mono text-[11px]">{entry.code}</span> : null}
                  </span>
                </Tip>
              ) : null}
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
    <div className="grid grid-cols-2 gap-8">
      <HistoryList empty="No drafts closed yet." entries={drafts} label="Past drafts" />
      <HistoryList empty="No syncs yet." entries={syncs} label="Past syncs" />
    </div>
  );
}
