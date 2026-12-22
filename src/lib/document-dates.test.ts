import { describe, expect, it } from "vitest";

import { datesPhrase, isReviewOverdue } from "./document-dates";

describe("isReviewOverdue", () => {
  it.each([
    ["the first moment of its day", "2026-12-22", Date.UTC(2026, 11, 22), false],
    ["the last moment of its day", "2026-12-22", Date.UTC(2026, 11, 22, 23, 59, 59, 999), false],
    ["the next UTC day", "2026-12-22", Date.UTC(2026, 11, 23), true],
    ["across a year", "2026-12-31", Date.UTC(2027, 0, 1), true],
    ["a later date", "2027-01-01", Date.UTC(2026, 11, 22), false],
    ["no date", null, Date.UTC(2026, 11, 22), false],
  ])("%s", (_name, reviewBy, now, overdue) => {
    expect(isReviewOverdue(reviewBy, now)).toBe(overdue);
  });
});

describe("datesPhrase", () => {
  it.each([
    [{ effectiveDate: "2025-01-01", reviewBy: "2026-01-09" }, "Effective 1 Jan 2025, review by 9 Jan 2026"],
    [{ effectiveDate: "2025-01-01", reviewBy: null }, "Effective 1 Jan 2025, no review date"],
    [{ effectiveDate: null, reviewBy: "2026-01-09" }, "Review by 9 Jan 2026, no effective date"],
  ])("%o", (dates, phrase) => {
    expect(datesPhrase(dates)).toBe(phrase);
  });
});
