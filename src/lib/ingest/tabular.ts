import { UploadFailure } from "./error-codes";
import { decodeEntities, readZipEntries, readZipEntryText, ZIP_TIME_BUDGET_MS, type ZipEntry } from "./zip";

/**
 * Largest sheet or shared-strings XML read as one string. Cell markup runs about twice the text it
 * yields, so this is several times what can fit the 1,000,000-byte document limit.
 */
const MAX_XML_CHARS = 8 * 1024 * 1024;
/** Excel's own grid: column XFD, row 1,048,576. A reference past it is a damaged or hostile file. */
const MAX_COLUMNS = 16_384;
const MAX_ROWS = 1_048_576;

/** A row's filled cells as [column index, text], in column order. Empty cells are left out. */
export type Row = Array<[number, string]>;

function corrupt(): never {
  throw new UploadFailure("CORRUPT_FILE");
}

const utf8 = new TextEncoder();

/** UTF-8 bytes of text written so far, across every sheet; past the limit the file fails at once. */
export class TextBudget {
  private used = 0;
  constructor(private readonly limit: number) {}
  /** Charges one piece of text (plus a separator) and returns it; throws once the total passes the limit. */
  add(text: string): string {
    this.used += utf8.encode(text).byteLength + 2;
    if (this.used > this.limit) {
      throw new UploadFailure("TEXT_TOO_LARGE");
    }
    return text;
  }
}

/**
 * Rows as self-describing records, one per line: "Header: value; Header: value". A chunk cut
 * anywhere in a long table still says what each number means. Rows before the first row with two
 * or more filled cells (a title) stay plain lines, and so does a header with no rows under it; a
 * blank header becomes "Column C".
 */
export function recordsText(rows: Row[], budget: TextBudget): string {
  const firstWide = rows.findIndex((row) => row.length >= 2);
  const headerAt = rows.slice(firstWide + 1).some((row) => row.length > 0) ? firstWide : -1;
  const lines: string[] = [];
  for (const row of headerAt < 0 ? rows : rows.slice(0, headerAt)) {
    if (row.length > 0) {
      lines.push(row.map(([, text]) => budget.add(text)).join("; "));
    }
  }
  if (headerAt >= 0) {
    const header = new Map(rows[headerAt]!);
    for (const row of rows.slice(headerAt + 1)) {
      if (row.length > 0) {
        // Each field is charged before the line is joined, so one very wide or long row can't outgrow the budget.
        lines.push(
          row.map(([column, text]) => budget.add(`${header.get(column) ?? `Column ${columnName(column)}`}: ${text}`)).join("; "),
        );
      }
    }
  }
  return lines.join("\n");
}

function columnName(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
}

/** Trimmed filled cells, in column order. */
function filled(cells: Array<[number, string]>): Row {
  return cells.map(([column, text]): [number, string] => [column, text.trim()]).filter(([, text]) => text !== "");
}

/**
 * RFC 4180 CSV: quoted fields, doubled quotes, line breaks inside quotes. The delimiter is a comma,
 * semicolon or tab, whichever the first line uses most outside quotes.
 */
export function parseCsv(text: string): string[][] {
  const firstLine = text.replace(/"[^"]*"/g, "").split(/\r?\n/, 1)[0] ?? "";
  const counts = [",", ";", "\t"].map((candidate) => [candidate, firstLine.split(candidate).length] as const);
  const delimiter = counts.reduce((best, next) => (next[1] > best[1] ? next : best))[0];
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  // A field that was quoted counts even when empty: a last line of "" is a row.
  let sawQuote = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"' && field === "") {
      quoted = true;
      sawQuote = true;
    } else if (char === delimiter) {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") {
        index += 1;
      }
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      sawQuote = false;
    } else {
      field += char;
    }
  }
  if (quoted) {
    return corrupt();
  }
  if (field !== "" || row.length > 0 || sawQuote) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** CSV rows as records, within the text budget. */
export function csvRecords(text: string, limit: number): string {
  return recordsText(
    parseCsv(text).map((cells) => filled(cells.map((cell, column): [number, string] => [column, cell]))),
    new TextBudget(limit),
  );
}

// Writers differ in namespace prefixes (Excel none, the OpenXML SDK "x:", ElementTree "ns0:"), so every
// tag matches with any prefix.
const P = "(?:[\\w.-]+:)?";

/**
 * Every <name> element in order, with its attribute text and body, in one linear pass: the opening
 * tag is found by a regex that can't run past the next "<" or ">", the closing tag by indexOf. An element that is never
 * closed makes the file damaged (a lazy regex would rescan the rest of the XML for each one).
 */
