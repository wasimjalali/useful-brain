"use client";

import { useSyncExternalStore } from "react";

export function detectMac(): boolean {
  if (typeof navigator === "undefined") {
    return true;
  }
  const platform =
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData
      ?.platform ||
    navigator.platform ||
    "";
  return /mac|iphone|ipad/i.test(platform);
}

const noopSubscribe = () => () => {};

/** Mac renders and listens for ⌘. Everything else uses Ctrl. */
export function useIsMac(): boolean {
  return useSyncExternalStore(noopSubscribe, detectMac, () => true);
}

/** A shortcut's keys, one cap each: ⌘ then the letter on a Mac, Ctrl then the letter elsewhere. */
export function shortcutKeys(isMac: boolean, key: string): string[] {
  return [isMac ? "⌘" : "Ctrl", key];
}

/** The same shortcut for `aria-keyshortcuts`: "Meta+N" on a Mac, "Control+N" elsewhere. */
export function ariaShortcut(isMac: boolean, key: string): string {
  return `${isMac ? "Meta" : "Control"}+${key}`;
}
