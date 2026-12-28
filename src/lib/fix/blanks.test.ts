import { describe, expect, it } from "vitest";

import { blank, blanksIn, newBlanks, withoutBlanks } from "./blanks";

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
    ["[Fill in: name [TBC]]", "name [TBC]"],
    ["[Fill  in: x]", "x"],
    ["[Fill\u00a0in the date]", "the date"],
    ["[Fill in: the\nlimit]", "the\nlimit"],
    ["[Fill\nin the limit]", "the limit"],
  ])("finds %s", (written, what) => {
    const text = `Leave is ${written} long.`;
    expect(blanksIn(text)).toEqual([{ start: 9, end: 9 + written.length, text: written, what }]);
    expect(withoutBlanks(text)).toBe("Leave is   long.");
  });

  it.each([
    ["[Fill in weeks][1].", ["[Fill in weeks]"]],
    ["[Fill in: pay](monthly)", ["[Fill in: pay]"]],
    ["[Fill in the date](TBD)", ["[Fill in the date]"]],
    ["[Fill in number](s)", ["[Fill in number]"]],
    ["[Fill in the rate][USD]", ["[Fill in the rate]"]],
    ["[Fill in the schedule][Fill in the date]", ["[Fill in the schedule]", "[Fill in the date]"]],
    ["[Fill in]: the date", ["[Fill in]"]],
    ...["(dd/mm/yyyy)", "(n/a)", "(USD/EUR)", "(12.50)", "(9.30am)", "(TBD: ask HR)", "(e.g. Monday)"].map(
      (note): [string, string[]] => [`[Fill in the date]${note}`, ["[Fill in the date]"]],
    ),
    ["[Fill in owner]: Name: x", ["[Fill in owner]"]],
  ])("finds the blank in %s", (text, found) => {
    expect(blanksIn(text).map((one) => one.text)).toEqual(found);
  });

  it.each([
    "See [1] and [12].",
    "Read the [filing guide] first.",
    "[Filling in forms]",
    "[Fill inside the lines]",
    "[Please fill in the form]",
    "[Draft] Fill in the form.",
    "[Fill in the form](https://example.com/form)",
    "[Fill in the form](forms/leave.pdf)",
    "[Fill in the form](#leave)",
    "[Fill in the form](mailto:hr@example.com)",
    "[Fill in the form](./leave)",
    "[Fill in the form](../forms/)",
    "[Fill in the form](leave.docx \"Leave\")",
    "[Fill in the form][hr-forms]\n\n[hr-forms]: https://example.com/form",
    "[Fill in the form]: https://example.com/form",
    "See [Fill in the form].\n\n[Fill in the form]: /forms/leave",
    "[sic]",
    "- [ ] Fill in your timesheet",
    "[Fill in\n\nthe schedule]",
  ])("leaves %s alone", (text) => {
    expect(blanksIn(text)).toEqual([]);
    expect(withoutBlanks(text)).toBe(text);
  });

  it("sets aside the blanks the text had before, one for one", () => {
    const before = "Dear [Fill in name], you start at 9.";
    expect(newBlanks("Dear [Fill in name], you start at 8.", before)).toEqual([]);
    expect(newBlanks("Dear [Fill in name], meet [Fill in name] at [Fill in: hour].", before).map((found) => [found.start, found.what])).toEqual([
      [26, "name"],
      [44, "hour"],
    ]);
  });

  it("finds the blank it writes", () => {
    expect(blanksIn(blank("the answer"))).toMatchObject([{ what: "the answer" }]);
  });
});
