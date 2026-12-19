"use client";

import { useEffect, useRef } from "react";

export type ContentsEntry = {
  heading: string;
  /** The section holds a cited span. */
  cited: boolean;
  /** The first cited number in it, shown beside its heading. */
  citation: number | null;
  /** The section in view. */
  current: boolean;
};

/** How long the pointer rests on the strip before the list opens: long enough that passing over it does nothing. */
export const CONTENTS_HOVER_MS = 140;

/**
 * The reader's contents, collapsed by default to a strip of short bars on its left edge, one per section: the
 * current section's is longest and darkest, a cited one's a step lighter. Resting the pointer on the strip, clicking
 * it or the header's Contents button opens the list of sections beside it; picking one goes there. It's a
 * disclosure, not a dialog: Escape, a click outside or moving the pointer away (when the pointer opened it) close it.
 */
export function ReaderContents({
  id,
  entries,
  open,
  onOpenChange,
  onPick,
}: {
  id: string;
  entries: ContentsEntry[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (index: number) => void;
}) {
  const zone = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLButtonElement>(null);
  const timer = useRef<number | null>(null);
  // Only a list the pointer opened closes when the pointer leaves; a clicked one stays until dismissed.
  const byHover = useRef(false);

  const clearTimer = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => clearTimer, []);

  useEffect(() => {
    if (!open) {
      byHover.current = false;
      return;
    }
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node;
      // The header's Contents button toggles it itself.
      if (zone.current?.contains(target) || (target as Element).closest?.(`[aria-controls="${id}"]`)) return;
      onOpenChange(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // The list is the top layer: Escape closes it, not the panel behind it.
      event.preventDefault();
      event.stopPropagation();
      onOpenChange(false);
      if (zone.current?.contains(document.activeElement)) strip.current?.focus();
    }
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, onOpenChange, id]);

  return (
    <div
      className="ub-contents"
      onMouseEnter={() => {
        clearTimer();
        if (open) return;
        timer.current = window.setTimeout(() => {
          byHover.current = true;
          onOpenChange(true);
        }, CONTENTS_HOVER_MS);
      }}
      onMouseLeave={() => {
        clearTimer();
        if (open && byHover.current) onOpenChange(false);
      }}
      ref={zone}
    >
      <button
        aria-controls={id}
        aria-expanded={open}
        aria-label="Contents"
        className="ub-contents-strip ub-ring"
        onClick={() => {
          clearTimer();
          byHover.current = false;
          onOpenChange(!open);
        }}
        ref={strip}
        type="button"
      >
        {entries.map((entry, index) => (
          <span data-cited={entry.cited ? "true" : undefined} data-current={entry.current ? "true" : undefined} key={index} />
        ))}
      </button>
      {open ? (
        <nav aria-label="Contents" className="ub-contents-list" id={id}>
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
      ) : null}
    </div>
  );
}
