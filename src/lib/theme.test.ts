import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  applyTheme,
  readTheme,
  resolveTheme,
  THEME_STORAGE_KEY,
  useTheme,
  writeTheme,
} from "./theme";
import { THEME_INIT_SCRIPT } from "./theme-init";

type Listener = (event: { matches: boolean }) => void;

function mockMatchMedia(initial: boolean) {
  const listeners = new Set<Listener>();
  let matches = initial;
  window.matchMedia = vi.fn().mockImplementation(() => ({
    get matches() {
      return matches;
    },
    addEventListener: (_: string, l: Listener) => listeners.add(l),
    removeEventListener: (_: string, l: Listener) => listeners.delete(l),
  })) as unknown as typeof window.matchMedia;
  return (next: boolean) => {
    matches = next;
    listeners.forEach((l) => l({ matches: next }));
  };
}

const isDark = () => document.documentElement.classList.contains("dark");

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.classList.remove("dark");
  window.history.replaceState(null, "", "/");
  mockMatchMedia(false);
});
afterEach(() => vi.restoreAllMocks());

describe("theme storage", () => {
  it("defaults to system and ignores junk values", () => {
    expect(readTheme()).toBe("system");
    window.localStorage.setItem(THEME_STORAGE_KEY, "purple");
    expect(readTheme()).toBe("system");
  });

  it("falls back to system when storage throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(readTheme()).toBe("system");
  });

  it("still applies the choice when storage write throws", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    writeTheme("dark");
    expect(isDark()).toBe(true);
  });

  it("applyTheme sets .dark for dark, clears it for light, and follows the OS for system", () => {
    applyTheme("dark");
    expect(isDark()).toBe(true);
    applyTheme("light");
    expect(isDark()).toBe(false);
    applyTheme("system");
    expect(isDark()).toBe(false);
    mockMatchMedia(true);
    applyTheme("system");
    expect(isDark()).toBe(true);
  });

  it("applyTheme keeps light-only pages light", () => {
    window.history.replaceState(null, "", "/design-check");
    applyTheme("dark");
    expect(isDark()).toBe(false);
    window.history.replaceState(null, "", "/design-checker");
    applyTheme("dark");
    expect(isDark()).toBe(true);
    applyTheme("light");
    window.history.replaceState(null, "", "/open");
    applyTheme("dark");
    expect(isDark()).toBe(true);
  });
});

describe("resolveTheme", () => {
  it("system follows the OS, explicit choices win", () => {
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });
});

describe("pre-paint script", () => {
  it("sets .dark for stored dark, and for system only when the OS prefers dark", () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "dark");
    new Function(THEME_INIT_SCRIPT)();
    expect(isDark()).toBe(true);
    document.documentElement.classList.remove("dark");
    window.localStorage.setItem(THEME_STORAGE_KEY, "system");
    new Function(THEME_INIT_SCRIPT)();
    expect(isDark()).toBe(false);
    mockMatchMedia(true);
    new Function(THEME_INIT_SCRIPT)();
    expect(isDark()).toBe(true);
    document.documentElement.classList.remove("dark");
    window.localStorage.setItem(THEME_STORAGE_KEY, "light");
    new Function(THEME_INIT_SCRIPT)();
    expect(isDark()).toBe(false);
  });

  it("follows the OS when storage is blocked and keeps light-only pages light", () => {
    mockMatchMedia(true);
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    new Function(THEME_INIT_SCRIPT)();
    expect(isDark()).toBe(true);
    document.documentElement.classList.remove("dark");
    window.history.replaceState(null, "", "/design-check/anything");
    new Function(THEME_INIT_SCRIPT)();
    expect(isDark()).toBe(false);
  });
});

describe("useTheme", () => {
  it("tracks live OS changes while on system", () => {
    const setSystem = mockMatchMedia(false);
    const { result } = renderHook(() => useTheme());
    expect(result.current.resolved).toBe("light");
    expect(isDark()).toBe(false);
    act(() => setSystem(true));
    expect(result.current.resolved).toBe("dark");
    expect(isDark()).toBe(true);
  });

  it("setChoice persists, applies and overrides the OS", () => {
    mockMatchMedia(true);
    const { result } = renderHook(() => useTheme());
    act(() => result.current.setChoice("light"));
    expect(result.current.choice).toBe("light");
    expect(result.current.resolved).toBe("light");
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
    expect(isDark()).toBe(false);
  });

  it("follows storage events from another tab", () => {
    mockMatchMedia(false);
    const { result } = renderHook(() => useTheme());
    act(() => {
      window.localStorage.setItem(THEME_STORAGE_KEY, "dark");
      window.dispatchEvent(new StorageEvent("storage", { key: THEME_STORAGE_KEY }));
    });
    expect(result.current.choice).toBe("dark");
    expect(isDark()).toBe(true);
  });
});

describe("THEME_INIT_SCRIPT module", () => {
  it("is a non-empty string containing the storage key", () => {
    expect(typeof THEME_INIT_SCRIPT).toBe("string");
    expect(THEME_INIT_SCRIPT.length).toBeGreaterThan(0);
    expect(THEME_INIT_SCRIPT).toContain(THEME_STORAGE_KEY);
  });
});
