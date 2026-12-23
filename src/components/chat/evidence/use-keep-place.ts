"use client";

import { useContext, useEffect, type RefObject } from "react";

import { PanelMemoryContext } from "@/components/shell/shell-context";

/** The sections' blocks only: the lines above them differ between the panel and the sheet. */
const BLOCKS = "[data-section] :is(h2, h3, h4, p, li, tr, pre)";

/**
 * What the person is reading and how far below the view's top it is: in px, or as a share of its height once cut off.
 * `block`: which of the sections' blocks it is, or null for the current citation's passage. `start`: with the document
 * at its very start.
 */
type Place = { element: Element; block: number | null; top: number; share: number | null; start: boolean };

function placeIn(scroller: HTMLElement): Place | null {
  const view = scroller.getBoundingClientRect();
  const at = (element: Element, block: number | null): Place => {
    const box = element.getBoundingClientRect();
    const top = box.top - view.top;
    const share = top < 0 && box.height > 0 ? top / box.height : null;
    return { element, block, top, share, start: scroller.scrollTop === 0 };
  };
  const passage = scroller.querySelector("[data-landing]");
  const box = passage?.getBoundingClientRect();
  if (passage && box && box.top >= view.top && box.top < view.bottom) return at(passage, null);
  if (scroller.scrollTop === 0) return null;
  const blocks = [...scroller.querySelectorAll(BLOCKS)];
  const first = blocks.findIndex((block) => block.getBoundingClientRect().bottom > view.top);
  return first < 0 ? null : at(blocks[first], first);
}

/** Scrolls so the place shows where it did, in the text as it wraps now. */
function putBack(scroller: HTMLElement, place: Place, element: Element) {
  const box = element.getBoundingClientRect();
  const top = place.share === null ? place.top : place.share * box.height;
  const down = scroller.scrollTop + box.top - scroller.getBoundingClientRect().top;
  // The start of the document stays the start, as long as the passage shows there.
  scroller.scrollTop = place.start && down < scroller.clientHeight ? 0 : down - top;
}

/** What a reader that moved to the other side of 1200px leaves for the one that replaces it. */
type Left = { landing: string | null; place: Place | null };

/** Puts a newly mounted reader where the one it replaces was. */
function takeOver(scroller: HTMLElement, { place }: Left) {
  // No place was being read: the document was at its start.
  if (!place) {
    scroller.scrollTop = 0;
    return;
  }
  const element =
    place.block === null ? scroller.querySelector("[data-landing]") : scroller.querySelectorAll(BLOCKS)[place.block];
  if (element) putBack(scroller, place, element);
}

/**
 * Keeps what's being read in place when the reader's width changes and its text wraps anew: Expand, Collapse, the
 * panel's grip, the window. That's the current citation's passage (`data-landing`) while it's on screen, else the first
 * block in view. `landing` says which passage is current: it can change with nothing to scroll. Crossing 1200px mounts
 * the reader again, in the panel's other host: the place is handed over through the panel's memory.
 *
 * Call it after the effects that scroll on mount, so the handed-over place wins.
 */
export function useKeepPlace(pane: RefObject<HTMLElement | null>, ready: boolean, landing: string | null) {
  // Null for a reader outside the shell's panel, which nothing moves.
  const memory = useContext(PanelMemoryContext);
  useEffect(() => {
    const scroller = pane.current?.querySelector<HTMLElement>("[data-slot='scroll-area-viewport']");
    if (!ready || !scroller) return;
    const host = memory?.host();
    const left = memory?.take() as Left | null | undefined;
    if (left && left.landing === landing) takeOver(scroller, left);
    let width = scroller.clientWidth;
    let place = placeIn(scroller);
    let kept: number | null = null;
    const onScroll = () => {
      // Only the person moves the place. Not the browser, cutting the scroll at a new width before the observer hears of
      // it, nor the observer, which may only get near it (the end of the document).
      if (scroller.clientWidth !== width || scroller.scrollTop === kept) return;
      kept = null;
      place = placeIn(scroller);
    };
    const observer = new ResizeObserver(() => {
      if (scroller.clientWidth === width) return;
      width = scroller.clientWidth;
      if (!place?.element.isConnected) return;
      putBack(scroller, place, place.element);
      kept = scroller.scrollTop;
    });
    scroller.addEventListener("scroll", onScroll, { passive: true });
    observer.observe(scroller);
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      observer.disconnect();
      if (memory && memory.host() !== host) memory.leave({ landing, place } satisfies Left);
    };
  }, [pane, ready, landing, memory]);
}
