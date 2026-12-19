"use client";

import { useRef, type KeyboardEvent, type PointerEvent } from "react";

export const PANEL_MIN = 380;
export const PANEL_MAX = 900;
export const PANEL_DEFAULT = 560;
/** One arrow key press moves the split this far. */
export const PANEL_STEP = 24;

/** The widest the panel may be in a window this wide: 900px, and never more than 62% beside the rail. */
export function panelMax(windowWidth: number, railWidth: number): number {
  return Math.max(PANEL_MIN, Math.min(PANEL_MAX, Math.floor((windowWidth - railWidth) * 0.62)));
}

export function clampPanel(width: number, max: number): number {
  return Math.round(Math.max(PANEL_MIN, Math.min(max, width)));
}

/**
 * The grip between the page and the side panel: a window splitter (a focusable separator). Dragging it with a
 * pointer resizes the panel, and so do the arrow keys: Left widens the panel, Right narrows it.
 */
export function PanelGrip({
  width,
  max,
  onResize,
}: {
  width: number;
  max: number;
  onResize: (width: number) => void;
}) {
  const drag = useRef<{ x: number; width: number } | null>(null);

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = { x: event.clientX, width };
  }
  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (!start) return;
    // The panel is on the right, so moving left makes it wider.
    onResize(clampPanel(start.width - (event.clientX - start.x), max));
  }
  function onPointerEnd() {
    drag.current = null;
  }
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      onResize(clampPanel(width + PANEL_STEP, max));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      onResize(clampPanel(width - PANEL_STEP, max));
    }
  }

  return (
    <div
      aria-label="Resize panel"
      aria-orientation="vertical"
      aria-valuemax={max}
      aria-valuemin={PANEL_MIN}
      aria-valuenow={width}
      className="ub-grip ub-ring"
      onKeyDown={onKeyDown}
      onLostPointerCapture={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      role="separator"
      tabIndex={0}
    >
      <span aria-hidden="true" />
    </div>
  );
}
