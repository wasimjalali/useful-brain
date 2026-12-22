"use client";

import { useEffect, type RefObject } from "react";

const BLOCKS = "h2, h3, h4, p, li, tr, pre";

/**
 * What the person is reading and how far below the view's top it is: in px, or as a share of its height once cut off.
 * `start`: with the document at its very start.
 */
type Place = { element: Element; top: number; share: number | null; start: boolean };

function placeIn(scroller: HTMLElement): Place | null {
  const view = scroller.getBoundingClientRect();
  const at = (element: Element): Place => {
    const box = element.getBoundingClientRect();
    const top = box.top - view.top;
    return { element, top, share: top < 0 && box.height > 0 ? top / box.height : null, start: scroller.scrollTop === 0 };
  };
  const passage = scroller.querySelector("[data-landing]");
  const box = passage?.getBoundingClientRect();
  if (passage && box && box.top >= view.top && box.top < view.bottom) return at(passage);
  if (scroller.scrollTop === 0) return null;
  const first = [...scroller.querySelectorAll(BLOCKS)].find((block) => block.getBoundingClientRect().bottom > view.top);
  return first ? at(first) : null;
}

/**
 * Keeps what's being read in place when the reader's width changes and its text wraps anew: Expand, Collapse, the
 * panel's grip, the window. That's the current citation's passage (`data-landing`) while it's on screen, else the first
 * block in view. `landing` says which passage is current: it can change with nothing to scroll.
 */
export function useKeepPlace(pane: RefObject<HTMLElement | null>, ready: boolean, landing: string | null) {
  useEffect(() => {
    const scroller = pane.current?.querySelector<HTMLElement>("[data-slot='scroll-area-viewport']");
    if (!ready || !scroller) return;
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
      const box = place.element.getBoundingClientRect();
      const top = place.share === null ? place.top : place.share * box.height;
      const down = scroller.scrollTop + box.top - scroller.getBoundingClientRect().top;
      // The start of the document stays the start, as long as the passage shows there.
      scroller.scrollTop = place.start && down < scroller.clientHeight ? 0 : down - top;
      kept = scroller.scrollTop;
    });
    scroller.addEventListener("scroll", onScroll, { passive: true });
    observer.observe(scroller);
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      observer.disconnect();
    };
  }, [pane, ready, landing]);
}
