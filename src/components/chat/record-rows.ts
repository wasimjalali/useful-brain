import type { AnswerParagraphView } from "@/lib/contracts/chat-view";

// Display only. A spreadsheet row is stored as "header: value; header: value" (lib/ingest/tabular.ts, which escapes
// nothing), so a line counts as a row only when another line of the passage it cites has the same labels. Stored text,
// citations and highlights keep the row as it was.

type Row = { labels: string; fields: Array<[string, string]> };

function fieldsOf(line: string): Row | null {
  const fields: Array<[string, string]> = [];
  for (const part of line.split("; ")) {
    // A second ": " can't be told from a cell that holds one.
    const [label, value, extra] = part.split(": ");
    if (!label || !value || extra !== undefined) return null;
    fields.push([label, value]);
  }
  return fields.length > 1 ? { labels: JSON.stringify(fields.map(([label]) => label)), fields } : null;
}

/** The passages' lines that are rows: whole lines whose labels another line shares. */
function rowsOf(passages: string[]): Map<string, Row> {
  const rows = new Map<string, Row>();
  for (const passage of passages) {
    const parsed = passage.split("\n").flatMap((line) => {
      const row = fieldsOf(line.trim());
      return row ? [[line.trim(), row] as const] : [];
    });
    for (const [line, row] of parsed) {
      if (parsed.filter(([, other]) => other.labels === row.labels).length > 1) rows.set(line, row);
    }
  }
  return rows;
}

type Block = { labels: string; rows: Array<{ fields: Row["fields"]; markers: string }>; citations: number[] };

/** The paragraph as rows, when every line of it is a whole row of one shape from a passage it cites. */
function blockOf({ text, citations }: AnswerParagraphView, passages: Map<number, string>): Block | null {
  const known = rowsOf(citations.flatMap((n) => passages.get(n) ?? []));
  const block: Block = { labels: "", rows: [], citations };
  for (const line of text.split("\n").filter((each) => each.trim() !== "")) {
    const [, words, markers] = /^(.*?)((?:\s*\[\d+\])*\.?)$/.exec(line.trim())!;
    const row = known.get(words) ?? known.get(words.replace(/\.$/, ""));
    if (!row || (block.labels && row.labels !== block.labels)) return null;
    block.labels = row.labels;
    block.rows.push({ fields: row.fields, markers: (markers.match(/\[\d+\]/g) ?? []).join(" ") });
  }
  if (block.rows.length === 0) return null;
  // A row with no marker of its own would lose its chip inside a table: give the last row the ones left over.
  const placed = block.rows.map((row) => row.markers).join(" ");
  const last = block.rows[block.rows.length - 1];
  last.markers = [last.markers, ...citations.map((n) => `[${n}]`).filter((mark) => !placed.includes(mark))].filter(Boolean).join(" ");
  return block;
}

const escape = (words: string) => words.replace(/[\\`*_[\]<>|~#&]/g, "\\$&");

function labelOf(label: string): string {
  const words = label.replaceAll("_", " ");
  return escape(words.charAt(0).toUpperCase() + words.slice(1));
}

/** One row reads as a label and value a line; several of one shape as a table. */
function markdownOf({ rows }: Block): string {
  const marked = (words: string, markers: string) => (markers ? `${words} ${markers}` : words);
  if (rows.length === 1) {
    const [{ fields, markers }] = rows;
    return marked(fields.map(([label, value]) => `${labelOf(label)}: ${escape(value)}`).join("\n"), markers);
  }
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
  const header = rows[0].fields.map(([label]) => labelOf(label));
  return [
    line(header),
    line(header.map(() => "---")),
    ...rows.map(({ fields, markers }) => line(fields.map(([, value], at) => (at === fields.length - 1 ? marked(escape(value), markers) : escape(value))))),
  ].join("\n");
}

/**
 * Paragraphs with their spreadsheet rows as labels and values; neighbours with the same labels become one table.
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
    if (block && last?.block?.labels === block.labels) {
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
