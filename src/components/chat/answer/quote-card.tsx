"use client";

import { useEffect, useRef, type RefObject } from "react";

import { Markdown } from "@/components/markdown/markdown";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { Button } from "@/ui/button";
import { Highlight } from "@/ui/highlight";

import type { CitationPreview } from "../evidence/citation-link";
import { ReviewOverdue } from "../evidence/review-overdue";
import { highlightRanges } from "../highlight-ranges";

/**
 * A citation's quote card, open for as long as it's mounted, placed from the number it belongs to (`anchor`). Its code
 * loads after the page (late-quote-card.tsx).
 */
export function QuoteCard({
  anchor,
  label,
  onMouseEnter,
  onMouseLeave,
  onOpenChange,
  onOpenReader,
  passage,
}: {
  anchor: RefObject<HTMLButtonElement | null>;
  label: string;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onOpenChange: (open: boolean) => void;
  onOpenReader: () => void;
  passage: CitationPreview;
}) {
  return (
    <Popover onOpenChange={onOpenChange} open>
      <PopoverAnchor virtualRef={anchor as RefObject<HTMLButtonElement>} />
      <PopoverContent
        align="start"
        aria-label={label}
        className={passage.hidden ? "w-auto p-0" : "flex w-[380px] flex-col p-0"}
        collisionPadding={12}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
        onOpenAutoFocus={(event) => event.preventDefault()}
        side="bottom"
      >
        {passage.hidden ? (
          <p className="m-0 px-3.5 py-3 text-[13px] leading-[17px] text-foreground-3">{passage.document}</p>
        ) : (
          <>
            <div className="flex min-w-0 flex-col px-3.5 pt-3 pb-2.5 leading-[17px]">
              <span className="truncate text-[13px] font-semibold text-foreground">{passage.document}</span>
              <span className="truncate text-xs text-muted-foreground">{passage.section}</span>
              {passage.effective || passage.reviewOverdue ? (
                <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 pt-1.5 text-xs text-muted-foreground">
                  {passage.effective}
                  {passage.reviewOverdue ? <ReviewOverdue /> : null}
                </span>
              ) : null}
            </div>
            <Quote passage={passage} />
            <div className="flex justify-end px-2.5 pt-2.5 pb-2.5">
              <Button onClick={onOpenReader} size={32} variant="ghost">
                Open at passage
              </Button>
            </div>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** The passage, scrolled to the first sentence the answer relied on: it can sit deep in a long one. */
function Quote({ passage }: { passage: CitationPreview }) {
  const quote = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = quote.current;
    const mark = box?.querySelector<HTMLElement>("mark");
    if (!box || !mark) return;
    box.scrollTop = Math.max(0, mark.offsetTop - box.offsetTop - 24);
    // Once per opening (and per passage), so a card the reader has scrolled stays where they put it.
  }, [passage.text]);
  return (
    <div className="ub-quote">
      <div aria-label="Passage" className="ub-quote-text scroll-fade" ref={quote} role="group" tabIndex={0}>
        <Markdown
          className="text-foreground-3"
          look="passage"
          marks={highlightRanges(passage.text, passage.citing).map((range, id) => ({ kind: "highlight", start: range.start, end: range.end, id }))}
          renderers={{ highlight: (_id, _first, children) => <Highlight active>{children}</Highlight> }}
          text={passage.text}
        />
      </div>
    </div>
  );
}
