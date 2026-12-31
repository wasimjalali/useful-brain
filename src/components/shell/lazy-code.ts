"use client";

import { useSyncExternalStore } from "react";

/**
 * Code no first paint needs, fetched before it's likely used and kept once it's here. A component that reads it shows
 * nothing until then, and shows as soon as it arrives.
 */
export function lazyCode<T>(what: string, fetchCode: () => Promise<T>) {
  let code: T | null = null;
  const listeners = new Set<() => void>();

  /** Fetches the code, once. Rejects when that fails; the next call tries again. */
  async function load(): Promise<void> {
    if (code) return;
    code = await fetchCode();
    for (const listener of listeners) listener();
  }

  /** A head start only: if it fails, opening the menu loads it again and says so. */
  function prefetch(): void {
    load().catch((error: unknown) => console.warn(`Useful Brain: fetching ${what} early failed.`, error));
  }

  function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  }

  const useCode = () => useSyncExternalStore(subscribe, () => code, () => null);

  return { load, prefetch, useCode };
}
