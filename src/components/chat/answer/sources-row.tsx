"use client";

import { Source, Sources, SourcesContent } from "@/components/ai-elements/sources";
import type { SourceRefView } from "@/lib/contracts/chat-view";
import { cn } from "@/lib/utils";

import { useCitationBinding } from "../evidence/citation-link";

function SourceChip({ source }: { source: SourceRefView }) {
  const { active, onHover, onClick } = useCitationBinding(source.n);
  const n = source.display ?? source.n;
  // The spaces between the parts aren't drawn (the chip is a flex row), but they keep the visible words apart, so
  // the label contains them in order.
  return (
    <Source
      aria-label={`Source ${n}: ${source.document}, ${source.section}`}
      className="ub-ring inline-flex h-8 max-w-full items-center gap-2 whitespace-nowrap rounded-lg bg-fill px-2.5 shadow-[inset_0_0_0_1px_var(--app-edge)]"
      data-active={active ? "true" : undefined}
      data-opens-evidence="true"
      onBlur={() => onHover(false)}
      onClick={onClick}
      onFocus={() => onHover(true)}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
    >
      <span
        aria-hidden="true"
        className={cn(
          "inline-flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-sm px-[5px] font-mono text-[11px] font-medium leading-none transition-colors duration-[160ms]",
          active ? "bg-primary text-primary-foreground" : "bg-fill-picked text-foreground-3",
        )}
      >
        {n}
      </span>{" "}
      <span className="truncate text-[13px] font-medium text-foreground">{source.document}</span>{" "}
      <span className="truncate text-xs leading-4 text-muted-foreground">{source.section}</span>
    </Source>
  );
}

/** The answer's sources: one chip per cited passage, linked to the evidence inspector. */
export function SourcesRow({ sources }: { sources: SourceRefView[] }) {
  return (
    <Sources className="mb-0 text-inherit">
      <SourcesContent className="mt-0 w-auto flex-row flex-wrap">
        {sources.map((source) => (
          <SourceChip key={source.n} source={source} />
        ))}
      </SourcesContent>
    </Sources>
  );
}
