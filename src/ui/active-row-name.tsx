"use client";

import { useLayoutEffect, useRef } from "react";

/**
 * Names a Command's active row on its field (`aria-activedescendant`), which is how a screen reader hears it. cmdk 1.1.1
 * does so only after an arrow key: not for the preselected first row, nor for the one that takes over when new results
 * drop the active row. A part of its own, last inside Command, so it runs once the rows are in the page. `rows` changes
 * whenever they do.
 */
export function ActiveRowName({ active, rows }: { active: string; rows: string }) {
  const here = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const root = here.current?.closest("[cmdk-root]");
    const input = root?.querySelector("[cmdk-input]");
    const row = [...(root?.querySelectorAll("[cmdk-item]") ?? [])].find((each) => each.getAttribute("data-value") === active);
    if (row) input?.setAttribute("aria-activedescendant", row.id);
    else input?.removeAttribute("aria-activedescendant");
  }, [active, rows]);
  return <span hidden ref={here} />;
}
