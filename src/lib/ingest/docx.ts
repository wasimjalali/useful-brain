import { UploadFailure } from "./error-codes";
import { decodeEntities, entryBytes, inflatedChunks, readZipEntries, ZIP_TIME_BUDGET_MS } from "./zip";

export { ZIP_MAX_ENTRIES as DOCX_MAX_ENTRIES } from "./zip";
export const MAX_EXTRACTED_TEXT_BYTES = 1_000_000;
const MAX_PENDING_XML_CHARS = 4 * 1024 * 1024;
const DOCUMENT_ENTRY = "word/document.xml";

function corrupt(): never {
  throw new UploadFailure("CORRUPT_FILE");
}

const RUN_TOKENS = /<w:t(?:\s[^<>]*)?>([^<]*)<\/w:t>|<w:tab\s*\/>|<w:br\s*\/>|<w:cr\s*\/>/g;

const HEADING = /<w:pStyle\s+w:val="(Title|Heading([1-6]))"/;

function paragraphText(xml: string): string {
  let text = "";
  for (const match of xml.matchAll(RUN_TOKENS)) {
    if (match[1] !== undefined) {
      text += decodeEntities(match[1]);
    } else if (match[0].startsWith("<w:tab")) {
      text += "\t";
    } else {
      text += "\n";
    }
  }
  const trimmed = text.trim();
  if (!trimmed) {
    return "";
  }
  const style = xml.match(HEADING);
  if (style) {
    return `${"#".repeat(style[2] ? Number(style[2]) : 1)} ${trimmed}`;
  }
  return /<w:numPr>/.test(xml) ? `- ${trimmed}` : trimmed;
}

/** What opens and closes a table, its rows and its cells, and what says cells are merged or a row starts off the grid. */
const TABLE_TAGS =
  /<(\/?)w:(tbl(?=[\s>])|t[rc](?=[\s/>]))|<w:(?:vMerge|hMerge|cellMerge|gridBefore|gridAfter)(?=[\s/>])|<w:gridSpan(?![^<>]*\sw:val=["']1["'])/g;

/** `|  ` at least: what an empty cell adds to a pipe table. A row counts as a cell too. */
const MIN_CELL_BYTES = 3;

const utf8Bytes = (text: string) => new TextEncoder().encode(text).byteLength;

type OpenTable = {
  /** Tables open at this point: over 1 is a table in a cell. */
  depth: number;
  /** Its paragraphs as text outside a table is written, for a table that can't be a pipe table. */
  paragraphs: string[];
  /** Each row's cells, or null once the table can't be a pipe table. */
  rows: string[][] | null;
  /** Cells and rows so far. */
  cells: number;
};

/** A cell on one line, its pipes escaped. Backslashes right before a pipe are doubled, or they would undo the escape. */
const pipeCell = (text: string) =>
  text
    .trim()
    .replace(/\s+/g, " ")
    .replace(/\\+\|?|\|/g, (run) => (run.endsWith("|") ? `${run.slice(0, -1).repeat(2)}\\|` : run));

/** The rows as a pipe table, or null when they're no grid of at least two columns and two rows. */
function pipeTable(rows: string[][]): string | null {
  // A deleted row (tracked changes) is left without text.
  const filled = rows.filter((row) => row.some((cell) => cell.trim() !== ""));
  const columns = filled[0]?.length ?? 0;
  if (columns < 2 || filled.length < 2 || filled.some((row) => row.length !== columns)) {
    return null;
  }
  const lines = filled.map((row) => `| ${row.map(pipeCell).join(" | ")} |`);
  return [lines[0], `|${" --- |".repeat(columns)}`, ...lines.slice(1)].join("\n");
}

/**
 * Text of word/document.xml, one blank line between paragraphs, headings as Markdown. A table is a pipe table, its first
 * row the header. One with merged cells, a table or heading in a cell or rows of different lengths has no pipe form that
 * keeps each value under its column, so its paragraphs are read like any other.
 */
export async function extractDocxText(bytes: Uint8Array): Promise<string> {
  const deadline = Date.now() + ZIP_TIME_BUDGET_MS;
  const entries = readZipEntries(bytes);
  const entry = entries.find((candidate) => candidate.name === DOCUMENT_ENTRY);
  if (!entry) {
    return corrupt();
  }
  const decoder = new TextDecoder("utf-8", { fatal: false, ignoreBOM: false });
  const paragraphs: string[] = [];
  let textBytes = 0;
  let pending = "";
  let table = null as OpenTable | null;
  const charge = (added: number) => {
    textBytes += added;
    if (textBytes > MAX_EXTRACTED_TEXT_BYTES) {
      throw new UploadFailure("TEXT_TOO_LARGE");
    }
  };
  const closeTable = ({ paragraphs: lines, rows }: OpenTable) => {
    const piped = rows && pipeTable(rows);
    if (piped) {
      // Its paragraphs are charged already.
      charge(utf8Bytes(piped) - lines.reduce((sum, line) => sum + utf8Bytes(line) + 2, -2));
      paragraphs.push(piped);
    } else {
      for (const line of lines) paragraphs.push(line);
    }
    table = null;
  };
  /** Follows the table tags before a paragraph's text. */
  const trackTables = (xml: string) => {
    let last = 0;
    for (const { 1: closing, 2: name, index } of xml.matchAll(TABLE_TAGS)) {
      last = index;
      if (name === "tbl" && !closing) {
        table ??= { depth: 0, paragraphs: [], rows: [], cells: 0 };
        table.depth += 1;
        if (table.depth > 1) table.rows = null;
      } else if (name === "tbl" && table) {
        table.depth -= 1;
        if (table.depth === 0) closeTable(table);
      } else if (table?.rows && !closing) {
        if (name === "tr" && (table.cells += 1) * MIN_CELL_BYTES <= MAX_EXTRACTED_TEXT_BYTES) {
          table.rows.push([]);
        } else if (name === "tc" && table.rows.length > 0 && (table.cells += 1) * MIN_CELL_BYTES <= MAX_EXTRACTED_TEXT_BYTES) {
          table.rows.at(-1)!.push("");
        } else {
          table.rows = null;
        }
      }
    }
    // Text before the last tag belongs to a paragraph around the table (a text box), not to this cell.
    if (table?.rows && last > 0 && paragraphText(xml.slice(0, last))) table.rows = null;
  };
  const take = (paragraph: string) => {
    trackTables(paragraph);
    const text = paragraphText(paragraph);
    if (!text) {
      return;
    }
    charge(utf8Bytes(text) + 2);
    if (!table) {
      paragraphs.push(text);
      return;
    }
    table.paragraphs.push(text);
    const row = table.rows?.at(-1);
    if (row && row.length > 0 && !HEADING.test(paragraph)) {
      row.push(`${row.pop()!} ${text}`);
    } else {
      table.rows = null;
    }
  };
  for await (const chunk of inflatedChunks(entryBytes(bytes, entry), entry, deadline)) {
    pending += decoder.decode(chunk, { stream: true });
    for (let close = pending.indexOf("</w:p>"); close >= 0; close = pending.indexOf("</w:p>")) {
      take(pending.slice(0, close + 6));
      pending = pending.slice(close + 6);
    }
    if (pending.length > MAX_PENDING_XML_CHARS) {
      return corrupt();
    }
  }
  pending += decoder.decode();
  take(pending);
  if (table) {
    // The file breaks off inside a table.
    closeTable({ ...table, rows: null });
  }
  return paragraphs.join("\n\n");
}
