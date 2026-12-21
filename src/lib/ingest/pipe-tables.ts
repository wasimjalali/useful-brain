/**
 * Text read from an image or scan can hold a table as bare lines ("Date | Day | Occasion"), with no outer pipes and no
 * delimiter row, which Markdown shows as raw text. This writes such a run as a table. It only inserts characters (pipes,
 * a delimiter row, blank lines), so nothing read is lost or reordered and an offset in the text has one place after.
 */

export type PipeTables = {
  text: string;
  /** Where offset `offset` of the input is in `text`; `side` says whether it starts or ends a range. */
  at: (offset: number, side: "start" | "end") => number;
};

/** Uploads whose whole text was read from a picture. */
export const isImageFile = (fileName: string): boolean => /\.(png|jpe?g|webp)$/iu.test(fileName);

const PIPE = /(?<!\\)\|/u;
/** A list, heading or quote line, indented code, inline code, an arrow or `||`: not a table's row. */
const NOT_A_ROW = /^(?: {4}| {0,3}\t)|^\s*(?:#{1,6}|[-*+]|\d{1,9}[.)]|>)(?:\s|$)|`|->|=>|→|\|\|/u;
const MIN_LINES = 3;
/** A longer cell, or a line this long that ends like a sentence, is prose that holds a pipe. */
const MAX_CELL_WORDS = 12;
const SENTENCE_WORDS = 8;

const words = (text: string) => text.split(/\s+/u).filter(Boolean).length;

/** A line's cells when it can be a bare table row, or null. */
function bareCells(line: string): string[] | null {
  const text = line.trim();
  if (NOT_A_ROW.test(line) || (words(text) >= SENTENCE_WORDS && /[.!?]$/u.test(text))) return null;
  // Every pipe stands apart, and none opens or closes the line: `a|b` is code, `| a |` is already a table row.
  if (/(?<![\\\s])\||(?<!\\)\|(?!\s)/u.test(text)) return null;
  const cells = text.split(PIPE).map((cell) => cell.trim());
  if (cells.length < 2 || cells.every((cell) => /^:?-+:?$/u.test(cell))) return null;
  return cells.some((cell) => words(cell) > MAX_CELL_WORDS) ? null : cells;
}

/** Lines inside a fenced code block, fences included. */
function fenced(lines: string[]): boolean[] {
  let fence: string | null = null;
  return lines.map((line) => {
    const mark = /^\s*(`{3,}|~{3,})/u.exec(line)?.[1];
    const inside = fence !== null || mark !== undefined;
    if (mark && fence === null) fence = mark;
    else if (mark && fence && mark.startsWith(fence) && line.trim() === mark) fence = null;
    return inside;
  });
}

/** A delimiter row, with or without outer pipes: the block it is in already holds a table. */
const isDelimiter = (line: string) =>
  line.includes("|") &&
  line.trim().replace(/^\||\|$/gu, "").split("|").every((cell) => /^:?-+:?$/u.test(cell.trim()));

export function pipeTables(input: string): PipeTables {
  const lines = input.split("\n");
  const code = fenced(lines);
  const blank = (at: number) => (lines[at] ?? "").trim() === "";
  const piped = (at: number) => at < lines.length && !code[at] && PIPE.test(lines[at]!);
  const starts: number[] = [];
  lines.reduce((offset, line) => {
    starts.push(offset);
    return offset + line.length + 1;
  }, 0);
  const inserts: Array<{ at: number; value: string }> = [];
  /** Whether the block above (up to a blank line) holds a table, whose rows these lines would be. */
  let tableAbove = false;
  for (let first = 0; first < lines.length; first += 1) {
    if (blank(first)) tableAbove = false;
    if (isDelimiter(lines[first]!) || lines[first]!.trim().startsWith("|")) tableAbove = true;
    if (!piped(first)) continue;
    let end = first;
    while (piped(end)) end += 1;
    const run = lines.slice(first, end);
    const cells = run.map(bareCells);
    const columns = cells[0]?.length;
    if (!tableAbove && run.length >= MIN_LINES && cells.every((row) => row !== null && row.length === columns)) {
      if (first > 0 && !blank(first - 1)) inserts.push({ at: starts[first]!, value: "\n" });
      run.forEach((line, at) => {
        const from = starts[first + at]!;
        inserts.push({ at: from + line.length - line.trimStart().length, value: "| " });
        const to = from + line.trimEnd().length;
        inserts.push({ at: to, value: " |" });
        if (at === 0) inserts.push({ at: to, value: `\n${"|---".repeat(columns!)}|` });
      });
      // A line right under a table would read as one more row.
      if (end < lines.length && !blank(end)) inserts.push({ at: starts[end - 1]! + lines[end - 1]!.length, value: "\n" });
    } else if (run.some((line) => isDelimiter(line) || line.trim().startsWith("|"))) {
      tableAbove = true;
    }
    first = end - 1;
  }
  let text = "";
  let from = 0;
  for (const insert of inserts) {
    text += input.slice(from, insert.at) + insert.value;
    from = insert.at;
  }
  text += input.slice(from);
  const at = (offset: number, side: "start" | "end") =>
    inserts.reduce(
      (moved, insert) => (insert.at < offset || (side === "start" && insert.at === offset) ? moved + insert.value.length : moved),
      offset,
    );
  return { text, at };
}
