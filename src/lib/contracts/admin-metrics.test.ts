import { describe, expect, it } from "vitest";

import { ADMIN_RANGE_DAYS, parseAdminRange } from "./admin-metrics";

describe("parseAdminRange", () => {
  it("serves 7 and 30 days, and 7 when the query names none", () => {
    expect(parseAdminRange("7d")).toBe("7d");
    expect(parseAdminRange("30d")).toBe("30d");
    expect(parseAdminRange(null)).toBe("7d");
    expect(ADMIN_RANGE_DAYS).toEqual({ "7d": 7, "30d": 30 });
  });

  it("refuses anything else, so neither Brain nor the page widens a window it doesn't serve", () => {
    for (const value of ["", "1y", "90d", "30", "30D", " 30d", "7d,30d", "-1d"]) {
      expect(parseAdminRange(value), value).toBeNull();
    }
  });
});
