import type { MatchRange, SearchSnippet } from "../contracts/library";
import { stemOf } from "./porter";

/** Most words a search uses: bounds the SQL (D1 allows 100 bound parameters) and the local scoring. */
export const MAX_SEARCH_TERMS = 8;

const WORD = /[\p{L}\p{N}_]+/gu;

/**
 * Common and everyday question words ("how many", "can I", "who has to"), dropped from a search that has other words:
 * nearly every document holds them, so they would decide the ranking.
 */
const STOPWORDS = new Set([
  "a", "am", "an", "and", "any", "are", "as", "at", "be", "been", "by", "can", "could", "did", "do", "does", "each",
  "every", "for", "from", "get", "had", "has", "have", "how", "i", "if", "in", "is", "it", "many", "may", "me",
  "much", "must", "my", "of", "on", "or", "our", "should", "that", "the", "their", "there", "these", "they", "this",
  "those", "to", "was", "we", "were", "what", "when", "where", "which", "who", "why", "will", "with", "would", "you",
  "your",
]);

/**
 * The words of a query, lowercased, unique and in order: letters, digits and underscore only, so syntax in the
 * person's text never reaches FTS5 or a LIKE pattern. Stopwords drop out unless they are all there is.
 */
export function searchTerms(query: string): string[] {
  // "what's" and "I've" would leave "s" and "ve", which start a word in nearly every document.
  const text = query.replace(/(?<=\p{L})['\u2019](?:s|t|m|d|re|ve|ll)(?![\p{L}\p{N}_])/giu, "");
  const words = [...new Set(text.toLowerCase().match(WORD) ?? [])];
  const content = words.filter((word) => !STOPWORDS.has(word));
  return (content.length > 0 ? content : words).slice(0, MAX_SEARCH_TERMS);
}

/** `"t1"* OR "t2"*`: any word may match, each as a prefix (the last one is often half typed). */
export function ftsAnyPrefixQuery(terms: string[]): string | null {
  if (terms.length === 0) {
    return null;
  }
  return terms.map((term) => `"${term.replaceAll('"', '""')}"*`).join(" OR ");
}

/**
 * `prefix`: at the start of a word. `substring`: anywhere (what LIKE matches). `stem`: what FTS5's porter index matches,
 * so a word start, or a whole word whose stem starts with the term's ("runs" and "running").
 */
export type MatchMode = "prefix" | "substring" | "stem";

/** Terms are word characters only, so they need no regex escaping. */
function termPattern(term: string, mode: MatchMode): RegExp {
  return mode === "substring" ? new RegExp(term, "giu") : new RegExp(`(?<![\\p{L}\\p{N}_])${term}`, "giu");
}

/**
 * Where the terms occur in `text`, sorted and merged. Offsets index the original string, never a lowercased copy.
 */
export function findMatches(text: string, terms: string[], mode: MatchMode): MatchRange[] {
  const ranges: MatchRange[] = [];
  for (const term of terms) {
    if (!term) continue;
    for (const match of text.matchAll(termPattern(term, mode))) {
      ranges.push([match.index, match.index + match[0].length]);
    }
  }
  if (mode === "stem") {
    const stems = terms.filter(Boolean).map(stemOf);
    const starts = new Set(ranges.map(([start]) => start));
    for (const match of text.matchAll(WORD)) {
      // A word the term starts keeps its shorter mark.
      if (starts.has(match.index)) continue;
      const stem = stemOf(match[0]);
      if (stems.some((each) => stem.startsWith(each))) ranges.push([match.index, match.index + match[0].length]);
    }
  }
  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: MatchRange[] = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range[0] <= last[1]) {
      last[1] = Math.max(last[1], range[1]);
    } else {
      merged.push([range[0], range[1]]);
    }
  }
  return merged;
}

/** The terms that occur in `text` at least once. */
export function matchedTerms(text: string, terms: string[], mode: "prefix" | "substring"): Set<string> {
  return new Set(terms.filter((term) => termPattern(term, mode).test(text)));
}

/** How often each term occurs in `text`. */
export function termCounts(text: string, terms: string[], mode: "prefix" | "substring"): number[] {
  return terms.map((term) => [...text.matchAll(termPattern(term, mode))].length);
}

/** A table row on its own: a line that starts and ends with a pipe (a passage can begin part-way down a table). */
const TABLE_ROW = /^\s*\|.*\|\s*$/;
/** A pipe that separates cells: one not escaped as `\|`. */
const CELL_PIPE = /(?<!\\)\|/;
/** A delimiter row's cell: dashes with optional colons. */
const RULE_CELL = /^:?-+:?$/;

/** A row's cells, trimmed, outer pipes dropped and `\|` read as a pipe. Empty cells keep their place. */
function tableCells(line: string): string[] {
  let row = line.trim();
  if (row.startsWith("|")) row = row.slice(1);
  if (row.endsWith("|") && !row.endsWith("\\|")) row = row.slice(0, -1);
  return row.split(CELL_PIPE).map((cell) => cell.trim().replaceAll("\\|", "|"));
}

/** A table's delimiter row: has a pipe, and every cell is dashes with optional colons. */
function isTableRule(line: string): boolean {
  return CELL_PIPE.test(line) && tableCells(line).every((cell) => RULE_CELL.test(cell));
}

/** A header row: has a pipe, and the next line is a delimiter row with as many cells. */
function isTableHeader(line: string, next: string | undefined): boolean {
  return (
    CELL_PIPE.test(line) &&
    next !== undefined &&
    isTableRule(next) &&
    tableCells(next).length === tableCells(line).length
  );
}

