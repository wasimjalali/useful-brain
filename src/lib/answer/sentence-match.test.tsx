import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Markdown } from "@/components/markdown/markdown";

import { findRelianceSentences, normalizeForEvidenceMatch, type SentenceRange } from "./sentence-match";

afterEach(cleanup);

const picked = (chunk: string, paragraph: string) =>
  findRelianceSentences(chunk, paragraph).map((range) => chunk.slice(range.start, range.end));

const POLICY = [
  "Targets apply to every plan. The clock runs in office hours.",
  "",
  "| Priority | First response | Resolution |",
  "|---|---|---|",
  "| P1 | 1 hour | 4 hours |",
  "| P2 | 4 hours | 1 day |",
  "| P3 | 1 day | 4 days |",
  "",
  "Escalate a missed target to the duty lead.",
].join("\n");

const CALENDAR = [
  "2027 Office Closure Calendar",
  "Date | Day | Occasion | Denver | Dublin",
  "2027-07-05 | Mon | Independence Day | Closed | Open",
  "2027-08-02 | Mon | August Bank Holiday | Open | Closed",
  "2027-09-06 | Mon | Labor Day | Closed | Open",
  "Closed days are paid company holidays.",
].join("\n");

const table = (header: string[], ...rows: string[][]) =>
  [header, header.map(() => "---"), ...rows].map((cells) => `| ${cells.join(" | ")} |`).join("\n");

/** Two tables as a PDF's text layer writes them: bare lines under almost the same header. */
const TRAVEL = [
  "The cap is for the room, not the trip.",
  "Location Nightly cap",
  "United States $260",
  "  Dublin and Ireland €320",
  "Toronto and Canada CA$330",
  "",
  "Meals are paid as a fixed daily amount.",
  "Location Daily per-diem",
  "United States $70",
  "",
  "The per-diem covers meals for a full travel day.",
].join("\n");

