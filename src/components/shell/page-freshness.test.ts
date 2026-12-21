import { beforeEach, describe, expect, it } from "vitest";

import { markPagesChanged, markPrefetched, PREFETCH_FRESH_MS, takeRefresh } from "./page-freshness";

beforeEach(() => {
  markPagesChanged();
  takeRefresh("/reset");
});

describe("page freshness", () => {
  it("asks for a read once after a change in this tab", () => {
    expect(takeRefresh("/library")).toBe(false);
    markPagesChanged();
    expect(takeRefresh("/library")).toBe(true);
    expect(takeRefresh("/library")).toBe(false);
  });

  it("asks for a read of a page prefetched too long ago, counting from its first prefetch", () => {
    markPrefetched("/library", 0);
    markPrefetched("/library", PREFETCH_FRESH_MS);
    expect(takeRefresh("/library", PREFETCH_FRESH_MS)).toBe(false);
    expect(takeRefresh("/admin/overview", PREFETCH_FRESH_MS + 1)).toBe(false);
    expect(takeRefresh("/library", PREFETCH_FRESH_MS + 1)).toBe(true);
  });
});
