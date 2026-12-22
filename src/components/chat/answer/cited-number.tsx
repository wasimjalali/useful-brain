"use client";

import { useEffect, useRef, useState } from "react";

import { Markdown } from "@/components/markdown/markdown";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { Button } from "@/ui/button";
import { CitationChip } from "@/ui/citation-chip";
import { Highlight } from "@/ui/highlight";

import { useCitationBinding } from "../evidence/citation-link";
import { ReviewOverdue } from "../evidence/review-overdue";
import { highlightRanges } from "../highlight-ranges";

/** How long the pointer rests on a number before its quote card opens, and how long the card waits after it leaves. */
export const QUOTE_OPEN_MS = 180;
export const QUOTE_CLOSE_MS = 140;

/** Closes the quote card that's open now, if one is. Moving to another number swaps the cards without a new wait. */
let closeOpenCard: (() => void) | null = null;

function keyboardFocus(element: Element): boolean {
  try {
    return element.matches(":focus-visible");
  } catch {
    // An engine without :focus-visible: treat every focus as the keyboard's, so the card still opens for it.
    return true;
  }
}

/**
 * A citation number in an answer: a small outlined superscript. Hovering or focusing it opens a quote card under it
 * (above it when there's no room), placed from the number's own box, with the passage and the sentences the answer
 * relied on; the next number swaps the card at once. A click, or the card's Open at passage, opens the reader there.
 */
export function CitedNumber({ n, display }: { n: number; display: number }) {
  const { active, onHover, onClick, preview } = useCitationBinding(n);
  const [open, setOpen] = useState(false);
  const timer = useRef<number | null>(null);
  const quote = useRef<HTMLDivElement>(null);
  const passage = open ? preview() : null;

  const clear = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => clear, []);
  const later = (next: boolean, ms: number) => {
    clear();
    timer.current = window.setTimeout(() => setOpen(next), ms);
  };

  useEffect(() => {
    if (!open) return;
    const close = () => {
      clear();
      setOpen(false);
    };
    closeOpenCard?.();
    closeOpenCard = close;
    return () => {
      if (closeOpenCard === close) closeOpenCard = null;
    };
  }, [open]);

  // The relied-on sentence can sit deep in a long passage: bring it into the card's view.
  useEffect(() => {
    const box = quote.current;
    const mark = box?.querySelector<HTMLElement>("mark");
    if (!box || !mark) return;
    box.scrollTop = Math.max(0, mark.offsetTop - box.offsetTop - 24);
    // Once per opening (and per passage), so a card the reader has scrolled stays where they put it.
  }, [open, passage?.text]);

  function openReader() {
    clear();
    setOpen(false);
    onClick();
  }

  return (
    <Popover onOpenChange={setOpen} open={open && passage !== null}>
      <PopoverAnchor asChild>
        <CitationChip
          active={active}
          n={display}
          onBlur={() => later(false, QUOTE_CLOSE_MS)}
          onClick={openReader}
          onFocus={(event) => {
            // Focus that a click gives isn't a request for the card.
            if (keyboardFocus(event.target)) later(true, 0);
          }}
          onHover={onHover}
          onMouseEnter={() => later(true, closeOpenCard ? 0 : QUOTE_OPEN_MS)}
          onMouseLeave={() => later(false, QUOTE_CLOSE_MS)}
          variant="sup"
        />
      </PopoverAnchor>
      {passage ? (
        <PopoverContent
          align="start"
          aria-label={`Citation ${display}`}
          className="flex w-[380px] flex-col p-0"
          collisionPadding={12}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onMouseEnter={clear}
          onMouseLeave={() => later(false, QUOTE_CLOSE_MS)}
          onOpenAutoFocus={(event) => event.preventDefault()}
          side="bottom"
        >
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
          <div className="flex justify-end px-2.5 pt-2.5 pb-2.5">
            <Button onClick={openReader} size={32} variant="ghost">
              Open at passage
            </Button>
          </div>
        </PopoverContent>
      ) : null}
    </Popover>
  );
}
