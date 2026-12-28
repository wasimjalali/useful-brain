"use client";

import { useEffect, useRef } from "react";

function scrollBehavior(): ScrollBehavior {
  const reduce =
    typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return reduce ? "auto" : "smooth";
}

/** Brings an element to the top of its scroller, less its scroll margin. Honours reduced motion. */
export function scrollToStart(element: Element) {
  element.scrollIntoView?.({ block: "start", behavior: scrollBehavior() });
}

/**
 * Scrolls the element into view each time `active` turns on, or `visit` changes while it's on. "nearest" moves only as
 * far as it takes to show it; "start" brings it to the top, less its scroll margin. Honours reduced motion.
 */
export function useScrollWhenActive<T extends HTMLElement>(
  active: boolean,
  { block = "nearest", visit = 0 }: { block?: "nearest" | "start"; visit?: number } = {},
) {
  const ref = useRef<T | null>(null);
  useEffect(() => {
    if (!active) {
      return;
    }
    ref.current?.scrollIntoView?.({ block, behavior: scrollBehavior() });
  }, [active, block, visit]);
  return ref;
}
