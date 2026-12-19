import { describe, expect, it } from "vitest";

import { PANEL_MAX, PANEL_MIN, clampPanel, panelMax } from "./panel-grip";

/** The shell's row, as shell.css lays it out: rail (with the stage's gap), page, 10px grip, panel, 10px margin. */
const RAIL = 258;
const GRIP = 10;
const PANEL_MARGIN = 10;
const pageWidth = (window: number, panel: number) => window - RAIL - GRIP - panel - PANEL_MARGIN;

describe("panelMax", () => {
  it("never passes 62% of the space beside the rail, nor leaves the page under 400px", () => {
    for (let window = 900; window <= 3000; window += 7) {
      const max = panelMax(window, RAIL);
      expect(max).toBeLessThanOrEqual(PANEL_MAX);
      expect(max).toBeGreaterThanOrEqual(PANEL_MIN);
      if (max > PANEL_MIN) {
        expect(max).toBeLessThanOrEqual((window - RAIL) * 0.62);
        expect(pageWidth(window, max)).toBeGreaterThanOrEqual(400);
      }
    }
  });

  it("leaves the page 400px when that is the tighter cap", () => {
    // 1100 - 258 = 842 beside the rail: 62% is 522, but the page keeps 400 after the grip and margin, so 422.
    expect(panelMax(1100, RAIL)).toBe(422);
    expect(pageWidth(1100, 422)).toBe(400);
    // Wide: 62% decides.
    expect(panelMax(1600, RAIL)).toBe(Math.floor((1600 - RAIL) * 0.62));
  });

  it("clamps a picked width into the range", () => {
    expect(clampPanel(9999, panelMax(1100, RAIL))).toBe(422);
    expect(clampPanel(10, 600)).toBe(PANEL_MIN);
  });
});