describe("findRelianceSentences on tables", () => {
  it("lands on the rows of a flat table's lines, never on its header or the table below", () => {
    expect(picked(TRAVEL, "Location Nightly cap\nUnited States $260\nToronto and Canada CA$330[1]")).toEqual([
      "United States $260",
      "Toronto and Canada CA$330",
    ]);
    expect(picked(TRAVEL, "Location Nightly cap\nDublin and Ireland €320[1]")).toEqual(["Dublin and Ireland €320"]);
    expect(picked(TRAVEL, "Location Daily per-diem\nUnited States $70[1]")).toEqual(["United States $70"]);
  });

  it("draws a flat table's lines one under the other", () => {
    const { container } = render(<Markdown text={"Location Nightly cap\nUnited States $260\nToronto and Canada CA$330"} look="answer" />);
    expect(container.querySelectorAll("br")).toHaveLength(2);
    expect(container.textContent).toContain("United States $260");
  });

  it("lands on the one row a table answer used, with only some columns", () => {
    expect(picked(POLICY, `${table(["Priority", "Resolution"], ["P2", "1 day"])}[1]`)).toEqual(["| P2 | 4 hours | 1 day |"]);
  });

  it("reads a number through its column, when several rows hold it", () => {
    expect(picked(POLICY, table(["Priority", "First response"], ["P2", "4 hours"]))).toEqual(["| P2 | 4 hours | 1 day |"]);
    expect(picked(POLICY, table(["Priority", "Resolution"], ["P1", "4 hours"]))).toEqual(["| P1 | 1 hour | 4 hours |"]);
  });

  it("reads copied rows whose citations are written as a run", () => {
    expect(picked(CALENDAR, "2027-07-05 | Mon | Independence Day | Closed | Open [1], [2]")).toEqual([
      "2027-07-05 | Mon | Independence Day | Closed | Open",
    ]);
  });

  it("counts no header-only match", () => {
    expect(picked(POLICY, table(["Priority", "First response", "Resolution"], ["Gold", "2 weeks", "3 weeks"]))).toEqual([]);
    expect(picked(POLICY, "| Priority | First response | Resolution |")).toEqual([]);
    expect(picked(CALENDAR, "Date | Day | Occasion | Denver | Dublin")).toEqual([]);
  });

  it("picks nothing when the columns shown fit two different rows", () => {
    const chunk = table(["Office", "Days", "Grade"], ["Dublin", "24", "A"], ["Dublin", "24", "B"]);
    expect(picked(chunk, table(["Office", "Days"], ["Dublin", "24"]))).toEqual([]);
  });

  it("matches rows of an OCR'd table without outer pipes or a delimiter row", () => {
    expect(picked(CALENDAR, table(["Occasion", "Denver"], ["August Bank Holiday", "Open"]))).toEqual([
      "2027-08-02 | Mon | August Bank Holiday | Open | Closed",
    ]);
    expect(picked(CALENDAR, "2027-07-05 | Mon | Independence Day | Closed | Open")).toEqual([
      "2027-07-05 | Mon | Independence Day | Closed | Open",
    ]);
  });

  it("matches the rows of a chunk that starts inside a table, and no row the chunk boundary cut", () => {
    const tail = "urs | 4 hours |\n| P2 | 4 hours | 1 day |\n| P3 | 1 day | 4 da";
    expect(picked(tail, table(["Priority", "First response"], ["P2", "4 hours"]))).toEqual(["| P2 | 4 hours | 1 day |"]);
    expect(picked(tail, table(["Priority", "First response"], ["P3", "1 day"]))).toEqual([]);
  });

  it("keeps an escaped pipe inside its cell", () => {
    const chunk = table(["Plan", "Price"], ["Team", "cost \\| tax"], ["Solo", "cost"]);
    expect(picked(chunk, table(["Plan", "Price"], ["Team", "cost \\| tax"]))).toEqual(["| Team | cost \\| tax |"]);
  });

  it("matches the prose around a table as sentences of their own", () => {
    expect(picked(POLICY, "Escalate a missed target to the duty lead [1].")).toEqual(["Escalate a missed target to the duty lead."]);
    expect(picked(POLICY, "The clock runs in office hours.")).toEqual(["The clock runs in office hours."]);
    expect(picked(POLICY, `The clock runs in office hours.\n\n${table(["Priority", "Resolution"], ["P3", "4 days"])}`)).toEqual([
      "The clock runs in office hours.",
      "| P3 | 1 day | 4 days |",
    ]);
  });

  it("lands a prose paragraph on the row it restates", () => {
    expect(picked(POLICY, "A P3 request gets a response in 1 day and is resolved in 4 days.")).toEqual(["| P3 | 1 day | 4 days |"]);
  });

  it("draws the highlight on that row's cells and nowhere else", () => {
    for (const chunk of [POLICY, CALENDAR]) {
      const paragraph = chunk === POLICY ? table(["Priority", "Resolution"], ["P2", "1 day"]) : table(["Occasion", "Dublin"], ["Labor Day", "Open"]);
      const ranges = findRelianceSentences(chunk, paragraph);
      const marks = ranges.map((range, id) => ({ kind: "highlight" as const, id, ...range }));
      const { container } = render(<Markdown look="reader" marks={marks} text={chunk} />);
      const marked = [...container.querySelectorAll("mark")].map((node) => node.textContent?.trim()).join(" | ");
      expect(marked.replace(/\s*\|\s*/g, "|")).toBe(chunk === POLICY ? "P2|4 hours|1 day" : "2027-09-06|Mon|Labor Day|Closed|Open");
      cleanup();
    }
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
  const pick = <T,>(items: readonly T[]) => items[int(items.length)];
  return { int, pick };
}

const NAMES = ["Office", "Plan", "Days", "Notice", "Rate"];
// A small pool, so numbers and whole cells repeat across rows and columns.
const CELLS = ["Dublin", "Denver", "24", "18", "4 hours", "Closed", "cost \\| tax", "P1"];
const SENTENCES = ["Leave is paid.", "Dublin staff get 24 days.", "See the plan for notice!", "Rates change in 2027?"];

function generated(seed: number) {
  const { int, pick } = generator(seed);
  const header = NAMES.slice(0, 2 + int(4));
  const rows = Array.from({ length: 1 + int(6) }, () => header.map(() => pick(CELLS)));
  const outer = int(2) === 0;
  const line = (cells: string[]) => (outer ? `| ${cells.join(" | ")} |` : cells.join(" | "));
  // Whole table, or a chunk that starts inside it (no header of its own).
  const tail = rows.length > 2 && int(4) === 0;
  const lines = tail ? rows.map(line) : [line(header), ...(outer ? [line(header.map(() => "---"))] : []), ...rows.map(line)];
  const before = !tail && int(2) === 0 ? `${pick(SENTENCES)} ${pick(SENTENCES)}\n${outer ? "\n" : ""}` : "";
  const after = int(2) === 0 ? `\n\n${pick(SENTENCES)}` : "";
  return { header, rows, tail, line, chunk: `${before}${lines.join("\n")}${after}`, int, pick };
}

function expectRowsOfChunk(chunk: string, rows: string[], ranges: SentenceRange[], context: string) {
  let end = -1;
  for (const range of ranges) {
    expect(range.start, context).toBeGreaterThan(end);
    end = range.end;
    expect(rows, context).toContain(chunk.slice(range.start, range.end));
    expect(range.start === 0 || chunk[range.start - 1] === "\n", context).toBe(true);
    expect(range.end === chunk.length || chunk[range.end] === "\n", context).toBe(true);
  }
}

describe("findRelianceSentences on a short fact line", () => {
  const ENTRY = "- **Fee:** None.\n- **Tier:** Gold.";

  it("lands on the whole line", () => {
    expect(picked(ENTRY, "Fee: None.")).toEqual(["- **Fee:** None."]);
  });

  it("picks nothing when the passage holds the line twice", () => {
    expect(picked(`${ENTRY}\n\nFrom 2027:\n\n${ENTRY}`, "Fee: None.")).toEqual([]);
  });
});

describe("findRelianceSentences over generated tables", () => {
  it("returns only real rows of the chunk, never overlapping, and exactly the rows the answer used when they are the only fit", () => {
    for (let seed = 1; seed <= 1500; seed += 1) {
      const { header, rows, tail, line, chunk, int } = generated(seed);
      const columns = header.map((_, at) => at).filter(() => int(3) > 0);
      if (columns.length < 2) columns.splice(0, columns.length, 0, header.length - 1);
      const used = rows[int(rows.length)];
      const project = (row: string[]) => columns.map((at) => row[at]);
      const paragraph = table(columns.map((at) => header[at]), project(used));
      const ranges = findRelianceSentences(chunk, paragraph);
      const context = `seed ${seed}\n${chunk}\n---\n${paragraph}`;
      expectRowsOfChunk(chunk, rows.map(line), ranges, context);
      // With its header a row is read by column; without one, by the cells it holds.
      const fits = rows.filter((row) => {
        if (!tail) return columns.every((at) => row[at] === used[at]);
        const left = [...row];
        return project(used).every((cell) => left.includes(cell) && left.splice(left.indexOf(cell), 1).length === 1);
      });
      const got = ranges.map((range) => chunk.slice(range.start, range.end));
      if (new Set(fits.map(line)).size === 1) expect(got, context).toEqual([line(fits[0])]);
      else expect(got, context).toEqual([]);
    }
  });

  it("keeps spans apart and inside the chunk for any paragraph", () => {
    for (let seed = 1; seed <= 800; seed += 1) {
      const { header, rows, chunk, int, pick, line } = generated(seed);
      const paragraph = [pick(SENTENCES), pick([line(pick(rows)), table(header, pick(rows), pick(rows)), ""]), pick(SENTENCES)]
        .slice(int(2))
        .join("\n\n");
      let end = -1;
      for (const range of findRelianceSentences(chunk, paragraph)) {
        expect(range.start, `seed ${seed}`).toBeGreaterThan(end);
        end = range.end;
        expect(end, `seed ${seed}`).toBeLessThanOrEqual(chunk.length);
      }
    }
  });

  it("matches text without a table exactly as sentence matching always has", () => {
    const words = ["leave", "weeks", "18", "policy", "the", "is", "paid", "P1", "a | b"];
    for (let seed = 1; seed <= 800; seed += 1) {
      const { int, pick } = generator(seed);
      const sentence = () => `${Array.from({ length: 1 + int(7) }, () => pick(words)).join(" ")}${pick([".", "!", "?", ""])}`;
      const chunk = Array.from({ length: 1 + int(5) }, sentence).join(pick([" ", "\n\n"]));
      const paragraph = pick([sentence(), chunk.slice(int(chunk.length + 1)), `| ${pick(words)} | ${pick(words)} |\n|---|---|\n| 18 | paid |`]);
      expect(findRelianceSentences(chunk, paragraph), `seed ${seed}`).toEqual(sentencesAsBefore(chunk, paragraph));
    }
  });
});

/** The matcher as it was before tables were split: what a chunk without a table must still get. */
function sentencesAsBefore(chunk: string, paragraph: string): SentenceRange[] {
  const focus = normalizeForEvidenceMatch(paragraph);
  if (!focus) return [];
  const ranges = [...chunk.matchAll(/[^.!?]+[.!?]+|[^.!?]+$/g)].flatMap((match) => {
    const trimmed = match[0].trim();
    const start = match.index + match[0].length - match[0].trimStart().length;
    return trimmed ? [{ start, end: start + trimmed.length }] : [];
  });
  const textOf = (range: SentenceRange) => normalizeForEvidenceMatch(chunk.slice(range.start, range.end));
  const contained = ranges.filter((r) => (focus.includes(textOf(r)) && textOf(r).length >= 12) || textOf(r).includes(focus));
  if (contained.length > 0) return contained;
  const tokens = (value: string) =>
    (value.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}-]*/gu) ?? []).filter((t) => t.length >= 4 || /\d/.test(t));
  const focusTokens = new Set(tokens(focus));
  let best: SentenceRange | null = null;
  let bestScore = 0;
  for (const range of ranges) {
    const own = tokens(chunk.slice(range.start, range.end));
    if (own.length < 3) continue;
    const score = own.filter((t) => focusTokens.has(t)).length / own.length;
    if (score > bestScore) {
      best = range;
      bestScore = score;
    }
  }
  return best && bestScore >= 0.6 ? [best] : [];
}
