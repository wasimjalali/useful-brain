import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { seededRandom } from "@/test/seeded-random";

import { MAX_STEPS, nextShown, useRevealed } from "./reveal";

function steps(text: string): number[] {
  const cuts: number[] = [];
  let shown = 0;
  while (shown < text.length) {
    shown = nextShown(text, shown);
    cuts.push(shown);
  }
  return cuts;
}

describe("nextShown", () => {
  it("property: any text is fully shown within MAX_STEPS steps, each cut at a word boundary, never going back", () => {
    const words = ["Leave", "accrues", "monthly", "[1]", "P1", "tickets", "get", "a", "1-hour", "response.", "\n\n", "  "];
    for (let seed = 1; seed <= 500; seed += 1) {
      const random = seededRandom(seed);
      const text = Array.from({ length: random.int(1, 400) }, () => random.pick(words)).join(" ");
      const cuts = steps(text);
      expect(cuts.length).toBeLessThanOrEqual(MAX_STEPS);
      expect(cuts.at(-1)).toBe(text.length);
      for (let i = 0; i < cuts.length; i += 1) {
        expect(cuts[i]).toBeGreaterThan(i === 0 ? 0 : cuts[i - 1]);
        // A cut ends after whitespace or at the end: no word is split.
        expect(cuts[i] === text.length || /\s/.test(text[cuts[i] - 1])).toBe(true);
      }
    }
  });

  it("shows empty or blank text at once", () => {
    expect(nextShown("", 0)).toBe(0);
    expect(nextShown("   ", 0)).toBe(3);
  });
});

describe("useRevealed", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const text = Array.from({ length: 401 }, (_, i) => `word${i}`).join(" ");

  it("an answer that arrives live shows its first words at once, then all of it within 150 ms", () => {
    vi.useFakeTimers();
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    const { result } = renderHook(() => useRevealed(text, true));
    expect(result.current.shown).toBeGreaterThan(0);
    expect(result.current.done).toBe(false);
    for (let tick = 1; tick < MAX_STEPS; tick += 1) {
      expect(result.current.done).toBe(false);
      act(() => vi.advanceTimersByTime(50));
    }
    expect(result.current).toEqual({ shown: text.length, done: true });
    expect(MAX_STEPS).toBeLessThanOrEqual(4);
  });

  it("a stored answer and reduced motion show everything at once", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    expect(renderHook(() => useRevealed(text, false)).result.current).toEqual({ shown: text.length, done: true });
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduce") }));
    expect(renderHook(() => useRevealed(text, true)).result.current).toEqual({ shown: text.length, done: true });
  });
});
