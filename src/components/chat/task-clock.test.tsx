import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { clockStart, elapsedText, useElapsed } from "./task-clock";

describe("elapsedText", () => {
  it("reads whole seconds, then minutes, then hours", () => {
    expect(elapsedText(999)).toBe("0s");
    expect(elapsedText(12_400)).toBe("12s");
    expect(elapsedText(65_000)).toBe("1m 5s");
    expect(elapsedText(3_725_000)).toBe("1h 2m");
    expect(elapsedText(-5)).toBe("0s");
  });
});

describe("clockStart", () => {
  it("starts at Send, or at the stored turn's time after a reload, never in the future", () => {
    expect(clockStart(null, 5000)).toBe(5000);
    expect(clockStart(2000, 5000)).toBe(2000);
    expect(clockStart(9000, 5000)).toBe(5000);
  });
});

describe("useElapsed", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
  });
  afterEach(() => vi.useRealTimers());

  it("shows nothing for the first second, then ticks on each whole second", () => {
    const { result } = renderHook(() => useElapsed(10_000));
    expect(result.current).toBeNull();
    act(() => vi.advanceTimersByTime(1000));
    expect(result.current).toBe(1000);
    act(() => vi.advanceTimersByTime(11_000));
    expect(result.current).toBe(12_000);
  });

  it("a clock anchored before a reload carries on from the turn's start", () => {
    const { result } = renderHook(() => useElapsed(10_000 - 7_000));
    expect(result.current).toBe(7_000);
  });

  it("has no clock without a start", () => {
    const { result } = renderHook(() => useElapsed(null));
    expect(result.current).toBeNull();
  });
});
