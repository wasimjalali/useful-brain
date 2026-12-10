"use client";

import { useCallback, useSyncExternalStore } from "react";

export type ThemeChoice = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

export { THEME_STORAGE_KEY } from "./theme-key";
import { isLightOnlyPath, THEME_STORAGE_KEY } from "./theme-key";
const DARK_QUERY = "(prefers-color-scheme: dark)";

function isChoice(value: unknown): value is ThemeChoice {
  return value === "system" || value === "light" || value === "dark";
}

export function readTheme(): ThemeChoice {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isChoice(stored) ? stored : "system";
  } catch {
    return "system";
  }
}

export function writeTheme(choice: ThemeChoice): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, choice);
  } catch {
    // Storage can be blocked. The choice still applies for this page view.
  }
  applyTheme(choice);
}

export function systemPrefersDark(): boolean {
  return typeof window !== "undefined" && window.matchMedia(DARK_QUERY).matches;
}

export function resolveTheme(choice: ThemeChoice, systemDark: boolean): ResolvedTheme {
  if (choice === "system") {
    return systemDark ? "dark" : "light";
  }
  return choice;
}

/**
 * Puts the base's `.dark` class on the root when the choice resolves to dark (system follows the OS), except on a
 * light-only page. Must match THEME_INIT_SCRIPT in theme-init.ts.
 */
export function applyTheme(choice: ThemeChoice): void {
  const dark =
    !isLightOnlyPath(window.location.pathname) && resolveTheme(choice, systemPrefersDark()) === "dark";
  document.documentElement.classList.toggle("dark", dark);
}

const CHOICE_EVENT = "useful-brain:theme";

function subscribeChoice(notify: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === THEME_STORAGE_KEY || event.key === null) {
      applyTheme(readTheme());
      notify();
    }
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(CHOICE_EVENT, notify);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(CHOICE_EVENT, notify);
  };
}

function subscribeSystem(notify: () => void) {
  const media = window.matchMedia(DARK_QUERY);
  const onChange = () => {
    applyTheme(readTheme());
    notify();
  };
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

export function useTheme(): {
  choice: ThemeChoice;
  resolved: ResolvedTheme;
  setChoice: (choice: ThemeChoice) => void;
} {
  const choice = useSyncExternalStore<ThemeChoice>(subscribeChoice, readTheme, () => "system");
  const systemDark = useSyncExternalStore(subscribeSystem, systemPrefersDark, () => false);

  const setChoice = useCallback((next: ThemeChoice) => {
    writeTheme(next);
    window.dispatchEvent(new Event(CHOICE_EVENT));
  }, []);

  return { choice, resolved: resolveTheme(choice, systemDark), setChoice };
}
