"use client";

import { useEffect, useState } from "react";

/** "12s", "1m 5s", "1h 2m": a running turn's time in whole seconds. */
export function elapsedText(ms: number): string {
  const s = Math.floor(Math.max(0, ms) / 1000);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

/**
 * When a turn's clock starts: the moment of Send for a turn asked here, or
 * the stored turn's own time for one a reloaded page reattached to (never
 * later than now, so a skewed server clock can't make it count back).
 */
export function clockStart(storedAt: number | null, now: number): number {
  return storedAt === null ? now : Math.min(storedAt, now);
}

/**
 * Milliseconds since `start`, ticking on each whole second of it, or null
 * before the first second (the line shows no clock for a quick step).
 */
export function useElapsed(start: number | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (start === null) return;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const at = Date.now();
      setNow(at);
      timer = setTimeout(tick, 1000 - ((at - start) % 1000));
    };
    timer = setTimeout(tick, 1000 - ((Date.now() - start) % 1000));
    return () => clearTimeout(timer);
  }, [start]);
  if (start === null) return null;
  const ms = now - start;
  return ms < 1000 ? null : ms;
}
