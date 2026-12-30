/**
 * Locates the evidence sentences an answer relied on, so the Library reader can
 * highlight them server-side.
 */

import { cellKey, DELIMITER_CELL, factLineRanges, flatTableRanges, tableRanges, tableRowCells, withoutMarkers } from "./contract";

export function normalizeForEvidenceMatch(value: string) {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

export type SentenceRange = { start: number; end: number };

const MIN_OVERLAP = 0.6;
const MIN_CONTAINED_LENGTH = 12;

function contentTokens(value: string): string[] {
  return (value.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}-]*/gu) ?? []).filter(
    (token) => token.length >= 4 || /\d/.test(token),
  );
}

function sentenceRanges(text: string): SentenceRange[] {
  const ranges: SentenceRange[] = [];
  for (const match of text.matchAll(/[^.!?]+[.!?]+|[^.!?]+$/g)) {
    const raw = match[0];
    const lead = raw.length - raw.trimStart().length;
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      continue;
    }
    const start = (match.index ?? 0) + lead;
    ranges.push({ start, end: start + trimmed.length });
  }
  return ranges;
}

/** A table's data row in a chunk: its range, its compared cells, and its column names when the chunk shows them. */
type Row = SentenceRange & { cells: string[]; header: string[] | null; block: number };
/** `lines`: every table line, header and delimiter included. `firsts`: a block's first line when nothing marks it a header. */
type ChunkTables = { rows: Row[]; lines: SentenceRange[]; firsts: Map<number, Row> };
type AnswerTable = { header: string[]; rows: string[][] };

const PIPE = /(?<!\\)\|/u;
const CLOSING_PIPE = /(?<!\\)\|$/u;

type Line = SentenceRange & { text: string; cells: string[] };

/** One run of lines with a pipe, read as a table: its data rows, or nothing when it is prose that holds pipes. */
function readBlock(lines: Line[], block: number, afterText: boolean, out: ChunkTables) {
  const delimiter = lines.map((line) => line.cells.every((cell) => DELIMITER_CELL.test(cell)));
  const data = lines.filter((_, at) => !delimiter[at]);
  const counts = data.map((line) => line.cells.length);
  const framed = (line: Line) => line.text.startsWith("|") && CLOSING_PIPE.test(line.text);
  const repeated = counts.some((count, at) => count >= 2 && counts.indexOf(count) !== at);
  if (!delimiter.includes(true) && !repeated && !(lines.length === 1 && framed(lines[0]))) {
    return;
  }
  // A row the chunk boundary cut in two has lost an outer pipe or a cell; the overlap repeats it whole.
  const opens = data.some((line) => line.text.startsWith("|"));
  const closes = data.some((line) => CLOSING_PIPE.test(line.text));
  const widest = Math.max(0, ...counts);
  // OCR'd tables have no delimiter row. Under other text their first line is the header; a block that opens the chunk
  // may instead be the middle of a table, so there the answer's column names decide (`usedRows`).
  const bare = !delimiter.includes(true) && !opens && lines.length > 1 && afterText;
  let header: string[] | null = null;
  lines.forEach((line, at) => {
    out.lines.push({ start: line.start, end: line.end });
    if (delimiter[at]) return;
    const cells = line.cells.map(cellKey);
    if (delimiter[at + 1] || (bare && at === 0)) {
      header = cells;
      return;
    }
    if (cells.length < 2 || cells.length !== (header?.length ?? widest)) return;
    if ((opens && !line.text.startsWith("|")) || (closes && !CLOSING_PIPE.test(line.text))) return;
    const row = { start: line.start, end: line.end, cells, header, block };
    if (at === 0) out.firsts.set(block, row);
    out.rows.push(row);
  });
}

