"use client";

import { useEffect, useRef, type RefObject } from "react";

export type ContentsEntry = {
  heading: string;
  /** The first cited number in the section, shown beside its heading. */
  citation: number | null;
  /** The section in view. */
  current: boolean;
};

/**
 * The reader's contents: a popover of its sections under the header's Contents button (top right), collapsed by
 * default. Picking a section goes there. It's a disclosure, not a dialog: Escape closes it and puts focus back on the
 * button, and a click outside closes it.
 */
export function ReaderContents({
  id,
  entries,
  open,
  onOpenChange,
  onPick,
  button,
}: {
  id: string;
  entries: ContentsEntry[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (index: number) => void;
  /** The header button that toggles it: clicks on it are its own, and Escape returns focus to it. */
  button: RefObject<HTMLButtonElement | null>;
}) {
  const list = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (list.current?.contains(target) || button.current?.contains(target)) return;
      onOpenChange(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // The list is the top layer: Escape closes it, not the panel behind it.
      event.preventDefault();
      event.stopPropagation();
      onOpenChange(false);
      button.current?.focus();
    }
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, onOpenChange, button]);

  if (!open) return null;
  return (
    <nav aria-label="Contents" className="ub-contents-list" id={id} ref={list}>
      <span className="flex items-center justify-between px-2.5 py-1.5 text-xs text-muted-foreground">
        <span>Contents</span>
        <span className="font-mono text-[10.5px]">
          {entries.length} {entries.length === 1 ? "section" : "sections"}
        </span>
      </span>
      {entries.map((entry, index) => (
        <button
          aria-current={entry.current ? "location" : undefined}
          className="ub-contents-item ub-ring"
          key={index}
          onClick={() => {
            onOpenChange(false);
            onPick(index);
          }}
          type="button"
        >
          <span className="min-w-0 flex-1">{entry.heading}</span>
          {entry.citation !== null ? (
            <span className="ub-cite" data-variant="sup">
              <span className="sr-only">cited </span>
              {entry.citation}
            </span>
          ) : null}
        </button>
      ))}
    </nav>
  );
}
