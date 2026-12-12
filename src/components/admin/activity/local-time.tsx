"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/** "12 Dec, 14:05" in the given time zone; the viewer's own when it's left out. */
export function formatDateTime(at: number, timeZone?: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
  }).format(at);
}

/**
 * A date and time in the viewer's time zone. The server doesn't know it, so the
 * server render (and hydration) shows UTC, then the browser swaps in local time.
 */
export function LocalTime({ at, className }: { at: number; className?: string }) {
  const local = useSyncExternalStore(subscribe, () => true, () => false);
  return (
    <time className={className} dateTime={new Date(at).toISOString()}>
      {local ? formatDateTime(at) : `${formatDateTime(at, "UTC")} UTC`}
    </time>
  );
}