function chunkTables(chunkText: string): ChunkTables {
  const out: ChunkTables = { rows: [], lines: [], firsts: new Map() };
  let block: Line[] = [];
  let blocks = 0;
  let fence: string | null = null;
  let offset = 0;
  const close = () => {
    if (block.length > 0) readBlock(block, blocks++, chunkText.slice(0, block[0].start).trim() !== "", out);
    block = [];
  };
  for (const raw of chunkText.split("\n")) {
    const text = raw.trim();
    const mark = /^(`{3,}|~{3,})/.exec(text)?.[1];
    if (mark && (!fence || mark.startsWith(fence))) {
      fence = fence ? null : mark;
      close();
    } else if (!fence && PIPE.test(text)) {
      const start = offset + raw.length - raw.trimStart().length;
      block.push({ start, end: start + text.length, text, cells: tableRowCells(text) });
    } else {
      close();
    }
    offset += raw.length + 1;
  }
  close();
  return out;
}

/** A paragraph's tables (Markdown, or bare copied rows) and the words around them. */
function paragraphParts(paragraphText: string): { tables: AnswerTable[]; prose: string } {
  const lines = withoutMarkers(paragraphText).split("\n");
  const keys = (line: string) => tableRowCells(line).map(cellKey);
  const tables: AnswerTable[] = [];
  const prose: string[] = [];
  let cursor = 0;
  for (const [start, end] of tableRanges(lines)) {
    prose.push(...lines.slice(cursor, start));
    const body = lines.slice(start + 2, end);
    tables.push({ header: keys(lines[start]), rows: body.filter((line) => PIPE.test(line)).map(keys) });
    prose.push(...body.filter((line) => !PIPE.test(line)));
    cursor = end;
  }
  prose.push(...lines.slice(cursor));
  const written = lines.filter((line) => line.trim() !== "");
  if (tables.length === 0 && written.length > 0 && written.every((line) => PIPE.test(line))) {
    return { tables: [{ header: [], rows: written.map(keys) }], prose: "" };
  }
  return { tables, prose: prose.join("\n") };
}

/** Where each of `names` sits in `header`, or null unless every one of them names exactly one column. */
function bind(names: string[], header: string[]): number[] | null {
  const at = names.map((name) => (header.indexOf(name) === header.lastIndexOf(name) ? header.indexOf(name) : -1));
  return at.includes(-1) || new Set(at).size !== at.length ? null : at;
}

/**
 * The chunk rows an answer's table was read from. Under column names, a row fits when each column the answer shows
 * holds the answer's value. Without them (a chunk that starts inside its table), when it holds every value. An answer
 * row that fits different rows, fewer times than it was written, picks none of them: that would be a guess.
 */
function usedRows(tables: ChunkTables, answer: AnswerTable): Row[] {
  const width = Math.max(0, ...answer.rows.map((row) => row.length));
  // A column empty in every row (a citation column, its markers gone) says nothing.
  const columns = Array.from({ length: width }, (_, at) => at).filter((at) => answer.rows.some((row) => row[at]));
  if (columns.length < 2) return [];
  const names = answer.header.length > 0 ? columns.map((at) => answer.header[at] ?? "") : null;
  const wanted = new Map<string, { values: string[]; times: number }>();
  for (const row of answer.rows) {
    const values = columns.map((at) => row[at] ?? "");
    const key = JSON.stringify(values);
    wanted.set(key, { values, times: (wanted.get(key)?.times ?? 0) + 1 });
  }
  const found: Row[] = [];
  for (const { values, times } of wanted.values()) {
    const fits = tables.rows.filter((row) => {
      const first = tables.firsts.get(row.block);
      // An OCR'd table has no delimiter row: its first line is the header when it names every column shown.
      const named = !row.header && names && first && bind(names, first.cells) ? first : null;
      if (named === row) return false;
      const header = row.header ?? named?.cells;
      if (header && names) {
        const at = bind(names, header);
        return at !== null && values.every((value, column) => row.cells[at[column]] === value);
      }
      const left = [...row.cells];
      const present = values.filter(Boolean);
      return (
        present.length >= 2 &&
        present.every((value) => left.includes(value) && left.splice(left.indexOf(value), 1).length === 1)
      );
    });
    if (fits.length <= times || new Set(fits.map((row) => JSON.stringify(row.cells))).size === 1) {
      found.push(...fits.slice(0, times));
    }
  }
  return found;
}

/**
 * The sentences among `ranges` that `focus` relied on. Exact containment in either direction wins; otherwise the single
 * best one by content-token overlap, if it clears a floor. Two table rows that score the same are a guess: neither.
 */
function bestSentences(
  chunkText: string,
  ranges: SentenceRange[],
  focus: string,
  rows: ReadonlySet<SentenceRange>,
): SentenceRange[] {
  const contained = ranges.filter((range) => {
    const sentence = normalizeForEvidenceMatch(chunkText.slice(range.start, range.end));
    if (sentence.length === 0) {
      return false;
    }
    return (
      focus.includes(sentence) && sentence.length >= MIN_CONTAINED_LENGTH ||
      sentence.includes(focus)
    );
  });
  if (contained.length > 0) {
    return contained;
  }
  const focusTokens = new Set(contentTokens(focus));
  let best: SentenceRange | null = null;
  let bestScore = 0;
  let tied = false;
  for (const range of ranges) {
    const tokens = contentTokens(chunkText.slice(range.start, range.end));
    if (tokens.length < 3) {
      continue;
    }
    const score = tokens.filter((token) => focusTokens.has(token)).length / tokens.length;
    if (score > bestScore) {
      best = range;
      bestScore = score;
      tied = false;
    } else if (score === bestScore && best && rows.has(best) && rows.has(range)) {
      tied = true;
    }
  }
  return best && !tied && bestScore >= MIN_OVERLAP ? [best] : [];
}

/** Sentences of the text between the table lines: a table always ends a sentence. */
function proseRanges(chunkText: string, lines: SentenceRange[]): SentenceRange[] {
  const out: SentenceRange[] = [];
  let from = 0;
  for (const line of [...lines, { start: chunkText.length, end: chunkText.length }]) {
    const gap = chunkText.slice(from, line.start);
    out.push(...sentenceRanges(gap).map((range) => ({ start: from + range.start, end: from + range.end })));
    from = line.end;
  }
  return out;
}

/** Whether `chunkText` holds table rows, which are matched one by one. */
export function hasTableRows(chunkText: string): boolean {
  return chunkTables(chunkText).rows.length > 0;
}

/**
 * Sentences and table rows of `chunkText` the paragraph relied on, as ranges inside it, in order and apart. Returns
 * nothing rather than guessing. A table in the paragraph is read row by row; a header never counts.
 */
export function findRelianceSentences(chunkText: string, paragraphText: string): SentenceRange[] {
  if (!normalizeForEvidenceMatch(paragraphText)) {
    return [];
  }
  // The answer's own check already accepted the line, so here the chunk's first line counts too. Two of them is a guess.
  const factLines = factLineRanges(paragraphText, chunkText, true);
  if (factLines.length === 1) {
    return factLines;
  }
  const flatRows = flatTableRanges(paragraphText, chunkText);
  if (flatRows.length > 0) {
    return flatRows;
  }
  const tables = chunkTables(chunkText);
  if (tables.lines.length === 0) {
    return bestSentences(chunkText, sentenceRanges(chunkText), normalizeForEvidenceMatch(paragraphText), new Set());
  }
  const answer = paragraphParts(paragraphText);
  const found: SentenceRange[] = answer.tables.flatMap((table) => usedRows(tables, table));
  const focus = normalizeForEvidenceMatch(answer.prose);
  if (focus) {
    // Words beside a table answer are matched to the chunk's words only: its rows are the table's business.
    const rows = answer.tables.length > 0 ? [] : tables.rows;
    const units = [...proseRanges(chunkText, tables.lines), ...rows].sort((a, b) => a.start - b.start);
    found.push(...bestSentences(chunkText, units, focus, new Set(rows)));
  }
  const unique = new Map(found.map(({ start, end }) => [start, { start, end }]));
  return [...unique.values()].sort((a, b) => a.start - b.start);
}
