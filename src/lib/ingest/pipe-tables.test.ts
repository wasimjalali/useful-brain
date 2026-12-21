import { describe, expect, it } from "vitest";

import { tableRanges, tableRowCells } from "../answer/contract";
import { isImageFile, pipeTables } from "./pipe-tables";

const CALENDAR = [
  "2027 Office Closure Calendar",
  "Date | Day | Occasion | Denver",
  "2027-01-01 | Fri | New Year's Day | Closed",
  "2027-01-18 | Mon | Martin Luther King Jr. Day | Closed",
  "Closed days are paid company holidays. Support coverage follows the Support Channels and Hours policy.",
].join("\n");

describe("pipeTables", () => {
  it("writes bare rows as a table, set apart from the text around it", () => {
    expect(pipeTables(CALENDAR).text).toBe(
      [
        "2027 Office Closure Calendar",
        "",
        "| Date | Day | Occasion | Denver |",
        "|---|---|---|---|",
        "| 2027-01-01 | Fri | New Year's Day | Closed |",
        "| 2027-01-18 | Mon | Martin Luther King Jr. Day | Closed |",
        "",
        "Closed days are paid company holidays. Support coverage follows the Support Channels and Hours policy.",
      ].join("\n"),
    );
  });

  it.each([
    ["prose holding a pipe", "Press Ctrl | Alt to switch between the two layouts today.\nThen press Esc | Enter to go back to the list.\nUse Tab | Shift to move along the row of buttons."],
    ["two lines only", "Office | Days\nDublin | 24"],
    ["uneven cell counts", "Office | Days\nDublin | 24 | 18\nDenver | 18"],
    ["a code block", "```\ncat a | sort\nls | wc\nps | head\n```"],
    ["inline code and shell pipes", "run `a | b`\nx||y || z\nc|d|e"],
    ["diagram lines", "Hub | A -> B\nHub | B -> C\nHub | C -> D"],
    ["a list", "- Dublin | 24\n- Denver | 18\n- Toronto | 20"],
    ["a table with outer pipes", "| a | b |\n|---|---|\n| 1 | 2 |"],
    ["a table without outer pipes", "a | b\n--- | ---\n1 | 2\n3 | 4"],
    ["rows under a table", "| a | b |\n|---|---|\nand more\nc | d\ne | f\ng | h"],
    ["rows with outer pipes and no delimiter", "| a | b |\n| 1 | 2 |\n| 3 | 4 |"],
  ])("leaves %s alone", (_, text) => {
    expect(pipeTables(text).text).toBe(text);
  });

  it("knows a picture by its file name", () => {
    expect(["a.png", "b.JPG", "hr/c.jpeg", "d.webp", "e.pdf", "png.md"].map(isImageFile)).toEqual([true, true, true, true, false, false]);
  });
});

/** mulberry32: a small seeded generator, so a failure names a case that replays. */
function generator(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n: number) => Math.floor(next() * n);
  const pick = <T,>(items: readonly T[]) => items[int(items.length)]!;
  return { int, pick };
}

const CELLS = ["Dublin", "24", "Closed", "New Year's Day", "cost \\| tax", "St. Patrick's", "Labor Day", "18"];
const ODD_CELLS = ["", "-", "#4", "1) a", "`x`", "a->b", "  "];
const LINES = [
  "Closed days are paid.",
  "Choose a | or an & to join them, as the style guide says.",
  "| Plan | Price |",
  "|---|---|",
  "---",
  "## Heading | with a pipe",
  "```",
  "    x | y | z",
  "",
];

function documentFrom(seed: number): string {
  const { int, pick } = generator(seed);
  const block = () => {
    if (int(2) === 0) return pick(LINES);
    const columns = 2 + int(3);
    const cell = () => pick(int(12) === 0 ? ODD_CELLS : CELLS);
    const row = () => Array.from({ length: columns }, cell).join(int(30) === 0 ? "|" : pick([" | ", "  |  "]));
    return Array.from({ length: 1 + int(6) }, () => `${pick(["", "", " "])}${row()}${pick(["", "", "  "])}`).join("\n");
  };
  return Array.from({ length: 1 + int(6) }, block).join(pick(["\n", "\n\n"]));
}

describe("pipeTables over generated text", () => {
  it("only inserts, keeps every offset's character, and does nothing the second time", () => {
    let written = 0;
    for (let seed = 1; seed <= 3000; seed += 1) {
      const input = documentFrom(seed);
      const { text, at } = pipeTables(input);
      const context = `seed ${seed}\n${JSON.stringify(input)}`;
      const starts = [...input].map((_, offset) => at(offset, "start"));
      expect(starts.map((moved) => text[moved]).join(""), context).toBe([...input].join(""));
      expect(starts.every((moved, offset) => offset === 0 || moved > starts[offset - 1]!), context).toBe(true);
      expect(starts.every((moved, offset) => at(offset + 1, "end") === moved + 1), context).toBe(true);
      expect(pipeTables(text).text, context).toBe(text);
      if (text !== input) written += 1;
    }
    expect(written).toBeGreaterThan(200);
  });

  it("makes every run of bare rows a table with those cells", () => {
    for (let seed = 1; seed <= 500; seed += 1) {
      const { int, pick } = generator(seed);
      const columns = 2 + int(4);
      const rows = Array.from({ length: 3 + int(6) }, () =>
        Array.from({ length: columns }, () => pick(["Dublin", "24", "Closed", "Labor Day", "cost \\| tax", "St. Patrick's"])),
      );
      const input = `${pick(["", "Calendar\n"])}${rows.map((row) => row.join(" | ")).join("\n")}${pick(["", "\nClosed days are paid."])}`;
      const lines = pipeTables(input).text.split("\n");
      const ranges = tableRanges(lines);
      expect(ranges, input).toHaveLength(1);
      const [start, end] = ranges[0]!;
      expect([lines[start]!, ...lines.slice(start + 2, end)].map(tableRowCells), input).toEqual(rows);
    }
  });
});