/** A body row read aloud: each non-empty cell, as `Header: value` when its column has a header. */
function readRow(cells: string[], header: string[]): string {
  return cells
    .map((cell, index) => (cell && header[index] ? `${header[index]}: ${cell}` : cell))
    .filter(Boolean)
    .join(", ");
}

/**
 * Text with each Markdown table flattened the way a person would read it aloud: a body row's cells joined by commas,
 * each named by its column's header (`Plan: Basic, Price: 10`), rows joined by semicolons, and the delimiter row
 * dropped. A table with no body rows reads as its header cells. Tables with or without outer pipes count; rows with
 * outer pipes and no header in sight (a passage that starts part-way down a table) read as bare cells, and a stray
 * delimiter row drops. An escaped `\|` reads as a pipe. Other lines stay.
 */
export function plainText(text: string): string {
  const lines = text.split("\n");
  const out: string[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    let header: string[] = [];
    if (isTableHeader(line, lines[index + 1])) {
      header = tableCells(line);
      index += 2;
    } else if (!TABLE_ROW.test(line)) {
      out.push(line);
      index += 1;
      continue;
    } else if (isTableRule(line)) {
      // A delimiter row whose header is outside the passage.
      index += 1;
      continue;
    }
    const rows: string[] = [];
    // Body rows run to the first line without a cell pipe (a blank line ends a table).
    while (index < lines.length && CELL_PIPE.test(lines[index])) {
      const row = readRow(tableCells(lines[index]), header);
      if (row) rows.push(row);
      index += 1;
    }
    if (rows.length === 0 && header.length > 0) rows.push(header.filter(Boolean).join(", "));
    if (rows.length > 0) out.push(rows.join("; "));
  }
  return out.join("\n");
}

/** A bulleted or numbered list item's marker. */
const LIST_MARKER = /^\s*(?:[-*+]|\d{1,3}[.)])(?:\s+|$)/;

/** Items of one list separated by " · ": their markers go, and a line that isn't indented ends the list. */
function joinListItems(text: string): string {
  let inList = false;
  return text
    .split("\n")
    .map((line) => {
      const marker = LIST_MARKER.exec(line)?.[0];
      if (marker !== undefined) {
        const item = `${inList ? "· " : ""}${line.slice(marker.length)}`;
        inList = true;
        return item;
      }
      if (/^\S/.test(line)) inList = false;
      return line;
    })
    .join("\n");
}

/** A fenced block or an inline code span, holding what's inside it. A passage may stop before a fence closes. */
const CODE = /```[^\n`]*\n([\s\S]*?)(?:\n[ \t]*```|$)|`([^`\n]+)`/g;
/** Stands in for code while the marks around it are removed: a private-use character no document means anything by. */
const HELD = /\uE000(\d+)\uE000/g;

/**
 * A chat message or a passage as plain words: no heading, list, bold or code marks, and a link as its label. List items
 * are kept apart with " · ". What's inside code stays as written. `citations` also drops an answer's citation numbers:
 * only a chat message has them, so a document keeps its brackets. A bracket number stuck to a word stays ("items[0]").
 */
export function withoutMarks(text: string, { citations }: { citations: boolean }): string {
  const code: string[] = [];
  let plain = text
    .replace(CODE, (_, fenced: string | undefined, span: string | undefined) => `\uE000${code.push(fenced ?? span!) - 1}\uE000`)
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
  if (citations) plain = plain.replace(/(?: |(?<![\p{L}\p{N}_\uE000]))\[\d+(?:\s*,\s*\d+)*\]/gu, "");
  plain = plain.replace(/^\s*#{1,6}\s+/gm, "").replace(/\*\*|`/g, "");
  return joinListItems(plain).replace(HELD, (_, at) => code[Number(at)]);
}

export const SNIPPET_LENGTH = 160;
const SNIPPET_LEAD = 40;

/** Where the word holding `at` starts, looking back at most `limit` characters (a long unspaced run is cut). */
function wordStart(text: string, at: number, limit: number): number {
  let start = at;
  while (start > 0 && at - start < limit && /[\p{L}\p{N}_]/u.test(text[start - 1])) start -= 1;
  return start;
}

/**
 * A one-line excerpt of `text` around its first match, cut at word edges, with an ellipsis on each cut side, and the
 * match ranges inside the excerpt. Tables read as plain text (`plainText`). Starts at the beginning when nothing
 * matches.
 */
export function snippetAround(text: string, terms: string[], mode: MatchMode, length = SNIPPET_LENGTH): SearchSnippet {
  // An item left empty by the cleaning would double its separator.
  const flat = plainText(text).replace(/\s+/g, " ").replace(/·(?: ·)+/g, "·").trim();
  const first = findMatches(flat, terms, mode)[0];
  let from = 0;
  if (first && first[0] > SNIPPET_LEAD) {
    // Start on the first whole word inside the lead, or at the start of the word holding the match (a substring
    // match can begin inside a word), never more than the lead before the match.
    const space = flat.indexOf(" ", first[0] - SNIPPET_LEAD);
    from = space >= 0 && space < first[0] ? space + 1 : wordStart(flat, first[0], SNIPPET_LEAD);
  }
  let to = Math.min(flat.length, from + length);
  if (to < flat.length) {
    const space = flat.lastIndexOf(" ", to);
    if (space > from) to = space;
  }
  // A cut can land beside a list separator, which must not open or close the excerpt.
  const body = flat.slice(from, to).replace(/^[\s·]+|[\s·]+$/g, "");
  const excerpt = `${from > 0 ? "…" : ""}${body}${to < flat.length ? "…" : ""}`;
  return { text: excerpt, matches: findMatches(excerpt, terms, mode) };
}
