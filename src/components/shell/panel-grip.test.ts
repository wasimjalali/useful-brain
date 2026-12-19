import { describe, expect, it } from "vitest";

import { PANEL_MAX, PANEL_MIN, clampPanel, panelMax } from "./panel-grip";

describe("panelMax", () => {
  it("never passes 62% of the space beside the rail, nor leaves the page under 400px", () => {
    for (let window = 900; window <= 3000; window += 7) {
      const space = window - 258;
      const max = panelMax(window, 258);
      expect(max).toBeLessThanOrEqual(PANEL_MAX);
      expect(max).toBeGreaterThanOrEqual(PANEL_MIN);
      if (max > PANEL_MIN) {
        expect(max).toBeLessThanOrEqual(space * 0.62);
        expect(space - max).toBeGreaterThanOrEqual(400);
      }
    }
  });

  it("leaves the page 400px when that is the tighter cap", () => {
    // 1100 - 258 = 842 beside the rail: 62% is 522, but the page keeps 400, so the panel gets 442.
    expect(panelMax(1100, 258)).toBe(442);
    // Wide: 62% decides.
    expect(panelMax(1600, 258)).toBe(Math.floor((1600 - 258) * 0.62));
  });

  it("clamps a picked width into the range", () => {
    expect(clampPanel(9999, panelMax(1100, 258))).toBe(442);
    expect(clampPanel(10, 600)).toBe(PANEL_MIN);
  });
});