function* elements(xml: string, name: string): Generator<{ attributes: string; body: string; start: number; end: number }> {
  const open = new RegExp(`<((?:[\\w.-]+:)?)${name}(?=[\\s/>])([^<>]*)>`, "g");
  for (let match = open.exec(xml); match; match = open.exec(xml)) {
    const attributes = match[2]!;
    if (attributes.endsWith("/")) {
      yield { attributes: attributes.slice(0, -1), body: "", start: match.index, end: open.lastIndex };
      continue;
    }
    const closing = `</${match[1]}${name}>`;
    const end = xml.indexOf(closing, open.lastIndex);
    if (end < 0) {
      return corrupt();
    }
    yield { attributes, body: xml.slice(open.lastIndex, end), start: match.index, end: end + closing.length };
    open.lastIndex = end + closing.length;
  }
}
const SHEET = new RegExp(`<${P}sheet\\b[^<>]*>`, "g");
const RELATIONSHIP = new RegExp(`<${P}Relationship\\b[^<>]*>`, "g");
const NUM_FMT = new RegExp(`<${P}numFmt\\b[^<>]*>`, "g");
const XF = new RegExp(`<${P}xf\\b[^<>]*>`, "g");
const TEXT_RUN = new RegExp(`<${P}t(?:\\s[^<>]*)?>([^<]*)<\\/${P}t>`, "g");
const VALUE = new RegExp(`<${P}v>([^<]*)<\\/${P}v>`);
const DATE_1904 = new RegExp(`<${P}workbookPr\\b[^<>]*\\sdate1904="(1|true)"`);

/** An attribute's value; `name` may carry any namespace prefix when written as `*:id`. */
function attribute(tag: string, name: string): string | undefined {
  const pattern = name.startsWith("*:") ? `[\\w.-]+:${name.slice(2)}` : name;
  const match = tag.match(new RegExp(`\\s${pattern}=(?:"([^"]*)"|'([^']*)')`));
  return match ? decodeEntities(match[1] ?? match[2]!) : undefined;
}

/** The body of the first <name> element, or "" (found in one linear pass, like every element here). */
const firstBody = (xml: string, name: string) => elements(xml, name).next().value?.body ?? "";

/** Text of every <t> run, leaving out phonetic guides (<rPh>). */
function runText(xml: string): string {
  let shown = "";
  let at = 0;
  for (const guide of elements(xml, "rPh")) {
    shown += xml.slice(at, guide.start);
    at = guide.end;
  }
  shown += xml.slice(at);
  let text = "";
  for (const match of shown.matchAll(TEXT_RUN)) {
    text += decodeEntities(match[1]!);
  }
  return text;
}

const BUILT_IN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);
const BUILT_IN_PERCENT_FORMATS = new Set([9, 10]);

type NumberKind = "date" | "percent" | "number";

/** How each cell style shows a number, from xl/styles.xml. */
function numberKinds(stylesXml: string | null): NumberKind[] {
  if (!stylesXml) {
    return [];
  }
  const custom = new Map<number, string>();
  for (const match of stylesXml.matchAll(NUM_FMT)) {
    custom.set(Number(attribute(match[0], "numFmtId")), attribute(match[0], "formatCode") ?? "");
  }
  const customKinds = new Map<number, NumberKind>();
  const cellXfs = firstBody(stylesXml, "cellXfs");
  return [...cellXfs.matchAll(XF)].map((match): NumberKind => {
    const id = Number(attribute(match[0], "numFmtId") ?? "0");
    if (BUILT_IN_DATE_FORMATS.has(id)) {
      return "date";
    }
    if (BUILT_IN_PERCENT_FORMATS.has(id)) {
      return "percent";
    }
    const kind = customKinds.get(id) ?? kindOf(custom.get(id) ?? "");
    customKinds.set(id, kind);
    return kind;
  });
}

/** Quoted literals, escapes and [colour] or [$-locale] blocks hold letters that are not date parts. A block left open runs to the end. */
function kindOf(format: string): NumberKind {
  const code = format.replace(/"[^"]*"|\\.|\[[^\]]*(?:\]|$)/g, "");
  if (code.includes("%")) {
    return "percent";
  }
  return /[dmyhs]/i.test(code) && !/^general$/i.test(code) ? "date" : "number";
}

function plainNumber(value: number): string {
  return String(Number(value.toPrecision(15)));
}

/** Excel serial day to ISO text: a date, a time, or both. */
function serialDate(serial: number, date1904: boolean): string {
  if (serial < 0 || serial > 2_958_465) {
    return plainNumber(serial);
  }
  const days = Math.floor(serial);
  const seconds = Math.round((serial - days) * 86_400);
  // 1900 system: day 1 is 1900-01-01 and Excel counts a 29 Feb 1900 that never was, so day 61 onward is off by one.
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, days >= 61 ? 30 : 31);
  const iso = new Date(epoch + days * 86_400_000 + seconds * 1_000).toISOString();
  const time = seconds === 0 ? "" : iso.slice(11, seconds % 60 === 0 ? 16 : 19);
  if (days === 0 && !date1904) {
    return time || "00:00";
  }
  return time ? `${iso.slice(0, 10)} ${time}` : iso.slice(0, 10);
}

