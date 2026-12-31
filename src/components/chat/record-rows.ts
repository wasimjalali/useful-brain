import type { AnswerParagraphView } from "@/lib/contracts/chat-view";

// Display only. A spreadsheet row is stored as "header: value; header: value" (lib/ingest/tabular.ts, which escapes
// nothing), so words are reshaped only when they are whole pairs, in order, of a passage line whose labels other lines
// of that passage share. Stored text, citations and highlights keep the row as it was.

type Pair = [label: string, value: string];
type Row = Pair[];

function pairsOf(line: string): Row | null {
  const row: Row = [];
  for (const part of line.split("; ")) {
    // A second ": " can't be told from a cell that holds one.
    const [label, value, extra] = part.split(": ");
    if (!label || !value || extra !== undefined) return null;
    row.push([label, value]);
  }
  return row;
}

/** Whether `part` is a run of neighbours in `whole`, in order. */
const runsIn = (part: string[], whole: string[]) => whole.some((_, at) => part.every((each, i) => each === whole[at + i]));

const labelsOf = (row: Row) => row.map(([label]) => label);
const cellsOf = (row: Row) => row.map((pair) => JSON.stringify(pair));

/**
 * The lines of a passage that are rows. Two lines with the same labels make a shape; a line with a run of a shape's
 * labels is a row too (empty cells, or a chunk that starts inside its first row).
 */
function rowsOf(passage: string): Row[] {
  const rows = passage.split("\n").flatMap((line) => {
    const row = pairsOf(line.trim());
    return row ? [row] : [];
  });
  const keys = rows.map((row) => JSON.stringify(labelsOf(row)));
  const shapes = rows.filter((row, at) => row.length > 1 && keys.indexOf(keys[at]) !== keys.lastIndexOf(keys[at])).map(labelsOf);
  return rows.filter((row) => shapes.some((shape) => runsIn(labelsOf(row), shape)));
}

type Block = { labels: string; rows: Array<{ pairs: Row; markers: string }>; citations: number[] };

/**
 * The paragraph as rows, when every line of it is pairs of one shape from a passage it cites. A hidden source sends no
 * passage, so a line of two pairs or more that no other cited passage has is taken as a row of it.
 */
function blockOf({ text, citations, hidden = {} }: AnswerParagraphView, passages: Map<number, string>): Block | null {
  const lost = citations.filter((n) => n in hidden);
  const cited = citations.map((n) => ({ n, rows: rowsOf(passages.get(n) ?? "").map(cellsOf) }));
  const block: Block = { labels: "", rows: [], citations };
  const holders: number[][] = [];
  for (const line of text.split("\n").filter((each) => each.trim() !== "")) {
    const [, words, markers, stop] = /^(.*?)((?:\s*\[\d+\])*)(\.?)$/.exec(line.trim())!;
    let found: { pairs: Row; holders: number[] } | null = null;
    // The cell exactly first: its own full stop may be the one after the markers, or the answer may have added one.
    for (const candidate of [words + stop, words, words.replace(/\.$/, "")]) {
      const pairs = pairsOf(candidate);
      if (!pairs) continue;
      const holding = cited.filter(({ rows }) => rows.some((row) => runsIn(cellsOf(pairs), row))).map(({ n }) => n);
      if (holding.length > 0) {
        found = { pairs, holders: holding };
        break;
      }
    }
    if (!found && lost.length > 0 && !citations.some((n) => passages.get(n)?.includes(words))) {
      const pairs = pairsOf(words + stop);
      // Which of several hidden sources held it isn't known, so they all stay after the last row.
      if (pairs && pairs.length > 1) found = { pairs, holders: lost.length === 1 ? lost : [] };
    }
    if (!found) return null;
    const labels = JSON.stringify(labelsOf(found.pairs));
    if (block.labels && labels !== block.labels) return null;
    block.labels = labels;
    block.rows.push({ pairs: found.pairs, markers: (markers.match(/\[\d+\]/g) ?? []).join(" ") });
    holders.push(found.holders);
  }
  if (block.rows.length === 0) return null;
  // A row with no marker of its own would lose its chip inside a table: it takes the citations that hold it.
  block.rows.forEach((row, at) => {
    row.markers ||= holders[at].map((n) => `[${n}]`).join(" ");
  });
  // A citation that holds none of these rows stays after the last one, where a paragraph's chips show.
  const placed = block.rows.map((row) => row.markers).join(" ");
  const loose = citations.filter((n) => !placed.includes(`[${n}]`) && !holders.some((held) => held.includes(n)));
  const last = block.rows[block.rows.length - 1];
  last.markers = [last.markers, ...loose.map((n) => `[${n}]`)].join(" ");
  return block;
}

// ":" and "." too: a bare web address would be read as a link, which keeps the backslashes inside it.
const escape = (words: string) => words.replace(/[\\`*_[\]<>|~#&:.]/g, "\\$&");

function labelOf(label: string): string {
  const words = label.replaceAll("_", " ");
  return escape(words.charAt(0).toUpperCase() + words.slice(1));
}

/** One row, or rows of one cell, read as a label and value a line; several of one shape as a table. */
function markdownOf({ rows }: Block): string {
  const marked = (words: string, markers: string) => `${words} ${markers}`;
  if (rows.length === 1 || rows[0].pairs.length === 1) {
    return rows
      .map(({ pairs, markers }) => marked(pairs.map(([label, value]) => `${labelOf(label)}: ${escape(value)}`).join("\n"), markers))
      .join("\n");
  }
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
  const header = labelsOf(rows[0].pairs).map(labelOf);
  return [
    line(header),
    line(header.map(() => "---")),
    ...rows.map(({ pairs, markers }) =>
      line(pairs.map(([, value], at) => (at === pairs.length - 1 ? marked(escape(value), markers) : escape(value)))),
    ),
  ].join("\n");
}

/**
 * Paragraphs with their spreadsheet rows as labels and values; neighbouring rows with the same labels become one table.
 * `seen` counts the leading paragraphs the person already read, and comes back counted in the new paragraphs.
 */
export function formatRecordRows(
  paragraphs: AnswerParagraphView[],
  passages: Map<number, string>,
  seen: number,
): { paragraphs: AnswerParagraphView[]; seen: number } {
  const out: Array<{ paragraph: AnswerParagraphView; block: Block | null; from: number }> = [];
  paragraphs.forEach((paragraph, from) => {
    const block = blockOf(paragraph, passages);
    const last = out[out.length - 1];
    if (block && block.rows[0].pairs.length > 1 && last?.block?.labels === block.labels) {
      last.block.rows.push(...block.rows);
      last.block.citations = [...new Set([...last.block.citations, ...block.citations])];
    } else out.push({ paragraph, block, from });
  });
  return {
    paragraphs: out.map(({ paragraph, block }) =>
      block ? { ...paragraph, text: markdownOf(block), citations: block.citations } : paragraph,
    ),
    seen: out.filter(({ from }) => from < seen).length,
  };
}
