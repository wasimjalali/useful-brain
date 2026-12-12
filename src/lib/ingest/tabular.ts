import { UploadFailure } from "./error-codes";
import { decodeEntities, readZipEntries, readZipEntryText, ZIP_TIME_BUDGET_MS, type ZipEntry } from "./zip";

/** Largest sheet or shared-strings XML read as one string; past it the text could not fit a document anyway. */
const MAX_XML_CHARS = 32 * 1024 * 1024;

type Cell = string;
type Row = Cell[];

function corrupt(): never {
  throw new UploadFailure("CORRUPT_FILE");
}

/**
 * Rows as self-describing records, one per line: "Header: value; Header: value". A chunk cut
 * anywhere in a long table still says what each number means. Rows before the first row with two
 * or more filled cells (a title) stay plain lines; a blank header becomes "Column C".
 */
export function recordsText(rows: Row[]): string {
  const filled = (row: Row) => row.filter((cell) => cell.trim() !== "").length;
  const headerAt = rows.findIndex((row) => filled(row) >= 2);
  const lines: string[] = [];
  for (const row of headerAt < 0 ? rows : rows.slice(0, headerAt)) {
    const text = row.map((cell) => cell.trim()).filter(Boolean).join("; ");
    if (text) {
      lines.push(text);
    }
  }
  if (headerAt < 0) {
    return lines.join("\n");
  }
  const header = rows[headerAt]!.map((cell, index) => cell.trim() || `Column ${columnName(index)}`);
  for (const row of rows.slice(headerAt + 1)) {
    const fields: string[] = [];
    row.forEach((cell, index) => {
      const value = cell.trim();
      if (value) {
        fields.push(`${header[index] ?? `Column ${columnName(index)}`}: ${value}`);
      }
    });
    if (fields.length > 0) {
      lines.push(fields.join("; "));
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

/** RFC 4180 CSV: quoted fields, doubled quotes, line breaks inside quotes. Comma, semicolon or tab, picked from the first line. */
export function parseCsv(text: string): Row[] {
  const firstLine = text.slice(0, text.search(/\r?\n|$/));
  const counts = [",", ";", "\t"].map((candidate) => [candidate, firstLine.split(candidate).length] as const);
  const delimiter = counts.reduce((best, next) => (next[1] > best[1] ? next : best))[0];
  const rows: Row[] = [];
  let row: Row = [];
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

function attribute(tag: string, name: string): string | undefined {
  const match = tag.match(new RegExp(`\\s${name}="([^"]*)"`));
  return match ? decodeEntities(match[1]!) : undefined;
}

/** Text of every <t> run, leaving out phonetic guides (<rPh>). */
function runText(xml: string): string {
  let text = "";
  for (const match of xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "").matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)) {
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
  for (const match of stylesXml.matchAll(/<numFmt\b[^>]*\/?>/g)) {
    const id = Number(attribute(match[0], "numFmtId"));
    custom.set(id, attribute(match[0], "formatCode") ?? "");
  }
  const cellXfs = stylesXml.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/)?.[1] ?? "";
  return [...cellXfs.matchAll(/<xf\b[^>]*\/?>/g)].map((match): NumberKind => {
    const id = Number(attribute(match[0], "numFmtId") ?? "0");
    if (BUILT_IN_DATE_FORMATS.has(id)) {
      return "date";
    }
    if (BUILT_IN_PERCENT_FORMATS.has(id)) {
      return "percent";
    }
    // Quoted literals, escapes and [colour] or [$-locale] blocks hold letters that are not date parts.
    const code = (custom.get(id) ?? "").replace(/"[^"]*"|\\.|\[[^\]]*\]/g, "");
    if (code.includes("%")) {
      return "percent";
    }
    return /[dmyhs]/i.test(code) && !/^general$/i.test(code) ? "date" : "number";
  });
}

function plainNumber(value: number): string {
  return String(Number(value.toPrecision(15)));
}

/** Excel serial day to ISO text: a date, a time, or both. */
function serialDate(serial: number, date1904: boolean): string {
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

function sheetRows(xml: string, shared: string[], kinds: NumberKind[], date1904: boolean): Row[] {
  const rows: Row[] = [];
  for (const rowMatch of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const at = Number(attribute(rowMatch[0], "r") ?? rows.length + 1) - 1;
    const row: Row = [];
    let next = 0;
    for (const cellMatch of (rowMatch[2] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const tag = `<c${cellMatch[1]}>`;
      const ref = attribute(tag, "r")?.match(/^([A-Z]+)/)?.[1];
      const column = ref ? [...ref].reduce((sum, char) => sum * 26 + char.charCodeAt(0) - 64, 0) - 1 : next;
      next = column + 1;
      const body = cellMatch[2] ?? "";
      const raw = body.match(/<v>([^<]*)<\/v>/)?.[1];
      const type = attribute(tag, "t") ?? "n";
      let value = "";
      if (type === "inlineStr") {
        value = runText(body.match(/<is>([\s\S]*?)<\/is>/)?.[1] ?? "");
      } else if (raw === undefined) {
        value = "";
      } else if (type === "s") {
        value = shared[Number(raw)] ?? corrupt();
      } else if (type === "b") {
        value = raw === "1" ? "TRUE" : "FALSE";
      } else if (type === "n") {
        const number = Number(raw);
        if (!Number.isFinite(number)) {
          return corrupt();
        }
        const kind = kinds[Number(attribute(tag, "s") ?? "0")] ?? "number";
        value =
          kind === "date" ? serialDate(number, date1904) : kind === "percent" ? `${plainNumber(number * 100)}%` : plainNumber(number);
      } else {
        // str (formula text), e (error) and d (ISO date) are already text.
        value = decodeEntities(raw);
      }
      row[column] = value;
    }
    rows[at] = Array.from(row, (cell) => cell ?? "");
  }
  return Array.from(rows, (row) => row ?? []);
}

function zipPath(target: string): string {
  return target.startsWith("/") ? target.slice(1) : `xl/${target}`;
}

/** Every visible sheet as a "## Sheet name" section of row records. */
export async function extractXlsxText(bytes: Uint8Array): Promise<string> {
  const deadline = Date.now() + ZIP_TIME_BUDGET_MS;
  const entries: ZipEntry[] = readZipEntries(bytes);
  const read = (name: string) => readZipEntryText(bytes, entries, name, deadline, MAX_XML_CHARS);
  const workbook = (await read("xl/workbook.xml")) ?? corrupt();
  const relations = (await read("xl/_rels/workbook.xml.rels")) ?? corrupt();
  const targets = new Map<string, string>();
  for (const match of relations.matchAll(/<Relationship\b[^>]*\/?>/g)) {
    const id = attribute(match[0], "Id");
    const target = attribute(match[0], "Target");
    if (id && target) {
      targets.set(id, zipPath(target));
    }
  }
  const sharedXml = await read("xl/sharedStrings.xml");
  const shared = sharedXml ? [...sharedXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((match) => runText(match[1]!)) : [];
  const kinds = numberKinds(await read("xl/styles.xml"));
  const date1904 = /<workbookPr\b[^>]*\sdate1904="(1|true)"/.test(workbook);
  const sections: string[] = [];
  for (const match of workbook.matchAll(/<sheet\b[^>]*\/?>/g)) {
    const state = attribute(match[0], "state");
    if (state === "hidden" || state === "veryHidden") {
      continue;
    }
    const path = targets.get(attribute(match[0], "r:id") ?? "");
    const xml = path ? await read(path) : null;
    if (xml === null) {
      return corrupt();
    }
    const body = recordsText(sheetRows(xml, shared, kinds, date1904));
    if (body) {
      sections.push(`## ${attribute(match[0], "name") ?? "Sheet"}\n\n${body}`);
    }
  }
  return sections.join("\n\n");
}
