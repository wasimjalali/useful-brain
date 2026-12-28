import { describe, expect, it } from "vitest";

import { blank, blanksIn, withoutBlanks } from "./blanks";

describe("blanksIn", () => {
  it.each([
    ["[Fill in: number of weeks]", "number of weeks"],
    ["[Fill in the schedule]", "the schedule"],
    ["[fill in: pay]", "pay"],
    ["[FILL IN THE DATE]", "THE DATE"],
    ["[Fill in]", ""],
    ["[Fill in:]", ""],
    ["[ Fill in : weeks ]", "weeks"],
    ["[Fill-in: owner]", "owner"],
    ["[Fill in - owner]", "owner"],
    ["[Fill in: the limit [1]]", "the limit [1]"],
    [`[Fill in: ${"a very long description ".repeat(9)}]`, "a very long description ".repeat(9).trim()],
  ])("finds %s", (written, what) => {
    const text = `Leave is ${written} long.`;
    expect(blanksIn(text)).toEqual([{ start: 9, end: 9 + written.length, text: written, what }]);
    expect(withoutBlanks(text)).toBe("Leave is   long.");
  });

  it("finds one with a label or a full stop right after it", () => {
    expect(blanksIn("[Fill in weeks][1]. [Fill in: pay](monthly)").map((found) => found.text)).toEqual(["[Fill in weeks]", "[Fill in: pay]"]);
  });

  it.each([
    "See [1] and [12].",
    "Read the [filing guide] first.",
    "[Filling in forms]",
    "[Fill inside the lines]",
    "[Please fill in the form]",
    "[Draft] Fill in the form.",
    "[Fill in the form](https://example.com/form)",
    "[Fill in the form][hr-forms]",
    "[sic]",
    "- [ ] Fill in your timesheet",
    "[Fill in\n\nthe schedule]",
  ])("leaves %s alone", (text) => {
    expect(blanksIn(text)).toEqual([]);
    expect(withoutBlanks(text)).toBe(text);
  });

  it("finds the blank it writes", () => {
    expect(blanksIn(blank("the answer"))).toMatchObject([{ what: "the answer" }]);
  });
});