function columnIndex(reference: string | undefined, next: number): number {
  const letters = reference?.match(/^([A-Z]{1,3})\d*$/)?.[1];
  if (reference !== undefined && !letters) {
    return corrupt();
  }
  const column = letters ? [...letters].reduce((sum, char) => sum * 26 + char.charCodeAt(0) - 64, 0) - 1 : next;
  return column < MAX_COLUMNS ? column : corrupt();
}

function sheetRows(xml: string, shared: string[], kinds: NumberKind[], date1904: boolean): Row[] {
  const rows: Row[] = [];
  for (const row of elements(xml, "row")) {
    if (rows.length >= MAX_ROWS) {
      return corrupt();
    }
    const cells: Array<[number, string]> = [];
    let next = 0;
    for (const cell of elements(row.body, "c")) {
      const tag = `<c${cell.attributes}>`;
      const column = columnIndex(attribute(tag, "r"), next);
      next = column + 1;
      const body = cell.body;
      const raw = body.match(VALUE)?.[1];
      const type = attribute(tag, "t") ?? "n";
      let value = "";
      if (type === "inlineStr") {
        value = runText(firstBody(body, "is"));
      } else if (raw === undefined) {
        value = "";
      } else if (type === "s") {
        value = shared[Number(raw)] ?? corrupt();
      } else if (type === "b") {
        value = raw === "1" ? "TRUE" : "FALSE";
      } else if (type === "n") {
        const number = Number(raw);
        if (raw.trim() === "" || !Number.isFinite(number)) {
          return corrupt();
        }
        const kind = kinds[Number(attribute(tag, "s") ?? "0")] ?? "number";
        value =
          kind === "date" ? serialDate(number, date1904) : kind === "percent" ? `${plainNumber(number * 100)}%` : plainNumber(number);
      } else {
        // str (formula text), e (error) and d (ISO date) are already text.
        value = decodeEntities(raw);
      }
      cells.push([column, value]);
    }
    rows.push(filled(cells.sort(([a], [b]) => a - b)));
  }
  return rows;
}

function zipPath(target: string): string {
  const parts: string[] = [];
  for (const part of (target.startsWith("/") ? target.slice(1) : `xl/${target}`).split("/")) {
    if (part === "..") {
      parts.pop();
    } else if (part !== "." && part !== "") {
      parts.push(part);
    }
  }
  return parts.join("/");
}

/** Every visible sheet as a "## Sheet name" section of row records, within `limit` bytes. */
export async function extractXlsxText(bytes: Uint8Array, limit: number): Promise<string> {
  const deadline = Date.now() + ZIP_TIME_BUDGET_MS;
  const entries: ZipEntry[] = readZipEntries(bytes);
  const read = (name: string) => readZipEntryText(bytes, entries, name, deadline, MAX_XML_CHARS);
  const workbook = (await read("xl/workbook.xml")) ?? corrupt();
  const relations = (await read("xl/_rels/workbook.xml.rels")) ?? corrupt();
  const targets = new Map<string, string>();
  for (const match of relations.matchAll(RELATIONSHIP)) {
    const id = attribute(match[0], "Id");
    const target = attribute(match[0], "Target");
    if (id && target) {
      targets.set(id, zipPath(target));
    }
  }
  const sharedXml = await read("xl/sharedStrings.xml");
  const shared = sharedXml ? Array.from(elements(sharedXml, "si"), (item) => runText(item.body)) : [];
  const kinds = numberKinds(await read("xl/styles.xml"));
  const date1904 = DATE_1904.test(workbook);
  const budget = new TextBudget(limit);
  const sections: string[] = [];
  // A workbook may list one sheet part many times; each is read once.
  const seen = new Set<string>();
  for (const match of workbook.matchAll(SHEET)) {
    const state = attribute(match[0], "state");
    if (state === "hidden" || state === "veryHidden") {
      continue;
    }
    const path = targets.get(attribute(match[0], "*:id") ?? "");
    if (path && seen.has(path)) {
      continue;
    }
    const xml = path ? await read(path) : null;
    if (path === undefined || xml === null) {
      return corrupt();
    }
    seen.add(path);
    const name = budget.add(`## ${attribute(match[0], "name") ?? "Sheet"}`);
    const body = recordsText(sheetRows(xml, shared, kinds, date1904), budget);
    if (body) {
      sections.push(`${name}\n\n${body}`);
    }
  }
  return sections.join("\n\n");
}
