"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/**
 * The time zone to show times in: the viewer's own (undefined), or UTC on the server and while hydrating, because the
 * server doesn't know the viewer's.
 */
export function useViewerTimeZone(): "UTC" | undefined {
  return useSyncExternalStore(subscribe, () => undefined, () => "UTC" as const);
}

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

/** "14:05" in the given time zone; the viewer's own when it's left out. */
export function formatTime(at: number, timeZone?: string): string {
  return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(at);
}

/**
 * A date and time in the viewer's time zone. The server doesn't know it, so the
 * server render (and hydration) shows UTC, then the browser swaps in local time.
 */
export function LocalTime({ at, className }: { at: number; className?: string }) {
  const timeZone = useViewerTimeZone();
  return (
    <time className={className} dateTime={new Date(at).toISOString()}>
      {timeZone ? `${formatDateTime(at, timeZone)} ${timeZone}` : formatDateTime(at)}
    </time>
  );
}
