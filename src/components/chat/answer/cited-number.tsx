"use client";

import { useEffect, useRef, useState } from "react";

import { CitationChip } from "@/ui/citation-chip";
import { keyboardFocus } from "@/ui/keyboard-focus";

import { HIDDEN_SOURCE } from "../answer-view";
import { useCitationBinding } from "../evidence/citation-link";
import { prefetchQuoteCard, QuoteCard } from "./late-quote-card";

/** How long the pointer rests on a number before its quote card opens, and how long the card waits after it leaves. */
export const QUOTE_OPEN_MS = 180;
export const QUOTE_CLOSE_MS = 140;

/** Closes the quote card that's open now, if one is. Moving to another number swaps the cards without a new wait. */
let closeOpenCard: (() => void) | null = null;

/**
 * A citation number in an answer: a small outlined superscript. Hovering or focusing it opens a quote card under it
 * (above it when there's no room), placed from the number's own box, with the passage and the sentences the answer
 * relied on; the next number swaps the card at once. A click, or the card's Open at passage, opens the reader there.
 * `hidden`: the person can't read its source any more, so its name and its card say that, and a tap opens the card.
 */
export function CitedNumber({ n, display, hidden = false }: { n: number; display: number; hidden?: boolean }) {
  const { active, onHover, onClick, preview } = useCitationBinding(n);
  const [open, setOpen] = useState(false);
  const timer = useRef<number | null>(null);
  const chip = useRef<HTMLButtonElement>(null);
  const passage = open ? preview() : null;

  const clear = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => clear, []);
  const later = (next: boolean, ms: number) => {
    if (next) prefetchQuoteCard();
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

  function openReader() {
    clear();
    if (hidden) {
      prefetchQuoteCard();
      setOpen(true);
      return;
    }
    setOpen(false);
    onClick();
  }

  return (
    <>
      <CitationChip
        active={active}
        {...(hidden ? { "aria-label": `Citation ${display}: ${HIDDEN_SOURCE}` } : {})}
        n={display}
        onBlur={() => later(false, QUOTE_CLOSE_MS)}
        onClick={openReader}
        onFocus={(event) => {
          // Focus that a click gives isn't a request for the card.
          if (keyboardFocus(event.target)) later(true, 0);
        }}
        onHover={onHover}
        onKeyDown={(event) => {
          // An open card hears Escape itself; one still waiting for its code can't. The key then stops here, so it
          // doesn't close the side panel too.
          if (event.key !== "Escape") return;
          if (passage) event.preventDefault();
          clear();
          setOpen(false);
        }}
        onMouseEnter={() => later(true, closeOpenCard ? 0 : QUOTE_OPEN_MS)}
        onMouseLeave={() => later(false, QUOTE_CLOSE_MS)}
        ref={chip}
        variant="sup"
      />
      {passage ? (
        <QuoteCard
          anchor={chip}
          label={`Citation ${display}`}
          onMouseEnter={clear}
          onMouseLeave={() => later(false, QUOTE_CLOSE_MS)}
          onOpenChange={setOpen}
          onOpenReader={openReader}
          passage={passage}
        />
      ) : null}
    </>
  );
}
