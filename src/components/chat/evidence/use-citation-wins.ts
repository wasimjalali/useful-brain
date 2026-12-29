"use client";

import { useEffect, useRef, type RefObject } from "react";

/**
 * Makes a citation's scroll win over one already running (Home, then a citation at once). The browser may run a
 * keyboard scroll on its own thread and let it finish over the citation's, which leaves the passage low. So when a place
 * is picked mid-scroll, the reader goes there again each time a scroll ends, until a second after one ends with the place
 * already where it should be. Anything the person does with the pointer, wheel or keyboard ends it at once.
 *
 * `target` selects the place in the pane (null: nowhere to go); `pick` changes with each pick.
 */
export function useCitationWins(pane: RefObject<HTMLElement | null>, target: string | null, pick: string) {
  const scrolling = useRef(false);
  const viewport = () => pane.current?.querySelector<HTMLElement>("[data-slot='scroll-area-viewport']") ?? null;

  useEffect(() => {
    const scroller = viewport();
    if (!scroller) return;
    const onScroll = () => void (scrolling.current = true);
    const onEnd = () => void (scrolling.current = false);
    scroller.addEventListener("scroll", onScroll, { passive: true });
    scroller.addEventListener("scrollend", onEnd);
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      scroller.removeEventListener("scrollend", onEnd);
    };
    // The reader's scroller stays the same element for its whole life.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const scroller = viewport();
    if (!scroller || !target || !scrolling.current) return;
    const stop = new AbortController();
    const { signal } = stop;
    const land = () => {
      const before = scroller.scrollTop;
      // At once, not smoothly: whether the view moved says whether the place was already right.
      scroller.querySelector(target)?.scrollIntoView({ block: "start", behavior: "instant" });
      // Not yet: that may be the citation's own scroll ending, with the older one still to move the view (#536). But soon,
      // so a screen reader's later scroll, which sends none of the events below, stands.
      if (scroller.scrollTop === before) setTimeout(() => stop.abort(), 1_000);
    };
    scroller.addEventListener("scrollend", land, { signal });
    for (const act of ["wheel", "pointerdown", "keydown"]) {
      window.addEventListener(act, () => stop.abort(), { capture: true, passive: true, signal });
    }
    return () => stop.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, pick]);
}
