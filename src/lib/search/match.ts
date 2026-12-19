import type { MatchRange, SearchSnippet } from "../contracts/library";

/** Most words a search uses: bounds the SQL (D1 allows 100 bound parameters) and the local scoring. */
export const MAX_SEARCH_TERMS = 8;

const WORD = /[\p{L}\p{N}_]+/gu;

/** Common words dropped from a search that has other words. */
const STOPWORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "how", "i", "in", "is", "it", "of", "on", "or",
  "the", "to", "was", "what", "when", "where", "which", "who", "why", "with",
]);

/**
 * The words of a query, lowercased, unique and in order: letters, digits and underscore only, so syntax in the
 * person's text never reaches FTS5 or a LIKE pattern. Stopwords drop out unless they are all there is.
 */
export function searchTerms(query: string): string[] {
  const words = [...new Set(query.toLowerCase().match(WORD) ?? [])];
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

export type MatchMode = "prefix" | "substring";

/** Terms are word characters only, so they need no regex escaping. */
function termPattern(term: string, mode: MatchMode): RegExp {
  return mode === "prefix" ? new RegExp(`(?<![\\p{L}\\p{N}_])${term}`, "giu") : new RegExp(term, "giu");
}

/**
 * Where the terms occur in `text`, sorted and merged. `prefix` matches at the start of a word (what FTS5 matches),
 * `substring` anywhere (what LIKE matches). Offsets index the original string, never a lowercased copy.
 */
export function findMatches(text: string, terms: string[], mode: MatchMode): MatchRange[] {
  const ranges: MatchRange[] = [];
  for (const term of terms) {
    if (!term) continue;
    for (const match of text.matchAll(termPattern(term, mode))) {
      ranges.push([match.index, match.index + match[0].length]);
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
export function matchedTerms(text: string, terms: string[], mode: MatchMode): Set<string> {
  return new Set(terms.filter((term) => termPattern(term, mode).test(text)));
}

/** How often each term occurs in `text`. */
export function termCounts(text: string, terms: string[], mode: MatchMode): number[] {
  return terms.map((term) => [...text.matchAll(termPattern(term, mode))].length);
}

/** A table row: a line that starts and ends with a pipe. */
const TABLE_ROW = /^\s*\|.*\|\s*$/;
/** A table's delimiter row: dashes with optional colons between pipes. */
const TABLE_RULE = /^\s*\|?(\s*:?-+:?\s*\|)+\s*(:?-+:?\s*)?$/;

/**
 * Text with each Markdown table flattened the way a person would read it aloud: the header and delimiter rows
 * dropped, a row's cells joined by commas and rows by semicolons, and no pipe characters left. Other lines stay.
 */
export function plainText(text: string): string {
  const lines = text.split("\n");
  const out: string[] = [];
  let rows: string[] = [];
  const flush = () => {
    if (rows.length > 0) out.push(rows.join("; "));
    rows = [];
  };
  lines.forEach((line, index) => {
    if (TABLE_RULE.test(line)) return;
    if (TABLE_ROW.test(line)) {
      // A header row is the one right above the delimiter row.
      if (TABLE_RULE.test(lines[index + 1] ?? "")) return;
      const cells = line.trim().slice(1, -1).split("|").map((cell) => cell.trim()).filter(Boolean);
      if (cells.length > 0) rows.push(cells.join(", "));
      return;
    }
    flush();
    out.push(line);
  });
  flush();
  return out.join("\n");
}

export const SNIPPET_LENGTH = 160;
const SNIPPET_LEAD = 40;

/** Where the word holding `at` starts. */
function wordStart(text: string, at: number): number {
  let start = at;
  while (start > 0 && /[\p{L}\p{N}_]/u.test(text[start - 1])) start -= 1;
  return start;
}

/**
 * A one-line excerpt of `text` around its first match, cut at word edges, with an ellipsis on each cut side, and the
 * match ranges inside the excerpt. Tables read as plain text (`plainText`). Starts at the beginning when nothing
 * matches.
 */
export function snippetAround(text: string, terms: string[], mode: MatchMode, length = SNIPPET_LENGTH): SearchSnippet {
  const flat = plainText(text).replace(/\s+/g, " ").trim();
  const first = findMatches(flat, terms, mode)[0];
  let from = 0;
  if (first && first[0] > SNIPPET_LEAD) {
    // Start on the first whole word inside the lead, or at the start of the word holding the match (a substring
    // match can begin inside a word).
    const space = flat.indexOf(" ", first[0] - SNIPPET_LEAD);
    from = space >= 0 && space < first[0] ? space + 1 : wordStart(flat, first[0]);
  }
  let to = Math.min(flat.length, from + length);
  if (to < flat.length) {
    const space = flat.lastIndexOf(" ", to);
    if (space > from) to = space;
  }
  const excerpt = `${from > 0 ? "…" : ""}${flat.slice(from, to).trim()}${to < flat.length ? "…" : ""}`;
  return { text: excerpt, matches: findMatches(excerpt, terms, mode) };
}
