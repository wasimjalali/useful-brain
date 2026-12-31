// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { deflateSync, inflateSync } from "node:zlib";

import { describe, expect, it, vi } from "vitest";

import type { WorkersAiRunner } from "../embeddings/workers-ai-embed";
import { UploadFailure } from "./error-codes";
import { extractUploadText, MAX_IMAGE_BYTES, MAX_SCANNED_PAGES } from "./extract";
import { checkDecodedSize, checkImageSizes, pdfImages, MAX_PDF_PAGES } from "./pdf-limits";
import { csvRecords, parseCsv } from "./tabular";
import { encodePng, VISION_MODEL } from "./vision";
import { imagePdf } from "../../test/pdf-fixtures";
import { seededRandom } from "../../test/seeded-random";

const CORPUS = path.join(process.cwd(), "content/brightwell");
const corpusFile = (file: string) => new Uint8Array(readFileSync(path.join(CORPUS, file)));
const enc = (text: string) => new TextEncoder().encode(text);

async function failureOf(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    if (error instanceof UploadFailure) {
      return error.code;
    }
    throw error;
  }
  return "none";
}

/** A stand-in vision model that records what it was sent. */
function fakeVision(reply: unknown = { response: "TRANSCRIBED", usage: { completion_tokens: 3 } }) {
  const calls: Array<{ model: string; image: string }> = [];
  const ai: WorkersAiRunner = {
    async run(model, input) {
      const messages = input.messages as Array<{ content: Array<{ type: string; image_url?: { url: string } }> }>;
      calls.push({ model, image: messages[0]!.content.find((part) => part.type === "image_url")!.image_url!.url });
      return reply;
    },
  };
  return { ai, calls };
}

/** A zip of stored (uncompressed) entries, enough for hand-written XLSX parts. */
function storedZip(entries: Record<string, string>): Uint8Array {
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(entries)) {
    const nameBytes = enc(name);
    const data = enc(text);
    const local = new Uint8Array(30 + nameBytes.length + data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(data, 30 + nameBytes.length);
    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    locals.push(local);
    centrals.push(central);
    offset += local.length;
  }
  const directorySize = centrals.reduce((total, part) => total + part.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, centrals.length, true);
  ev.setUint16(10, centrals.length, true);
  ev.setUint32(12, directorySize, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + directorySize + 22);
  let at = 0;
  for (const part of [...locals, ...centrals, end]) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="r"';

function xlsx(sheets: Array<{ name: string; xml: string; state?: string }>, extra: Record<string, string> = {}, date1904 = false) {
  const parts: Record<string, string> = {
    "xl/workbook.xml": `<workbook ${NS}>${date1904 ? '<workbookPr date1904="1"/>' : "<workbookPr/>"}<sheets>${sheets
      .map((sheet, index) => `<sheet name="${sheet.name}" sheetId="${index + 1}"${sheet.state ? ` state="${sheet.state}"` : ""} r:id="rId${index + 1}"/>`)
      .join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships>${sheets
      .map((_, index) => `<Relationship Id="rId${index + 1}" Type="sheet" Target="${index === 0 ? "/xl/" : ""}worksheets/sheet${index + 1}.xml"/>`)
      .join("")}</Relationships>`,
    ...extra,
  };
  sheets.forEach((sheet, index) => {
    parts[`xl/worksheets/sheet${index + 1}.xml`] = `<worksheet ${NS}><sheetData>${sheet.xml}</sheetData></worksheet>`;
  });
  return storedZip(parts);
}

describe("spreadsheets become row records", () => {
  it("reads the Brightwell price list and budget, one record per row with its headers", async () => {
    const prices = (await extractUploadText("price-list-2027.xlsx", corpusFile("sales/price-list-2027.xlsx"), null)).text;
    expect(prices).toContain("## Price list");
    expect(prices).toContain(
      "SKU: RLY-PRM; Product: Relay Premium (unlimited connectors); Unit: per organization per month; List price USD (annual billing): 2400; EUR: 2232; CAD: 3264; Minimum: none",
    );
    const budget = (await extractUploadText("fy2027-budget.xlsx", corpusFile("finance/fy2027-budget.xlsx"), null)).text;
    expect(budget).toContain("## Department budgets");
    expect(budget).toContain("## Assumptions");
    expect(budget).toMatch(/Department: Engineering; .*FY2027 budget \(USD thousands\): 38400/);
  });

  it("reads the Brightwell headcount CSV", async () => {
    const { text, title } = await extractUploadText("headcount-2026-11.csv", corpusFile("hr/headcount-2026-11.csv"), null);
    expect(title).toBe("headcount-2026-11");
    expect(text.split("\n")).toContain("department: support; office: Toronto; headcount: 33; open_roles: 4");
  });

  it("reads a sheet whose number format is very long and never closes a bracket", async () => {
    const styles = `<styleSheet ${NS}><numFmts><numFmt numFmtId="164" formatCode="0${"[".repeat(150_000)}"/></numFmts><cellXfs>${'<xf numFmtId="164"/>'.repeat(50)}</cellXfs></styleSheet>`;
    const bytes = xlsx([{ name: "Stock", xml: '<row r="1"><c r="A1" s="1"><v>7</v></c></row>' }], { "xl/styles.xml": styles });
    expect((await extractUploadText("stock.xlsx", bytes, null)).text).toContain("7");
  });

  it("shows dates, times, percentages, booleans and rich text as a person sees them, and skips hidden sheets", async () => {
    const styles = `<styleSheet ${NS}><numFmts><numFmt numFmtId="164" formatCode="d mmm yyyy"/><numFmt numFmtId="165" formatCode="&quot;Qty&quot; 0"/><numFmt numFmtId="166" formatCode="hh:mm"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="10"/><xf numFmtId="165"/><xf numFmtId="166"/></cellXfs></styleSheet>`;
    const shared = `<sst ${NS}><si><t>Office</t></si><si><r><t>Den</t></r><r><t xml:space="preserve">ver &amp; co</t></r><rPh><t>デンバー</t></rPh></si></sst>`;
    const bytes = xlsx(
      [
        {
          name: "Plan",
          xml:
            '<row r="1"><c r="A1" t="inlineStr"><is><t>Closures 2027</t></is></c></row>' +
            '<row r="3"><c r="A3" t="s"><v>0</v></c><c r="B3" t="inlineStr"><is><t>Day</t></is></c><c r="C3" t="inlineStr"><is><t>Also</t></is></c><c r="D3" t="inlineStr"><is><t>Rate</t></is></c><c r="E3" t="inlineStr"><is><t>Open</t></is></c><c r="F3" t="inlineStr"><is><t>Qty</t></is></c><c r="G3" t="inlineStr"><is><t>At</t></is></c></row>' +
            '<row r="4"><c r="A4" t="s"><v>1</v></c><c r="B4" s="1"><v>46388</v></c><c r="C4" s="2"><v>46549</v></c><c r="D4" s="3"><v>0.025</v></c><c r="E4" t="b"><v>0</v></c><c r="F4" s="4"><v>7</v></c><c r="G4" s="5"><v>0.395833333333333</v></c><c r="I4"><v>0.30000000000000004</v></c></row>',
        },
        { name: "Secret", xml: '<row r="1"><c r="A1" t="inlineStr"><is><t>hidden fact</t></is></c><c r="B1" t="inlineStr"><is><t>x</t></is></c></row>', state: "hidden" },
      ],
      { "xl/styles.xml": styles, "xl/sharedStrings.xml": shared },
    );
    const { text } = await extractUploadText("plan.xlsx", bytes, null);
    expect(text).toBe(
      "## Plan\n\nClosures 2027\nOffice: Denver & co; Day: 2027-01-01; Also: 2027-06-11; Rate: 2.5%; Open: FALSE; Qty: 7; At: 09:30; Column I: 0.3",
    );
  });

  it("counts dates from 1904 when the workbook says so", async () => {
    const styles = `<styleSheet ${NS}><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>`;
    const row = '<row r="1"><c r="A1" t="inlineStr"><is><t>When</t></is></c><c r="B1" t="inlineStr"><is><t>What</t></is></c></row><row r="2"><c r="A2" s="1"><v>0</v></c><c r="B2" t="inlineStr"><is><t>start</t></is></c></row>';
    const { text } = await extractUploadText("old.xlsx", xlsx([{ name: "S", xml: row }], { "xl/styles.xml": styles }, true), null);
    expect(text).toContain("When: 1904-01-01; What: start");
  });

  it("rejects an xlsx missing its workbook, and a sheet that points at a missing part", async () => {
    expect(await failureOf(() => extractUploadText("a.xlsx", storedZip({ "x.xml": "<a/>" }), null))).toBe("CORRUPT_FILE");
    const broken = storedZip({
      "xl/workbook.xml": `<workbook ${NS}><sheets><sheet name="S" sheetId="1" r:id="rId9"/></sheets></workbook>`,
      "xl/_rels/workbook.xml.rels": "<Relationships/>",
    });
    expect(await failureOf(() => extractUploadText("a.xlsx", broken, null))).toBe("CORRUPT_FILE");
    expect(await failureOf(() => extractUploadText("a.xlsx", enc("not a zip"), null))).toBe("CORRUPT_FILE");
  });

  it("parses any RFC 4180 CSV back to the rows that wrote it", () => {
    // Seeded so a failure replays: fields with quotes, delimiters, line breaks and unicode.
    const random = seededRandom(20261212);
    const alphabet = ["a", "Z", "7", " ", ",", ";", "\t", '"', "\n", "\r\n", "é", "₹", "😀", ""];
    for (let run = 0; run < 300; run += 1) {
      const width = random.int(1, 5);
      const rows = Array.from({ length: random.int(1, 6) }, () =>
        Array.from({ length: width }, () => Array.from({ length: random.int(0, 5) }, () => random.pick(alphabet)).join("")),
      );
      // A header with two plain fields fixes the delimiter, as real exports do.
      rows.unshift(Array.from({ length: width }, (_, index) => `h${index}`));
      const csv = rows.map((row) => row.map((field) => `"${field.replace(/"/g, '""')}"`).join(",")).join("\r\n");
      expect(parseCsv(csv), csv).toEqual(rows);
    }
  });

  it("picks semicolon or tab delimiters, and rejects an unclosed quote", async () => {
    expect(parseCsv("a;b\n1;2")).toEqual([["a", "b"], ["1", "2"]]);
    expect(parseCsv("a\tb\r\n1\t2\r\n")).toEqual([["a", "b"], ["1", "2"]]);
    expect(await failureOf(() => extractUploadText("a.csv", enc('a,b\n"1,2'), null))).toBe("CORRUPT_FILE");
    expect(await failureOf(() => extractUploadText("a.csv", enc("﻿\n\n"), null))).toBe("EMPTY_FILE");
    expect(csvRecords("Name,,Age\nAna,x,3,extra", 1_000)).toBe("Name: Ana; Column B: x; Age: 3; Column D: extra");
    // A lone header row is still content.
    expect(csvRecords("Rate,2.5%", 1_000)).toBe("Rate; 2.5%");
    // A delimiter inside a quoted header doesn't count.
    expect(parseCsv('"Name, full";"Age"\n"Ana, B";3')).toEqual([["Name, full", "Age"], ["Ana, B", "3"]]);
  });

  it("refuses a binary file renamed .csv", async () => {
    expect(await failureOf(() => extractUploadText("sheet.csv", corpusFile("sales/price-list-2027.xlsx"), null))).toBe("CORRUPT_FILE");
  });

  it("reads Excel's Windows CSV export (Windows-1252) and UTF-16 with a BOM", async () => {
    const windows = Uint8Array.from([...enc("City,Price\nZ"), 0xfc, ...enc("rich,"), 0x80, ...enc("5")]);
    expect((await extractUploadText("w.csv", windows, null)).text).toBe("City: Zürich; Price: €5");
    const utf16 = new Uint8Array([0xff, 0xfe, ...Array.from("a,b\n1,é", (char) => [char.charCodeAt(0), 0]).flat()]);
    expect((await extractUploadText("u.csv", utf16, null)).text).toBe("a: 1; b: é");
  });

  it("stops at the text limit while writing, not after (a long header repeated per row)", async () => {
    const csv = `${"H".repeat(64_000)},b\n${"x,1\n".repeat(100)}`;
    expect(await failureOf(() => extractUploadText("wide.csv", enc(csv), null))).toBe("TEXT_TOO_LARGE");
    expect(await failureOf(() => extractUploadText("big.csv", new Uint8Array(2_000_001).fill(97), null))).toBe("TEXT_TOO_LARGE");
  });

  it("refuses cell references past Excel's grid and keeps far-right cells sparse", async () => {
    const far = '<row><c r="ZZZZZZ1" t="inlineStr"><is><t>x</t></is></c></row>';
    expect(await failureOf(() => extractUploadText("far.xlsx", xlsx([{ name: "S", xml: far }]), null))).toBe("CORRUPT_FILE");
    const wide = Array.from({ length: 3_000 }, (_, index) => `<row r="${index + 1}"><c r="A${index + 1}"><v>${index}</v></c><c r="XFD${index + 1}"><v>1</v></c></row>`).join("");
    const { text } = await extractUploadText("wide.xlsx", xlsx([{ name: "S", xml: wide }]), null);
    expect(text.split("\n").at(-1)).toBe("0: 2999; 1: 1");
  });

  it("stops one enormous row at the budget, and refuses unclosed rows in linear time", async () => {
    const label = "L".repeat(30_000);
    const header = Array.from({ length: 16_384 }, () => '<c t="s"><v>0</v></c>').join("");
    const wide = xlsx([{ name: "S", xml: `<row>${header}</row><row>${header}</row>` }], {
      "xl/sharedStrings.xml": `<sst ${NS}><si><t>${label}</t></si></sst>`,
    });
    expect(await failureOf(() => extractUploadText("wide.xlsx", wide, null))).toBe("TEXT_TOO_LARGE");
    const unclosed = xlsx([{ name: "S", xml: '<row r="1"><c><v>1</v></c>'.repeat(160_000) }]);
    expect(await failureOf(() => extractUploadText("open.xlsx", unclosed, null))).toBe("CORRUPT_FILE");
    // Opening tags with no ">" left in the row can't make each scan run to the end either.
    const cells = xlsx([{ name: "S", xml: `<row>${"<c ".repeat(80_000)}</row>` }]);
    expect(await failureOf(() => extractUploadText("cells.xlsx", cells, null))).toBe("NO_TEXT");
  });

  it("refuses unclosed phonetic guides, inline strings and cell styles in linear time", async () => {
    const row = '<row r="1"><c r="A1" t="s"><v>0</v></c></row>';
    const cases = [
      xlsx([{ name: "S", xml: row }], { "xl/sharedStrings.xml": `<sst ${NS}><si>${"<rPh>x".repeat(50_000)}<t>a</t></si></sst>` }),
      xlsx([{ name: "S", xml: `<row r="1"><c r="A1" t="inlineStr">${"<is>x".repeat(50_000)}</c></row>` }]),
      xlsx([{ name: "S", xml: '<row r="1"><c r="A1"><v>1</v></c></row>' }], { "xl/styles.xml": `<styleSheet ${NS}>${"<cellXfs>".repeat(50_000)}</styleSheet>` }),
    ];
    for (const file of cases) {
      expect(await failureOf(() => extractUploadText("guides.xlsx", file, null))).toBe("CORRUPT_FILE");
    }
  });

  it("reads each sheet part once however often the workbook lists it", async () => {
    const parts = {
      "xl/workbook.xml": `<workbook ${NS}><sheets>${'<sheet name="S" sheetId="1" r:id="rId1"/>'.repeat(2_000)}</sheets></workbook>`,
      "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
      "xl/worksheets/sheet1.xml": `<worksheet ${NS}><sheetData><row><c t="inlineStr"><is><t>a</t></is></c><c t="inlineStr"><is><t>b</t></is></c></row><row><c><v>1</v></c><c><v>2</v></c></row></sheetData></worksheet>`,
    };
    expect((await extractUploadText("dup.xlsx", storedZip(parts), null)).text).toBe("## S\n\na: 1; b: 2");
  });

  it("reads workbooks written with namespace prefixes and relative part paths", async () => {
    const parts = {
      "xl/workbook.xml": '<x:workbook xmlns:x="m" xmlns:rel="r"><x:sheets><x:sheet name="Data" sheetId="1" rel:id="rId1"/></x:sheets></x:workbook>',
      "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="rId1" Target="./worksheets/../worksheets/data.xml"/></Relationships>',
      "xl/worksheets/data.xml": '<ns0:worksheet xmlns:ns0="m"><ns0:sheetData><ns0:row><ns0:c t="inlineStr"><ns0:is><ns0:t>k</ns0:t></ns0:is></ns0:c><ns0:c t="inlineStr"><ns0:is><ns0:t>v</ns0:t></ns0:is></ns0:c></ns0:row><ns0:row><ns0:c r="A2" t="inlineStr"><ns0:is><ns0:t>x</ns0:t></ns0:is></ns0:c><ns0:c r="B2"><ns0:v>3</ns0:v></ns0:c></ns0:row></ns0:sheetData></ns0:worksheet>',
    };
    expect((await extractUploadText("sdk.xlsx", storedZip(parts), null)).text).toBe("## Data\n\nk: x; v: 3");
  });
});

describe("Word files from any writer", () => {
  it("reads a python-docx file whose unread style parts compress 30x", async () => {
    const { text, title } = await extractUploadText("nda-policy.docx", corpusFile("legal/nda-policy.docx"), null);
    expect(title).toBe("NDA Policy");
    expect(text).toContain("A sales director can sign a standard mutual NDA with a prospect");
  });
});

const wordFile = (body: string) => storedZip({ "word/document.xml": `<w:document><w:body>${body}</w:body></w:document>` });
const wordText = async (body: string) => (await extractUploadText("a.docx", wordFile(body), null)).text;
const p = (text: string, properties = "") => `<w:p>${properties}<w:r><w:t>${text}</w:t></w:r></w:p>`;
const cell = (content: string, properties = "") => `<w:tc><w:tcPr>${properties}</w:tcPr>${content}</w:tc>`;
const tableOf = (...rows: string[][]) => `<w:tbl>${rows.map((cells) => `<w:tr w:rsidR="1">${cells.join("")}</w:tr>`).join("")}</w:tbl>`;
const HEADER = [cell(p("Plan")), cell(p("Price"))];

describe("a Word file's tables", () => {
  it.each<[string, string, string]>([
    [
      "are pipe tables between the paragraphs around them",
      p("Before") + tableOf(HEADER, [cell(p("Relay")), cell(p("$70"))]) + p("After"),
      "Before\n\n| Plan | Price |\n| --- | --- |\n| Relay | $70 |\n\nAfter",
    ],
    [
      "keep an empty cell in its place",
      tableOf([cell("<w:p/>"), cell(p("Price"))], [cell(p("Relay")), cell("<w:p></w:p>")], [cell("<w:p/>"), cell(p("$9"))]),
      "|  | Price |\n| --- | --- |\n| Relay |  |\n|  | $9 |",
    ],
    [
      "keep a self-closed cell in its place",
      tableOf(HEADER, ["<w:tc/>", cell(p("$70"))], [cell(p("Relay")), "<w:tc/>"]),
      "| Plan | Price |\n| --- | --- |\n|  | $70 |\n| Relay |  |",
    ],
    [
      "join a cell's paragraphs, line breaks and tabs with a space",
      tableOf(HEADER, [cell(p("Relay") + "<w:p/>" + p("Premium")), cell("<w:p><w:r><w:t>$70</w:t><w:br/><w:t>a</w:t><w:tab/><w:t>month</w:t></w:r></w:p>")]),
      "| Plan | Price |\n| --- | --- |\n| Relay Premium | $70 a month |",
    ],
    [
      "escape pipes, also after a backslash",
      tableOf(HEADER, [cell(p("a|b")), cell(p("c\\|d\\"))]),
      "| Plan | Price |\n| --- | --- |\n| a\\|b | c\\\\\\|d\\ |",
    ],
    [
      "leave out deleted text and rows, and keep inserted ones",
      tableOf(
        HEADER,
        [cell("<w:p><w:del><w:r><w:delText>Old</w:delText></w:r></w:del></w:p>"), cell("<w:p><w:del><w:r><w:delText>$1</w:delText></w:r></w:del></w:p>")],
        [cell("<w:p><w:del><w:r><w:delText>Old</w:delText></w:r></w:del><w:ins><w:r><w:t>New</w:t></w:r></w:ins></w:p>"), cell(p("$2"))],
      ),
      "| Plan | Price |\n| --- | --- |\n| New | $2 |",
    ],
    [
      "are read inside a content control, and a span of one column is no merge",
      `<w:sdt><w:sdtContent>${tableOf([cell(p("Plan"), '<w:gridSpan w:val="1"/>'), cell(p("Price"))], [`<w:sdt><w:sdtContent>${cell(p("Relay"))}</w:sdtContent></w:sdt>`, cell(p("$70"))])}</w:sdtContent></w:sdt>`,
      "| Plan | Price |\n| --- | --- |\n| Relay | $70 |",
    ],
  ])("%s", async (_name, body, expected) => {
    expect(await wordText(body)).toBe(expected);
  });

  const plain = [cell(p("Relay")), cell(p("$70"))];
  it.each<[string, string, string]>([
    ["a cell merged across", tableOf([cell(p("Plans"), '<w:gridSpan w:val="2"/>')], plain), "Plans\n\nRelay\n\n$70"],
    ["cells merged down", tableOf([cell(p("A"), '<w:vMerge w:val="restart"/>'), cell(p("B"))], [cell("<w:p/>", "<w:vMerge/>"), cell(p("C"))]), "A\n\nB\n\nC"],
    ["rows of different lengths", tableOf(HEADER, [cell(p("Relay"))]), "Plan\n\nPrice\n\nRelay"],
    [
      "rows that start in different columns",
      tableOf(HEADER, plain).replace('<w:tr w:rsidR="1">', "$&<w:trPr><w:gridBefore w:val=\"1\"/></w:trPr>"),
      "Plan\n\nPrice\n\nRelay\n\n$70",
    ],
    [
      "a table in a cell",
      tableOf(HEADER, [cell(p("Relay") + tableOf(HEADER, plain) + p("end")), cell(p("$70"))]) + p("After"),
      "Plan\n\nPrice\n\nRelay\n\nPlan\n\nPrice\n\nRelay\n\n$70\n\nend\n\n$70\n\nAfter",
    ],
    ["too many rows", tableOf(HEADER, plain).replace("</w:tbl>", `${`${"<w:tr></w:tr>".repeat(500)}<w:p></w:p>`.repeat(700)}$&`), "Plan\n\nPrice\n\nRelay\n\n$70"],
    ["one row", tableOf(HEADER), "Plan\n\nPrice"],
    ["one column", tableOf([cell(p("Note"))], [cell(p("Text"))]), "Note\n\nText"],
    ["a heading in a cell", tableOf([cell(p("Fees", '<w:pPr><w:pStyle w:val="Heading2"/></w:pPr>')), cell(p("x"))], plain), "## Fees\n\nx\n\nRelay\n\n$70"],
    ["a table in a text box", `<w:p><w:r><w:t>Out</w:t><w:txbxContent>${tableOf(HEADER, plain)}</w:txbxContent></w:r></w:p>`, "OutPlan\n\nPrice\n\nRelay\n\n$70"],
    ["a table the file breaks off in", `<w:tbl><w:tr>${HEADER.join("")}</w:tr><w:tr>${plain.join("")}`, "Plan\n\nPrice\n\nRelay\n\n$70"],
  ])("stay a line per paragraph with %s", async (_name, body, expected) => {
    expect(await wordText(body)).toBe(expected);
  });

  it("hold every cell of the Brightwell files, in the row it stands in", async () => {
    const { text } = await extractUploadText("nda-policy.docx", corpusFile("legal/nda-policy.docx"), null);
    expect(text).toContain(
      "\n\n| Template | When it is used |\n| --- | --- |\n| Mutual NDA, version 4 | Prospects, where both sides share information |\n" +
        "| One-way NDA | Vendors, where Brightwell discloses information and the vendor does not share its own |\n\n",
    );
  });

  it("count their pipes toward the text limit, also when they're large or unfinished", async () => {
    const long = "x".repeat(499_000);
    const near = tableOf([cell(p(long)), cell(p(long))], ...Array.from({ length: 400 }, () => [cell(p("a")), cell("<w:p/>")]));
    expect(await failureOf(() => wordText(near))).toBe("TEXT_TOO_LARGE");
    const empty = tableOf(HEADER, plain, ["<w:tc><w:p></w:p></w:tc>".repeat(400_000)]);
    expect(await wordText(empty)).toBe("Plan\n\nPrice\n\nRelay\n\n$70");
    // A long run of backslashes stays as it is.
    const slashes = "\\".repeat(200_000);
    expect(await wordText(tableOf(HEADER, [cell(p(slashes)), cell(p("|"))]))).toContain(`| ${slashes} | \\| |`);
    // Unfinished text tags are left out.
    expect(await wordText(`${"<w:t ".repeat(400_000)}${p("a")}`)).toBe("a");
    // Tables opened inside each other and never closed cost one pass.
    expect(await wordText(`<w:tbl><w:tr><w:tc>${p("a")}`.repeat(20_000))).toBe(Array(20_000).fill("a").join("\n\n"));
  });
});

/** A title of its own for each slide: digits don't count, so it differs by a letter. */
const slideTitle = (page: number) => `A slide about topic ${String.fromCharCode(65 + page)}`;

describe("images and scanned pages go through the vision model", () => {
  it("reads each Brightwell image with the model, sending its real type", async () => {
    const { ai, calls } = fakeVision();
    const png = await extractUploadText("org-chart.png", corpusFile("hr/org-chart.png"), ai);
    expect(png).toEqual({ text: "TRANSCRIBED", title: "org-chart" });
    // A JPEG named .png is still sent as a JPEG.
    await extractUploadText("whiteboard.png", corpusFile("engineering/relay-5-launch-whiteboard.jpg"), ai);
    expect(calls.map((call) => [call.model, call.image.slice(0, 23)])).toEqual([
      [VISION_MODEL, "data:image/png;base64,i"],
      [VISION_MODEL, "data:image/jpeg;base64,"],
    ]);
  });

  it("OCRs only the pages of a PDF that have no text layer", async () => {
    const { ai, calls } = fakeVision();
    const scan = await extractUploadText("vendor.pdf", corpusFile("finance/vendor-exception-ex-2026-0147.pdf"), ai);
    expect(scan.text).toBe("TRANSCRIBED");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.image.startsWith("data:image/png;base64,")).toBe(true);
    calls.length = 0;
    const text = await extractUploadText("calendar.pdf", corpusFile("executive/board-reporting-calendar.pdf"), ai);
    expect(text.text).toContain("Board Reporting Calendar");
    expect(calls).toEqual([]);
  });

  it("refuses a scan with more pages than the cap before any model call", async () => {
    const { ai, calls } = fakeVision();
    expect((await extractUploadText("two.pdf", imagePdf(2), ai)).text).toBe("TRANSCRIBED\n\nTRANSCRIBED");
    calls.length = 0;
    expect(await failureOf(() => extractUploadText("many.pdf", imagePdf(MAX_SCANNED_PAGES + 1), ai))).toBe("TOO_MANY_PAGES");
    expect(calls).toEqual([]);
  });

  it("adds a transcription to a page's short text, and keeps a long photo deck's text layer as it is", async () => {
    const { ai, calls } = fakeVision();
    expect((await extractUploadText("deck.pdf", imagePdf(2, { caption: "Q1 plan" }), ai)).text).toBe(
      "Q1 plan\n\nTRANSCRIBED\n\nQ1 plan\n\nTRANSCRIBED",
    );
    calls.length = 0;
    const long = await extractUploadText("deck.pdf", imagePdf(MAX_SCANNED_PAGES + 2, { caption: slideTitle }), ai);
    expect(long.text.split("\n\n")).toHaveLength(MAX_SCANNED_PAGES + 2);
    expect(calls).toEqual([]);
    // Past the cap, pages with no text at all (scans among titled photo slides) are still read.
    const mixed = imagePdf(MAX_SCANNED_PAGES + 5, { caption: slideTitle, captionPages: 10 });
    expect((await extractUploadText("mixed.pdf", mixed, ai)).text.match(/TRANSCRIBED/g)).toHaveLength(15);
    expect(calls).toHaveLength(15);
    calls.length = 0;
    // A long scan behind one typed cover sheet is refused, not indexed as the cover alone.
    const fax = imagePdf(MAX_SCANNED_PAGES + 5, { caption: "Fax cover sheet for the lease file", captionPages: 1 });
    expect(await failureOf(() => extractUploadText("fax.pdf", fax, ai))).toBe("TOO_MANY_PAGES");
    expect(calls).toEqual([]);
  });

  it.each([
    ["a page number", "Page 1"],
    ["a longer stamp", "Confidential - Brightwell Ltd, page 1"],
  ])("never publishes a long scan with only %s from each page", async (_what, caption) => {
    const { ai, calls } = fakeVision();
    expect(await failureOf(() => extractUploadText("scan.pdf", imagePdf(MAX_SCANNED_PAGES + 1, { caption }), ai))).toBe("TOO_MANY_PAGES");
    expect(calls).toHaveLength(0);
    const read = await extractUploadText("scan.pdf", imagePdf(2, { caption }), ai);
    expect(read.text).toBe(`${caption}\n\nTRANSCRIBED\n\n${caption}\n\nTRANSCRIBED`);
  });

  it("reads a long deck of full-page photos by its titles, each its own", async () => {
    const { ai, calls } = fakeVision();
    const { text } = await extractUploadText("deck.pdf", imagePdf(25, { caption: slideTitle }), ai);
    expect(text.split("\n\n")).toEqual(Array.from({ length: 25 }, (_, page) => slideTitle(page)));
    expect(calls).toEqual([]);
  });

  it("refuses a long stamped scan with a cover and a signature page that say other things", async () => {
    const { ai, calls } = fakeVision();
    const caption = (page: number) => (page === 0 ? "Supply agreement" : page === 22 ? "Signed by both parties" : `Brightwell, page ${page}`);
    expect(await failureOf(() => extractUploadText("scan.pdf", imagePdf(23, { caption }), ai))).toBe("TOO_MANY_PAGES");
    expect(calls).toEqual([]);
  });

  it("reads a long file whose short pages carry only a logo, however many pixels it has", async () => {
    const { ai, calls } = fakeVision();
    const pdf = imagePdf(MAX_SCANNED_PAGES + 2, { caption: "Brightwell intake form", side: 300, page: 900 });
    const { text } = await extractUploadText("forms.pdf", pdf, ai);
    expect(text.split("\n\n")).toHaveLength(MAX_SCANNED_PAGES + 2);
    expect(calls).toHaveLength(0);
  });

  it("keeps the file name as a scan's title, whatever the model wrote as a heading", async () => {
    const { ai } = fakeVision({ response: "# Lease Summary\n\nRent is due monthly.", usage: { completion_tokens: 9 } });
    expect((await extractUploadText("lease-scan.pdf", imagePdf(1), ai)).title).toBe("lease-scan");
    expect((await extractUploadText("notes.md", enc("# Lease Summary\n\nRent."), ai)).title).toBe("Lease Summary");
  });

  it("doesn't count blank filler pages as scanned pages", async () => {
    const { ai, calls } = fakeVision();
    const pdf = imagePdf(5 + MAX_SCANNED_PAGES + 1, { caption: slideTitle, captionPages: 5, blankPages: MAX_SCANNED_PAGES + 1 });
    expect((await extractUploadText("report.pdf", pdf, ai)).text).toContain(slideTitle(4));
    expect(calls).toEqual([]);
  });

  type PhotoPage = { side?: number; text?: string; copies?: number; sizes?: [number, number][]; mask?: boolean; broken?: boolean; content?: string; colorSpace?: string; softMask?: boolean; layout?: "strips" | "sideways"; shades?: number[]; masks?: boolean[]; rgb?: boolean[]; drawn?: number[]; referenced?: boolean };
  /**
   * Pages that each may paint deflated images (one of `side` pixels, `copies` different ones, or one per width and height in `sizes`; grey, or an all-ink
   * 1-bit ImageMask) and a line of text; small next to their pixel count. They cover the page, or share it as strips of `sizes`.
   * `drawn` says which image each strip draws, `masks` and `rgb` which images are of that kind. `referenced` gives an image its size by reference.
   */
  function photoPdf(pages: PhotoPage[]): Uint8Array {
    const parts: Buffer[] = [];
    const objects: (string | [string, Buffer])[] = ["<</Type/Catalog/Pages 2 0 R>>", "", "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"];
    const kids: string[] = [];
    // Pages often paint the same image, which is slow to compress.
    const packed = new Map<string, Buffer>();
    const pack = (bytes: number, shade: number) => {
      const key = `${bytes} ${shade}`;
      if (!packed.has(key)) packed.set(key, deflateSync(Buffer.alloc(bytes, shade)));
      return packed.get(key)!;
    };
    for (const { side = 0, text, copies = side ? 1 : 0, sizes = Array<[number, number]>(copies).fill([side, side]), mask, broken, content: raw = "", colorSpace = "/DeviceGray", softMask, layout, shades, masks, rgb, drawn, referenced } of pages) {
      const id = objects.length + 1;
      kids.push(`${id} 0 R`);
      const names = sizes.map((_, index) => `/Im${index}`);
      const rows = sizes.reduce((sum, [, height]) => sum + height, 0);
      const paint = names
        .map((name, index) => {
          const [above, own] = [sizes.slice(0, index), sizes.slice(index, index + 1)].map((part) => part.reduce((sum, [, height]) => sum + height / rows, 0)) as [number, number];
          if (!layout) return `q 612 0 0 792 0 0 cm ${name} Do Q`;
          if (layout === "sideways") return `q 0 792 ${-612 * own} 0 ${612 * (above + own)} 0 cm ${name} Do Q`;
          // From the last strip up, as some scanners write them.
          return `q 612 0 0 792 0 0 cm 1 0 0 ${own} 0 ${(1 - above - own).toFixed(6)} cm ${name} Do Q`;
        })
        .reverse()
        .join(" ");
      const content = [raw, raw.includes("/Im") ? "" : paint, text ? `BT /F1 10 Tf 20 20 Td (${text}) Tj ET` : ""].join(" ");
      const images = `/XObject<<${names.map((name, index) => `${name} ${id + 2 + (drawn?.[index] ?? index)} 0 R`).join("")}>>`;
      objects.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents ${id + 1} 0 R/Resources<</Font<</F1 3 0 R>>${images}>>>>`);
      objects.push(`<</Length ${content.length}>>stream\n${content}\nendstream`);
      for (const [index, [width, height]] of sizes.entries()) {
        const isMask = masks?.[index] ?? mask;
        const rowBytes = isMask ? Math.ceil(width / 8) : width * (rgb?.[index] ? 3 : 1);
        const pixels = pack(rowBytes * height, shades?.[index] ?? (isMask ? 0 : 0x80));
        const kind = isMask ? "/ImageMask true/BitsPerComponent 1" : `/ColorSpace${rgb?.[index] ? "/DeviceRGB" : colorSpace}${broken ? "" : "/BitsPerComponent 8"}${softMask ? `/SMask ${objects.length + 2} 0 R` : ""}`;
        const size = referenced ? [objects.length + 2, objects.length + 3].map((number) => `${number} 0 R`) : [width, height];
        objects.push([`<</Type/XObject/Subtype/Image/Width ${size[0]}/Height ${size[1]}${kind}/Filter/FlateDecode/Length ${pixels.length}>>stream\n`, pixels]);
        if (referenced) objects.push(String(width), String(height));
        if (softMask) objects.push([`<</Type/XObject/Subtype/Image/Width ${width}/Height ${height}/ColorSpace/DeviceGray/BitsPerComponent 8/Filter/FlateDecode/Length ${pixels.length}>>stream\n`, pixels]);
      }
    }
    objects[1] = `<</Type/Pages/Kids[${kids.join(" ")}]/Count ${pages.length}>>`;
    parts.push(Buffer.from("%PDF-1.4\n", "latin1"));
    objects.forEach((object, index) => {
      const [head, pixels] = typeof object === "string" ? [object, null] : object;
      parts.push(Buffer.from(`${index + 1} 0 obj\n${head}`, "latin1"));
      if (pixels) parts.push(pixels, Buffer.from("\nendstream", "latin1"));
      parts.push(Buffer.from("\nendobj\n", "latin1"));
    });
    parts.push(Buffer.from(`trailer<</Root 1 0 R/Size ${objects.length + 1}>>\n%%EOF`, "latin1"));
    return new Uint8Array(Buffer.concat(parts));
  }
  const PAST_CAP = 4_000;
  const TYPED = "Quarterly report with typed text on this page";

  it.each([
    ["a scanned page", [{ side: PAST_CAP }]],
    ["a scanned page after a blank one", [{}, { side: PAST_CAP }]],
  ])("refuses %s whose image is past the pixel cap when the file has no other text, never decoding it", async (_, pages) => {
    const { ai, calls } = fakeVision();
    const bomb = photoPdf(pages);
    expect(bomb.byteLength).toBeLessThan(100_000);
    expect(await failureOf(() => extractUploadText("bomb.pdf", bomb, ai))).toBe("IMAGE_TOO_LARGE");
    expect(calls).toEqual([]);
  });

  it.each([
    ["an empty page", [{ side: PAST_CAP, text: TYPED }, {}], [TYPED]],
    ["a page with a small logo", [{ side: PAST_CAP, text: TYPED }, { side: 50, text: "Appendix" }], [TYPED, "Appendix"]],
    ["a readable scan", [{ side: PAST_CAP, text: TYPED }, { side: 220 }], [TYPED, "TRANSCRIBED"]],
  ])("keeps a typed page with a photo past the cap when another page is %s", async (_, pages, expected) => {
    const { ai } = fakeVision();
    const { text } = await extractUploadText("report.pdf", photoPdf(pages), ai);
    for (const part of expected) expect(text).toContain(part);
  });

  it.each<[string, string, PhotoPage[]]>([
    ["oversize scan", "IMAGE_TOO_LARGE", [{ side: PAST_CAP }]],
    ["oversize 1-bit scan (600 dpi)", "IMAGE_TOO_LARGE", [{ side: 5_000, mask: true }]],
    ["page whose images add up to more than a page may decode", "PAGE_TOO_HEAVY", [{ side: 3_400, copies: 3 }]],
  ])("says so when a file with typed pages has an unreadable %s, before any model call", async (_, code, pages) => {
    const { ai, calls } = fakeVision();
    const pdf = photoPdf([{ text: TYPED }, { side: 220 }, ...pages]);
    expect(await failureOf(() => extractUploadText("report.pdf", pdf, ai))).toBe(code);
    expect(calls).toEqual([]);
  });

  it("never refuses a file for an oversize photo on another page, a blank page or a captioned slide", async () => {
    const { ai, calls } = fakeVision();
    // The second page is blank the way a print driver writes it: it moves the page and paints nothing.
    const pages = [{ side: PAST_CAP, text: TYPED }, { content: "q 0.1 0 0 0.1 0 0 cm q Q Q" }, { side: PAST_CAP, text: "Team" }, { side: 3_400, copies: 3, text: "Office" }];
    expect((await extractUploadText("report.pdf", photoPdf(pages), ai)).text).toBe(`${TYPED}\n\n\n\nTeam\n\nOffice`);
    expect(calls).toEqual([]);
  });

  it("reads a page that is a standard 12 megapixel phone photo (4032 x 3024) in a typed report", async () => {
    const { ai, calls } = fakeVision();
    const pdf = photoPdf([{ text: TYPED }, { sizes: [[4_032, 3_024]] }]);
    expect((await extractUploadText("report.pdf", pdf, ai)).text).toBe(`${TYPED}\n\nTRANSCRIBED`);
    expect(calls).toHaveLength(1);
  });

  it("leaves a captioned page's images unread when they pass the page budget, even with an oversize one among them", async () => {
    const { ai, calls } = fakeVision();
    const sizes: [number, number][] = [[PAST_CAP, PAST_CAP], [3_400, 3_400], [3_400, 3_400], [3_400, 3_400]];
    expect((await extractUploadText("deck.pdf", photoPdf([{ text: "Office", sizes }]), ai)).text).toBe("Office");
    expect(calls).toEqual([]);
  });

  it("reads a real image that has the size oversize images are marked with", async () => {
    const { ai } = fakeVision();
    const pdf = photoPdf([{ side: PAST_CAP, text: TYPED }, { sizes: [[101, 997]] }]);
    expect((await extractUploadText("report.pdf", pdf, ai)).text).toBe(`${TYPED}\n\nTRANSCRIBED`);
  });

  it("budgets pixels per page, not per file", async () => {
    const { ai, calls } = fakeVision();
    const pages = [...Array.from({ length: 3 }, () => ({ side: 3_400, text: TYPED })), { side: 220 }];
    expect((await extractUploadText("report.pdf", photoPdf(pages), ai)).text).toBe([...Array(3).fill(`${TYPED}\n\nTRANSCRIBED`), "TRANSCRIBED"].join("\n\n"));
    expect(calls).toHaveLength(4);
  });

  /** The grey samples of the PNG a model call was sent, without each row's filter byte. */
  async function greyRow(image: string, row: number): Promise<number[]> {
    const png = Uint8Array.from(atob(image.slice("data:image/png;base64,".length)), (char) => char.charCodeAt(0));
    const view = new DataView(png.buffer);
    expect(png[25]).toBe(0);
    const stride = view.getUint32(16) + 1;
    const idat = png.subarray(41, 41 + view.getUint32(33));
    const raw = new Uint8Array(await new Response(new Blob([idat]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer());
    return [...raw.subarray(row * stride + 1, (row + 1) * stride)];
  }

  /** A page painted by one 224 px 1-bit ImageMask whose left half is ink: an image object, or inline in the page. */
  function maskPdf({ inverted, inline }: { inverted: boolean; inline: boolean }): Uint8Array {
    const row = inverted ? "\xff".repeat(14) + "\x00".repeat(14) : "\x00".repeat(14) + "\xff".repeat(14);
    const bits = row.repeat(224);
    const decode = inverted ? "/Decode[1 0]" : "";
    const paint = inline ? `BI /W 224 /H 224 /IM true /BPC 1 ${decode} ID ${bits} EI` : "/Im0 Do";
    const content = `q 224 0 0 224 0 0 cm ${paint} Q`;
    const objects = [
      "<</Type/Catalog/Pages 2 0 R>>",
      "<</Type/Pages/Kids[3 0 R]/Count 1>>",
      "<</Type/Page/Parent 2 0 R/MediaBox[0 0 224 224]/Contents 4 0 R/Resources<</XObject<</Im0 5 0 R>>>>>>",
      `<</Length ${content.length}>>stream\n${content}\nendstream`,
      `<</Type/XObject/Subtype/Image/Width 224/Height 224/ImageMask true/BitsPerComponent 1${decode}/Length ${bits.length}>>stream\n${bits}\nendstream`,
    ];
    const body = objects.map((object, index) => `${index + 1} 0 obj\n${object}\nendobj\n`).join("");
    return new Uint8Array(Buffer.from(`%PDF-1.4\n${body}trailer<</Root 1 0 R/Size 6>>\n%%EOF`, "latin1"));
  }

  it.each([
    { inverted: false, inline: false },
    { inverted: true, inline: false },
    { inverted: false, inline: true },
  ])("reads a page drawn as an ImageMask as black ink on white paper (%o)", async (shape) => {
    const { ai, calls } = fakeVision();
    expect((await extractUploadText("mask.pdf", maskPdf(shape), ai)).text).toBe("TRANSCRIBED");
    expect(await greyRow(calls[0]!.image, 100)).toEqual([...Array(112).fill(0), ...Array(112).fill(255)]);
  });

  /** An inline image as a content stream draws it, in hex so its bytes can't end it early. */
  const inlineImage = (width: number, height: number, drawn = height) =>
    `q 612 0 0 792 0 0 cm BI /W ${width} /H ${height} /CS /G /BPC 8 /F /AHx ID ${"80".repeat(width * drawn)}> EI Q`;

  /** A compact scan: the text over three colour layers at half its size, each large enough to read alone. */
  const LAYERED: PhotoPage = { sizes: [[510, 660], [510, 660], [510, 660], [1_020, 1_320]], masks: [false, false, false, true] };
  const LAYERED_STRIPS: PhotoPage = {
    sizes: Array(4).fill([1_000, 700]),
    content: [0, 1, 2, 3].map((index) => `q 612 0 0 396 0 ${index % 2 ? 0 : 396} cm /Im${index} Do Q`).join(" "),
  };

  it.each<[string, PhotoPage[], number]>([
    ["cut into two strips", [{ layout: "strips", sizes: [[1_000, 700], [1_000, 700]] }], 1],
    ["cut into two uneven strips, the last too short to be a scan", [{ layout: "strips", sizes: [[1_000, 1_300], [1_000, 30]] }], 1],
    ["cut into strips that are each too short to be one", [{ layout: "strips", sizes: Array(12).fill([600, 60]) }], 1],
    ["on two pages of 26 strips", Array(2).fill({ layout: "strips", sizes: Array(26).fill([1_700, 85]) }), 2],
    ["in two parts of different widths", [{ layout: "strips", sizes: [[1_000, 700], [900, 700]] }], 2],
    ["in layers of the same size", [{ sizes: Array(3).fill([2_550, 3_300]), mask: true }], 1],
    ["on 16 pages, each a text mask over three colour layers", Array(16).fill(LAYERED), 16],
    ["in two layers that are each cut into strips", [LAYERED_STRIPS], 1],
    ["over a smaller background", [{ sizes: [[220, 220], [900, 900], [210, 210]] }], 1],
    ["drawn inline", [{ content: inlineImage(220, 220) }], 1],
  ])("reads a scan %s", async (_, pages, images) => {
    const { ai, calls } = fakeVision();
    const { text } = await extractUploadText("scan.pdf", photoPdf([{ text: TYPED }, ...pages]), ai);
    expect(text).toBe([TYPED, ...Array(images).fill("TRANSCRIBED")].join("\n\n"));
    expect(calls).toHaveLength(images);
  });

  it.each(["strips", "sideways"] as const)("joins the strips of a page in order, top to bottom, whatever order they're painted in (%s)", async (layout) => {
    const { ai, calls } = fakeVision();
    const page: PhotoPage = { layout, mask: true, sizes: [[240, 200], [240, 210], [240, 20]], shades: [0, 0xff, 0] };
    expect((await extractUploadText("scan.pdf", photoPdf([page]), ai)).text).toBe("TRANSCRIBED");
    const shade = async (row: number) => (await greyRow(calls[0]!.image, row))[0];
    expect(await Promise.all([0, 199, 200, 409, 410, 429].map(shade))).toEqual([0, 0, 255, 255, 0, 0]);
  });

  it.each<[string, [number, number][]]>([
    ["two equal strips", [[1_000, 700], [1_000, 700]]],
    ["a short last strip", [[1_000, 1_300], [1_000, 30]]],
    ["26 strips", Array(26).fill([1_000, 50])],
  ])("sends every row of a page in %s to the model", async (_, sizes) => {
    const { ai, calls } = fakeVision();
    await extractUploadText("scan.pdf", photoPdf([{ layout: "strips", sizes }]), ai);
    const png = Buffer.from(calls[0]!.image.slice("data:image/png;base64,".length), "base64");
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1_000, sizes.reduce((rows, [, height]) => rows + height, 0)]);
  });

  const pngSize = (image: string) => {
    const png = Buffer.from(image.slice("data:image/png;base64,".length), "base64");
    return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
  };

  /** A row of the picture a page was read from, each pixel by its first sample. */
  const samplesSent = (image: string) => {
    const png = Buffer.from(image.slice("data:image/png;base64,".length), "base64");
    const channels = png[25] === 2 ? 3 : 1;
    const stride = png.readUInt32BE(16) * channels + 1;
    const raw = inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)));
    return (row: number) => [...raw.subarray(row * stride + 1, (row + 1) * stride)].filter((_, at) => at % channels === 0);
  };

  /** The rows of the picture a page was read from, each by its first sample. */
  const rowsSent = (image: string) => {
    const png = Buffer.from(image.slice("data:image/png;base64,".length), "base64");
    const stride = png.readUInt32BE(16) * (png[25] === 2 ? 3 : 1) + 1;
    const raw = inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)));
    return Array.from({ length: png.readUInt32BE(20) }, (_, row) => [...raw.subarray(row * stride + 1, row * stride + (png[25] === 2 ? 4 : 2))]);
  };

  it("reads a strip in both places when a page draws it twice", async () => {
    const { ai, calls } = fakeVision();
    const page: PhotoPage = { layout: "strips", sizes: Array(7).fill([1_000, 100]), shades: [1, 2, 3, 4, 5, 6, 7], drawn: [0, 1, 2, 3, 4, 1, 6] };
    await extractUploadText("scan.pdf", photoPdf([page]), ai);
    expect(calls).toHaveLength(1);
    const rows = rowsSent(calls[0]!.image);
    expect(rows).toHaveLength(700);
    expect([50, 150, 250, 350, 450, 550, 650].map((row) => rows[row]![0])).toEqual([1, 2, 3, 4, 5, 2, 7]);
  });

  it.each([
    ["in one piece", [[1_000, 1_400]], "q 612 0 0 792 0 0 cm /Im0 Do /Im1 Do Q"],
    ["in strips", [[1_000, 700], [1_000, 700]], "q 612 0 0 396 0 396 cm /Im0 Do Q q 612 0 0 396 0 0 cm /Im1 Do Q q 612 0 0 792 0 0 cm /Im2 Do Q"],
  ] as [string, [number, number][], string][])("reads the text mask of a compact scan whose background, %s, is just as sharp", async (_, background, content) => {
    const { ai, calls } = fakeVision();
    const sizes: [number, number][] = [...background, [1_000, 1_400]];
    await extractUploadText("scan.pdf", photoPdf([{ sizes, content, masks: sizes.map((_, index) => index === background.length) }]), ai);
    expect(calls).toHaveLength(1);
    const rows = rowsSent(calls[0]!.image);
    expect([rows.length, rows[0], rows[1_399]]).toEqual([1_400, [0], [0]]);
  });

  /** Paints image `index` over this part of the page, in points. */
  const paintAt = (index: number, left: number, bottom: number, width: number, height: number) => `q ${width} 0 0 ${height} ${left} ${bottom} cm /Im${index} Do Q`;

  it.each<[string, PhotoPage, number[][]]>([
    [
      "thin vertical slices",
      { sizes: Array(60).fill([10, 1_400]), shades: Array.from({ length: 60 }, (_, index) => index + 1), content: Array.from({ length: 60 }, (_, index) => paintAt(index, index * 10.2, 0, 10.2, 792)).reverse().join(" ") },
      [Array.from({ length: 600 }, (_, x) => Math.floor(x / 10) + 1)],
    ],
    [
      "small tiles a point apart, the last column narrower",
      {
        sizes: Array.from({ length: 48 }, (_, index) => [index % 6 === 5 ? 60 : 100, 150]),
        shades: Array.from({ length: 48 }, (_, index) => index + 1),
        content: Array.from({ length: 48 }, (_, index) => paintAt(index, (index % 6) * 101, 693 - Math.floor(index / 6) * 99, index % 6 === 5 ? 60 : 100, 98)).reverse().join(" "),
      },
      Array.from({ length: 8 }, (_, row) => Array.from({ length: 560 }, (_, x) => row * 6 + Math.floor(x / 100) + 1)),
    ],
    [
      "vertical slices of a page scanned sideways",
      { sizes: [[180, 500], [120, 500]], shades: [1, 2], content: "q 0 475.2 -612 0 612 0 cm /Im0 Do Q q 0 316.8 -612 0 612 475.2 cm /Im1 Do Q" },
      [[...Array<number>(180).fill(1), ...Array<number>(120).fill(2)]],
    ],
  ])("reads a page drawn as %s as one picture, every piece in its place", async (_, page, bands) => {
    const { ai, calls } = fakeVision();
    expect((await extractUploadText("scan.pdf", photoPdf([{ text: TYPED }, page]), ai)).text).toBe(`${TYPED}\n\nTRANSCRIBED`);
    expect(calls).toHaveLength(1);
    const rowHeight = page.sizes![0]![1];
    expect(pngSize(calls[0]!.image)).toEqual({ width: bands[0]!.length, height: bands.length * rowHeight });
    const samples = samplesSent(calls[0]!.image);
    expect(bands.map((_, index) => samples((index + 0.5) * rowHeight))).toEqual(bands);
  });

  it.each<[string, PhotoPage]>([
    ["a screenshot drawn over a larger background", { sizes: [[1_000, 1_400], [700, 600]], content: [paintAt(0, 0, 0, 612, 792), paintAt(1, 60, 60, 300, 250)].join(" ") }],
    ["each of three pages side by side", { sizes: Array(3).fill([1_240, 1_754]), content: [0, 1, 2].map((index) => paintAt(index, index * 200, 0, 200, 283)).join(" ") }],
    ["each of two small pages side by side", { sizes: Array(2).fill([1_000, 1_400]), content: [0, 1].map((index) => paintAt(index, index * 300, 0, 300, 420)).join(" ") }],
  ])("reads %s as its own picture", async (_, page) => {
    const { ai, calls } = fakeVision();
    await extractUploadText("scan.pdf", photoPdf([page]), ai);
    expect(calls.map(({ image }) => pngSize(image))).toEqual(page.sizes!.map(([width, height]) => ({ width, height })));
  });

  /** Tiles of `width` by `height` pixels in columns of so many rows, 10 pixels to a point, from the page's top left. */
  const columnsOf = (width: number, height: number, rows: number[]): PhotoPage => {
    const cells = rows.flatMap((count, column) => Array.from({ length: count }, (_, row) => [column, row] as const));
    return {
      sizes: cells.map(() => [width, height]),
      content: cells.map(([column, row], index) => paintAt(index, (column * width) / 10, 792 - ((row + 1) * height) / 10, width / 10, height / 10)).join(" "),
    };
  };
  /** A page of layers drawn over each other, each as so many slices of `width` by `height` pixels. */
  const slicedLayers = (...layers: [number, number, number][]): PhotoPage => {
    const slices = layers.flatMap(([count, width, height]) => Array.from({ length: count }, (_, slice) => ({ count, width, height, slice })));
    return {
      sizes: slices.map(({ width, height }) => [width, height]),
      content: slices.map(({ count, slice }, index) => paintAt(index, (slice * 612) / count, 0, 612 / count, 792)).join(" "),
    };
  };
  it.each<[string, PhotoPage, [number, number][]]>([
    ["tiles whose last one is left out", columnsOf(1_275, 412, [8, 7]), [[637, 1_648], [637, 1_442]]],
    ["two pictures in strips, one longer", columnsOf(1_000, 100, [13, 15]), [[1_000, 1_300], [1_000, 1_500]]],
    [
      "strips with a small picture beside the first",
      { sizes: [...Array<[number, number]>(10).fill([1_000, 100]), [300, 100]], content: [...Array.from({ length: 10 }, (_, row) => paintAt(row, 0, 700 - row * 40, 400, 40)), paintAt(10, 400, 700, 120, 40)].join(" ") },
      [[1_000, 1_000]],
    ],
    [
      "slices under a picture that covers most of them",
      { sizes: [[500, 1_400], [500, 1_400], [500, 1_400], [1_200, 1_200]], content: [0, 1, 2].map((index) => paintAt(index, index * 200, 0, 200, 560)).concat(paintAt(3, 40, 30, 520, 500)).join(" ") },
      [[1_500, 1_400], [1_200, 1_200]],
    ],
    [
      "small slices that don't fit beside two large scans",
      { mask: true, sizes: [[3_000, 4_000], [3_000, 4_000], ...Array<[number, number]>(3).fill([600, 2_400])], content: [paintAt(0, 0, 392, 300, 400), paintAt(1, 306, 392, 300, 400), ...[2, 3, 4].map((index) => paintAt(index, (index - 2) * 60, 0, 60, 240))].join(" ") },
      [[1_500, 2_000], [1_500, 2_000]],
    ],
    [
      "a slice whose neighbour doesn't fit beside two large scans",
      { mask: true, sizes: [[3_000, 4_000], [2_800, 3_000], [1_100, 2_800], [800, 2_800]], content: [paintAt(0, 0, 392, 300, 400), paintAt(1, 306, 392, 280, 300), paintAt(2, 0, 0, 110, 280), paintAt(3, 110, 0, 80, 280)].join(" ") },
      [[1_500, 2_000], [1_400, 1_500], [550, 1_400]],
    ],
    ["two layers in slices, cut in different places", slicedLayers([4, 600, 3_300], [6, 200, 1_650]), [[1_200, 1_650]]],
    ["two layers in slices, the coarser one's slices each large enough to read", slicedLayers([3, 400, 1_650], [4, 600, 3_300]), [[1_200, 1_650]]],
    [
      "two layers in slices, the coarser one sticking out on the right",
      {
        sizes: [...Array<[number, number]>(4).fill([500, 2_600]), ...Array<[number, number]>(4).fill([450, 1_300])],
        content: [150, 180].flatMap((width, layer) => [0, 1, 2, 3].map((slice) => paintAt(layer * 4 + slice, slice * width, 0, width, 792))).join(" "),
      },
      [[1_000, 1_300], [1_800, 1_300]],
    ],
    [
      "two layers in tiles that share a blank one",
      {
        sizes: [...Array<[number, number]>(16).fill([300, 400]), ...Array<[number, number]>(24).fill([300, 400])],
        content: [4, 5]
          .flatMap((side) => Array.from({ length: side * side }, (_, tile) => paintAt(tile === 0 ? 0 : side === 4 ? tile : tile + 15, (tile % side) * (612 / side), 792 - (Math.floor(tile / side) + 1) * (792 / side), 612 / side, 792 / side)))
          .join(" "),
      },
      [[1_500, 2_000]],
    ],
    [
      "a picture in slices drawn twice, once under a sharper one",
      {
        sizes: [...Array<[number, number]>(6).fill([200, 1_000]), ...Array<[number, number]>(4).fill([400, 1_650])],
        content: [396, 0].flatMap((bottom) => Array.from({ length: 6 }, (_, slice) => paintAt(slice, slice * 102, bottom, 102, bottom || 380))).concat([0, 1, 2, 3].map((slice) => paintAt(slice + 6, slice * 153, 396, 153, 396))).join(" "),
      },
      [[1_200, 1_000], [1_600, 1_650]],
    ],
    ["one label over and over", { sizes: [[1_240, 700]], content: Array.from({ length: 32 }, (_, index) => paintAt(0, (index % 4) * 124, 700 - Math.floor(index / 4) * 70, 124, 70)).join(" ") }, [[413, 1_866]]],
  ])("loses nothing of a page of %s", async (_, page, sent) => {
    const { ai, calls } = fakeVision();
    await extractUploadText("scan.pdf", photoPdf([page]), ai);
    expect(calls.map(({ image }) => pngSize(image))).toEqual(sent.map(([width, height]) => ({ width, height })));
  });

  it("reads a page in two columns of tiles as one picture when that loses no detail", async () => {
    const { ai, calls } = fakeVision();
    const tiles = Array.from({ length: 8 }, (_, index) => paintAt(index, (index % 2) * 306, 594 - Math.floor(index / 2) * 198, 306, 198));
    await extractUploadText("scan.pdf", photoPdf([{ sizes: Array(8).fill([1_275, 825]), content: tiles.join(" ") }]), ai);
    expect(calls.map(({ image }) => pngSize(image))).toEqual([{ width: 1_275, height: 1_650 }]);
  });

  /** A page of `across` by `down` pictures of `side` pixels, 2 pixels to a point, `gap` points apart. */
  const spacedPage = (across: number, down: number, side: number, gap: number): PhotoPage => ({
    sizes: Array.from({ length: across * down }, () => [side, side]),
    shades: Array.from({ length: across * down }, (_, index) => index + 1),
    content: Array.from({ length: across * down }, (_, index) => paintAt(index, (index % across) * (side / 2 + gap), 700 - Math.floor(index / across) * (side / 2 + gap), side / 2, side / 2)).join(" "),
  });
  it("reads a page of small tiles drawn apart as one picture, its gaps white, beside a typed page", async () => {
    const { ai, calls } = fakeVision();
    const { text } = await extractUploadText("scan.pdf", photoPdf([{ text: TYPED }, spacedPage(6, 8, 120, 5)]), ai);
    expect(text).toBe(`${TYPED}\n\nTRANSCRIBED`);
    expect(calls.map(({ image }) => pngSize(image))).toEqual([{ width: 770, height: 1_030 }]);
    const samples = samplesSent(calls[0]!.image);
    const row = (first: number) => [0, 1, 2, 3, 4, 5].flatMap((column) => [...(column ? Array(10).fill(255) : []), ...Array(120).fill(first + column)]);
    expect([samples(119), samples(120), samples(129), samples(130)]).toEqual([row(1), Array(770).fill(255), Array(770).fill(255), row(7)]);
  });

  it.each<[string, PhotoPage[], [number, number][] | "PAGE_UNREADABLE"]>([
    ["joins tiles that are too many for a file one by one", Array(2).fill(spacedPage(5, 7, 256, 5)), [[1_320, 1_852], [1_320, 1_852]]],
    ["reads a grid of photos one by one in a file that may hold them", [spacedPage(3, 3, 256, 5)], Array(9).fill([256, 256])],
    ["refuses pages of a few photos each when they're too many", Array(16).fill(spacedPage(2, 2, 256, 5)), "PAGE_UNREADABLE"],
    ["refuses pages of large photos when they're too many", Array(7).fill(spacedPage(3, 3, 520, 5)), "PAGE_UNREADABLE"],
  ])("%s", async (_, pages, sent) => {
    const { ai, calls } = fakeVision();
    const reading = extractUploadText("scan.pdf", photoPdf(pages), ai);
    if (sent === "PAGE_UNREADABLE") {
      expect(await failureOf(() => reading)).toBe(sent);
      expect(calls).toEqual([]);
    } else {
      await reading;
      expect(calls.map(({ image }) => pngSize(image))).toEqual(sent.map(([width, height]) => ({ width, height })));
    }
  });

  /** 35 tiles, the last column too narrow to be read alone: 28 pictures one by one, or 1 joined. */
  const NARROW_LAST: PhotoPage = {
    sizes: Array.from({ length: 35 }, (_, index) => [index % 5 === 4 ? 100 : 256, 256]),
    content: Array.from({ length: 35 }, (_, index) => paintAt(index, (index % 5) * 133, 650 - Math.floor(index / 5) * 133, index % 5 === 4 ? 50 : 128, 128)).join(" "),
  };
  it.each<[string, PhotoPage[], number, string[]]>([
    ["a page without text", [NARROW_LAST, { ...spacedPage(5, 8, 220, 5), text: "Team" }, spacedPage(5, 5, 220, 5)], 26, ["TRANSCRIBED", "Team", Array(25).fill("TRANSCRIBED").join("\n\n")]],
    ["another captioned page", [NARROW_LAST, { ...spacedPage(5, 8, 220, 5), text: "Team" }, { ...spacedPage(5, 5, 220, 5), text: "Office" }], 26, ["TRANSCRIBED", "Team", "Office", Array(25).fill("TRANSCRIBED").join("\n\n")]],
  ])("never gives the room that joining saves to a captioned page when %s needs it", async (_, pages, pictures, expected) => {
    const { ai, calls } = fakeVision();
    expect((await extractUploadText("scan.pdf", photoPdf(pages), ai)).text).toBe(expected.join("\n\n"));
    expect(calls).toHaveLength(pictures);
  });

  it("reads a page of small tiles that carries a stamp, and keeps the stamp", async () => {
    const { ai, calls } = fakeVision();
    const { text } = await extractUploadText("scan.pdf", photoPdf([{ text: TYPED }, { ...spacedPage(6, 8, 120, 5), text: "ACME000123" }]), ai);
    expect(text).toBe(`${TYPED}\n\nACME000123\n\nTRANSCRIBED`);
    expect(calls).toHaveLength(1);
  });

  it("joins nothing where a picture may have been lost", async () => {
    const { ai } = fakeVision();
    const pages = [spacedPage(6, 8, 120, 5), { text: TYPED, content: "BI /W 5000 /H 5000 /CS /G /BPC 8 ID x EI" }];
    expect(await failureOf(() => extractUploadText("scan.pdf", photoPdf(pages), ai))).toBe("PAGE_UNREADABLE");
  });

  /** A scanned page with `photos` photos on it, each picture in its own shade from `shade` on. */
  const pageWithPhotos = (photos: number, shade = 1): PhotoPage => ({
    sizes: [[500, 700], ...Array<[number, number]>(photos).fill([350, 300])],
    shades: Array.from({ length: photos + 1 }, (_, index) => shade + index),
    content: [paintAt(0, 0, 0, 612, 792), ...Array.from({ length: photos }, (_, index) => paintAt(index + 1, 60, 560 - index * 180, 200, 170))].join(" "),
  });
  /** A stand-in vision model that answers with the picture's shade, once the test says so for the calls in `held`. */
  function heldVision(held: number[]) {
    const calls: number[] = [];
    const answer = new Map<number, (error?: Error) => void>();
    let [active, most] = [0, 0];
    const ai: WorkersAiRunner = {
      async run(_, input) {
        const [{ content }] = input.messages as [{ content: Array<{ image_url?: { url: string } }> }];
        const [shade] = samplesSent(content[1]!.image_url!.url)(0);
        const call = calls.push(shade!) - 1;
        most = Math.max(most, (active += 1));
        try {
          if (held.includes(call)) await new Promise<void>((resolve, reject) => answer.set(call, (error) => (error ? reject(error) : resolve())));
        } finally {
          active -= 1;
        }
        return { response: `shade ${shade}`, usage: { completion_tokens: 3 } };
      },
    };
    return { ai, calls, answer, most: () => most };
  }
  /** A busy machine takes longer than the default second. */
  const PATIENT = { timeout: 4_000 };
  /** Reads a whole file of its own: far more than a call that shouldn't start would need to. */
  const readAnother = () => extractUploadText("other.pdf", photoPdf([pageWithPhotos(2), pageWithPhotos(2)]), fakeVision().ai);

  it("reads 20 scanned pages with two photos each, never more than two pictures at once, in the pages' order", async () => {
    const pages = Array.from({ length: MAX_SCANNED_PAGES }, (_, index) => pageWithPhotos(2, index * 3 + 1));
    const vision = heldVision([0, 1]);
    const reading = extractUploadText("scan.pdf", photoPdf(pages), vision.ai);
    await vi.waitFor(() => expect([...vision.answer.keys()]).toEqual([0, 1]), PATIENT);
    await readAnother();
    expect(vision.calls).toHaveLength(2);
    // The first picture's answer comes last.
    vision.answer.get(1)!();
    await vi.waitFor(() => expect(vision.calls).toHaveLength(3 * MAX_SCANNED_PAGES), PATIENT);
    vision.answer.get(0)!();
    const shades = Array.from({ length: 3 * MAX_SCANNED_PAGES }, (_, index) => `shade ${index + 1}`);
    expect((await reading).text.split("\n\n")).toEqual(shades);
    expect(vision.most()).toBe(2);
  });

  it("starts no call after one failed, and ends only once the call beside it did", async () => {
    const vision = heldVision([0, 1]);
    const ended = vi.fn();
    const reading = extractUploadText("scan.pdf", photoPdf([pageWithPhotos(2), pageWithPhotos(2, 4)]), vision.ai).finally(ended);
    const failure = expect(reading).rejects.toThrow("model down");
    await vi.waitFor(() => expect([...vision.answer.keys()]).toEqual([0, 1]), PATIENT);
    vision.answer.get(1)!(new Error("model down"));
    await readAnother();
    expect([vision.calls.length, ended.mock.calls.length]).toEqual([2, 0]);
    vision.answer.get(0)!();
    await failure;
    expect(vision.calls).toHaveLength(2);
  });

  it("refuses a scan with one picture more than a file may have before any model call", async () => {
    const { ai, calls } = fakeVision();
    const pages = [...Array<PhotoPage>(MAX_SCANNED_PAGES - 1).fill(pageWithPhotos(2)), pageWithPhotos(3)];
    expect(await failureOf(() => extractUploadText("scan.pdf", photoPdf(pages), ai))).toBe("PAGE_UNREADABLE");
    expect(calls).toEqual([]);
  });

  it("joins colour, grey and 1-bit strips into one picture in colour", async () => {
    const { ai, calls } = fakeVision();
    const page: PhotoPage = { layout: "strips", sizes: [[1_000, 400], [1_000, 30], [1_000, 30]], rgb: [true], masks: [false, true, false], shades: [0x40, 0xff, 0x80] };
    await extractUploadText("scan.pdf", photoPdf([page]), ai);
    expect(calls).toHaveLength(1);
    const rows = rowsSent(calls[0]!.image);
    expect([rows.length, rows[399], rows[400], rows[430]]).toEqual([460, [0x40, 0x40, 0x40], [255, 255, 255], [0x80, 0x80, 0x80]]);
  });

  it("reads a picture that a page repeats once", async () => {
    const { ai, calls } = fakeVision();
    const paints = Array.from({ length: 60 }, (_, index) => `q 50 0 0 50 ${(index % 6) * 90} ${Math.floor(index / 6) * 75} cm /Im0 Do Q`).join(" ");
    expect((await extractUploadText("wall.pdf", photoPdf([{ side: 220, content: paints }]), ai)).text).toBe("TRANSCRIBED");
    expect(calls).toHaveLength(1);
  });

  it("finds an image's size when the file gives it by reference", async () => {
    const { ai } = fakeVision();
    const read = async (pages: PhotoPage[]) => (await extractUploadText("report.pdf", photoPdf(pages), ai)).text.trim();
    // A page with this little text that is all picture is read too.
    expect(await read([{ side: 220, text: TYPED, referenced: true }, {}])).toBe(`${TYPED}\n\nTRANSCRIBED`);
    expect(await read([{ side: PAST_CAP, text: TYPED, referenced: true }, {}])).toBe(TYPED);
    expect(await failureOf(() => read([{ text: TYPED }, { side: PAST_CAP, referenced: true }]))).toBe("IMAGE_TOO_LARGE");
  });

  it("fails a long stamped scan whose pictures are over the pixel cap with its reason", async () => {
    const { ai, calls } = fakeVision();
    const pages = Array.from({ length: MAX_SCANNED_PAGES + 1 }, () => ({ side: PAST_CAP, text: "Page 1" }));
    expect(await failureOf(() => extractUploadText("scan.pdf", photoPdf(pages), ai))).toBe("IMAGE_TOO_LARGE");
    expect(calls).toEqual([]);
  });

  const many = (count: number, page: (at: number) => PhotoPage) => Array.from({ length: count }, (_, at) => page(at));
  const scanned = (text?: (at: number) => string) => (at: number): PhotoPage => ({ side: 220, text: text?.(at) });
  const titled = (at: number): PhotoPage => ({ side: 220, text: slideTitle(at) });
  /** A caption of 20 characters or more, which main never reads the photo of. */
  const captioned = (at: number): PhotoPage => ({ side: 220, text: `${slideTitle(at)} and its plan` });

  it("reads 12 numbered annex scans among 12 captioned photo pages", async () => {
    const { ai, calls } = fakeVision();
    const pdf = photoPdf([...many(12, scanned((at) => `Annex page ${at + 1}`)), ...many(12, captioned)]);
    const { text } = await extractUploadText("annex.pdf", pdf, ai);
    expect(text.match(/TRANSCRIBED/g)).toHaveLength(12);
    expect(calls).toHaveLength(12);
  });

  it.each<[string, PhotoPage[]]>([
    ["a 40-page scan with two footers in turn", many(40, scanned((at) => `${at % 2 ? "Brightwell Legal" : "Strictly private"}, page ${at}`))],
    ["a 41-page scan with a cover and two footers", [{ side: 220, text: "Supply agreement" }, ...many(40, scanned((at) => `${at % 2 ? "Brightwell Legal" : "Strictly private"}, page ${at}`))]],
    ["30 stamped scans among 31 titled slides", [...many(30, scanned((at) => `Confidential, page ${at}`)), ...many(31, titled)]],
    ["a 30-page scan with its section's name on each page", many(30, scanned((at) => `Section ${"ABCDEF"[Math.floor(at / 5)]}`))],
  ])("refuses %s", async (_, pages) => {
    const { ai, calls } = fakeVision();
    expect(await failureOf(() => extractUploadText("scan.pdf", photoPdf(pages), ai))).toBe("TOO_MANY_PAGES");
    expect(calls).toEqual([]);
  });

  it("never publishes a short stamped scan whose pictures are over the pixel cap as its stamps", async () => {
    const { ai, calls } = fakeVision();
    const pdf = photoPdf(many(10, (at) => ({ side: PAST_CAP, text: `Confidential, page ${at + 1}` })));
    expect(await failureOf(() => extractUploadText("scan.pdf", pdf, ai))).toBe("IMAGE_TOO_LARGE");
    expect(calls).toEqual([]);
  });

  it("keeps a captioned deck when the model's reply for a slide is cut off", async () => {
    const { ai } = fakeVision({ response: "Half a", usage: { completion_tokens: 4096 } });
    const { text } = await extractUploadText("deck.pdf", photoPdf(many(3, captioned)), ai);
    expect(text).toBe([0, 1, 2].map((at) => captioned(at).text).join("\n\n"));
  });

  it("reads 25 identical notes pages that paint nothing, though one image's size can't be found", async () => {
    const { ai, calls } = fakeVision();
    const notes = "This page is for your own notes";
    const pdf = photoPdf([...many(25, () => ({ text: notes })), { side: 220, text: TYPED.repeat(5), referenced: true }]);
    const unsized = Uint8Array.from(Buffer.from(Buffer.from(pdf).toString("latin1").replace(/\/Width \d+ 0 R/, (found) => found.replace(/\d+/, "999")), "latin1"));
    expect((await extractUploadText("notes.pdf", unsized, ai)).text).toContain(notes);
    expect(calls).toEqual([]);
  });

  it("refuses a page whose strips add up to more than a page may decode, before any model call", async () => {
    const { ai, calls } = fakeVision();
    const pdf = photoPdf([{ text: TYPED }, { layout: "strips", mask: true, sizes: Array(3).fill([5_000, 2_000]) }]);
    expect(await failureOf(() => extractUploadText("scan.pdf", pdf, ai))).toBe("PAGE_TOO_HEAVY");
    expect(calls).toEqual([]);
  });

  it.each<[string, string, PhotoPage]>([
    ["is a mosaic of small inline images", "PAGE_UNREADABLE", { content: Array(60).fill(inlineImage(95, 95)).join(" ") }],
    ["has a scan that can't be decoded", "PAGE_UNREADABLE", { sizes: [[600, 700]], broken: true }],
    ["lost an inline image past the pixel cap", "IMAGE_TOO_LARGE", { content: inlineImage(4_000, 4_000, 1) }],
    ["draws more inline than a page may decode", "PAGE_TOO_HEAVY", { content: Array(3).fill(inlineImage(3_400, 3_400, 1)).join(" ") }],
  ])("never indexes the typed pages alone when another page %s", async (_, code, page) => {
    const { ai, calls } = fakeVision();
    expect(await failureOf(() => extractUploadText("report.pdf", photoPdf([{ text: TYPED }, page]), ai))).toBe(code);
    expect(calls).toEqual([]);
  });

  /** A page that paints an image with this dictionary and data. */
  const imageFile = (dictionary: string, data: Buffer, more: [string, Buffer][] = []) => {
    const objects: [string, Buffer | null][] = [
      ["<</Type/Catalog/Pages 2 0 R>>", null],
      ["<</Type/Pages/Kids[3 0 R]/Count 1>>", null],
      ["<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</XObject<</Im0 5 0 R>>>>>>", null],
      ["<<", Buffer.from("q 612 0 0 792 0 0 cm /Im0 Do Q")],
      [`<</Subtype/Image${dictionary}`, data],
      ...more,
    ];
    const parts = objects.flatMap(([head, body], index) => [
      Buffer.from(`${index + 1} 0 obj\n${head}${body ? `/Length ${body.length}>>stream\n` : ""}`),
      ...(body ? [body, Buffer.from("\nendstream")] : []),
      Buffer.from("\nendobj\n"),
    ]);
    return new Uint8Array(Buffer.concat([Buffer.from("%PDF-1.4\n"), ...parts, Buffer.from("trailer<</Root 1 0 R/Size 9>>\n%%EOF")]));
  };
  const GREY = "/ColorSpace/DeviceGray/BitsPerComponent 8";
  const jpegHead = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0xea, 0x60, 0xea, 0x60, 1, 1, 0x11, 0]);

  it.each<[string, string, () => Uint8Array]>([
    ["a drawing that unpacks past the limit", "ARCHIVE_TOO_LARGE", () => imageFile(`/Width 220/Height 220${GREY}`, Buffer.alloc(48_400), [["<</Filter/FlateDecode", deflateSync(Buffer.alloc(33 * 1024 * 1024, 32))]])],
    ["image data larger than its stated size", "ARCHIVE_TOO_LARGE", () => imageFile(`/Width 220/Height 220${GREY}/Filter/FlateDecode`, deflateSync(Buffer.alloc(4_000_000)))],
    ["a JPEG larger than its stated size", "IMAGE_TOO_LARGE", () => imageFile("/Width 220/Height 220/ColorSpace/DeviceGray/BitsPerComponent 8/Filter/DCTDecode", jpegHead)],
    ["a JPEG larger than its stated size, wrapped in text", "IMAGE_TOO_LARGE", () => imageFile(`/Width 220/Height 220${GREY}/Filter[/ASCII85Decode/DCTDecode]`, ascii85(jpegHead))],
  ])("refuses a PDF with %s before reading it", async (_, code, build) => {
    const { ai, calls } = fakeVision();
    expect(await failureOf(() => extractUploadText("report.pdf", build(), ai))).toBe(code);
    expect(calls).toEqual([]);
  });

  function ascii85(data: Buffer): Buffer {
    let text = "";
    for (let at = 0; at < data.length; at += 4) {
      const part = data.subarray(at, at + 4);
      let value = Buffer.concat([part, Buffer.alloc(4 - part.length)]).readUInt32BE();
      const digits = Array.from({ length: 5 }, () => {
        const digit = value % 85;
        value = Math.floor(value / 85);
        return String.fromCharCode(33 + digit);
      }).reverse();
      text += digits.slice(0, part.length + 1).join("");
    }
    return Buffer.from(`${text}~>`);
  }
  const hex = (data: Buffer) => Buffer.from(`${data.toString("hex")}>`);
  const textPdf = (entries: string, packed: Buffer) =>
    new Uint8Array(
      Buffer.concat([
        Buffer.from(
          `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n6 0 obj/FlateDecode endobj\n4 0 obj % a comment\n<<${entries}/Length ${packed.length}>>stream\n`,
        ),
        packed,
        Buffer.from("\nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R/Size 6>>\n%%EOF"),
      ]),
    );
  const DRAWING = Buffer.from(`BT /F1 10 Tf 20 20 Td (${TYPED}) Tj ET`);
  const SPACES = Buffer.alloc(33 * 1024 * 1024, 32);

  it.each<[string, string, (data: Buffer) => Buffer]>([
    ["deflate", "/FlateDecode", deflateSync],
    ["deflate under its short names", "", deflateSync],
    ["ASCII85 over deflate", "[/ASCII85Decode/FlateDecode]", (data) => ascii85(deflateSync(data))],
    ["hex over deflate", "[/ASCIIHexDecode /FlateDecode]", (data) => hex(deflateSync(data))],
  ])("reads a page packed with %s, and refuses one that unpacks past the limit", async (_, filter, pack) => {
    const build = (data: Buffer) => (filter ? textPdf(`/Filter${filter}`, pack(data)) : textPdf("/F/Fl", pack(data)));
    expect((await extractUploadText("page.pdf", build(DRAWING), null)).text).toBe(TYPED);
    expect(await failureOf(() => extractUploadText("page.pdf", build(SPACES), null))).toBe("ARCHIVE_TOO_LARGE");
  });

  it("keeps a page's words when they spell out a picture's object", async () => {
    const words = "Write 9 0 obj <</Type /XObject /Subtype /Image /Mask 5 0 R /SMask 6 0 R>> stream and the data after it.";
    const page = Buffer.from(`BT /F1 10 Tf 20 20 Td (${words}) Tj ET`);
    expect((await extractUploadText("page.pdf", textPdf("", page), fakeVision().ai)).text).toBe(words);
  });

  it.each<[string, string, Buffer]>([
    ["packed twice", "/Filter[/FlateDecode/FlateDecode]", deflateSync(deflateSync(DRAWING))],
    ["whose filter is named elsewhere", "/Filter 6 0 R", deflateSync(DRAWING)],
    ["packed as run lengths", "/Filter/RunLengthDecode", Buffer.concat([Buffer.from([DRAWING.length - 1]), DRAWING, Buffer.from([128])])],
    ["with a wide row in its filter's settings", "/Filter/FlateDecode/DecodeParms<</Predictor 1/Columns 200000>>", deflateSync(DRAWING)],
  ])("reads a page %s", async (_, entries, packed) => {
    expect((await extractUploadText("page.pdf", textPdf(entries, packed), null)).text).toBe(TYPED);
  });

  it("reads each byte of a file of very many small streams only a few times", async () => {
    // None ends, so a search for each one's end would read the rest of the file every time.
    const file = Buffer.from("1 0 obj<</Filter/ASCII85Decode>>stream\n123456789 ".repeat(2_000));
    const find = vi.spyOn(Buffer.prototype, "indexOf");
    const read = vi.spyOn(Buffer.prototype, "toString");
    try {
      await checkDecodedSize(file);
      await checkImageSizes(file);
      expect(find.mock.calls.filter(([text]) => text === "endstream").length).toBeLessThan(10);
      const bytes = (read.mock.calls as [string?, number?, number?][])
        .reduce((sum, [, start = 0, end], call) => sum + (end ?? (read.mock.contexts[call] as Buffer).length) - start, 0);
      expect(bytes).toBeLessThan(5 * file.length);
    } finally {
      find.mockRestore();
      read.mockRestore();
    }
  });

  it.each([["7 %a\n0 %b\nobj%c\n"], ["ab%endstream endobj 7 %b\n0 obj\n"], ["007 00000 obj "], ["7.0 0 obj "], ["-5 7 0 obj "]])("finds the number of an object that starts with %j", (head) => {
    const file = Buffer.from(`${"1%".repeat(30_000)}\n${head}<</Subtype/Image/Width 3/Height 4>>stream\n\nendstream`);
    expect([...pdfImages(file)].map(({ dictionary, width, height }) => [dictionary?.id, width, height])).toEqual([[7, 3, 4]]);
  });

  /** How many characters patterns are given to search, for a file and for one twice as long. */
  const searched = async (file: (count: number) => Buffer, search: (file: Buffer) => unknown) => {
    const read = vi.spyOn(Buffer.prototype, "toString");
    try {
      const counts: number[] = [];
      for (const count of [2_000, 4_000]) {
        read.mockClear();
        await search(file(count));
        counts.push((read.mock.calls as [string?, number?, number?][]).reduce((sum, [, start = 0, end], call) => sum + (end ?? (read.mock.contexts[call] as Buffer).length) - start, 0));
      }
      return counts as [number, number];
    } finally {
      read.mockRestore();
    }
  };
  it.each([
    ["lines that look like a stream after a comment", (count: number) => Buffer.from("%a\nstream\n".repeat(count))],
    ["pictures that share a mask", (count: number) => Buffer.from("1 0 obj<</Subtype/Image/Width 3/Height 4/SMask 1 0 R>>stream\n\nendstream\n".repeat(count / 4))],
  ])("reads twice as much of a file with twice as many %s", async (_, file) => {
    const [once, twice] = await searched(file, (bytes) => [...pdfImages(bytes)]);
    expect(twice).toBeLessThan(2.5 * once);
  });

  it("unpacks a mask once, however many pictures it's blended with", async () => {
    const mask = "9 0 obj<</Subtype/Image/Width 9/Height 9/ColorSpace/DeviceGray/BitsPerComponent 8/Matte[0]/Filter/ASCIIHexDecode>>stream\n";
    const file = (count: number) => Buffer.from(`${mask}${"00".repeat(81)}${" ".repeat(20 * count)}>\nendstream\n${"1 0 obj<</Subtype/Image/Width 9/Height 9/SMask 9 0 R>>stream\n\nendstream\n".repeat(count / 100)}`);
    const [once, twice] = await searched(file, checkImageSizes);
    expect(twice).toBeLessThan(2.5 * once);
  });

  it("doesn't find an object's number where a minus is part of it", () => {
    const file = Buffer.from("1-7 0 obj<</Subtype/Image/Width 3/Height 4>>stream\n\nendstream");
    expect([...pdfImages(file)].map(({ dictionary }) => dictionary)).toEqual([null]);
  });

  it("doesn't take a size that has no room in the picture", () => {
    const file = Buffer.from("3 0 obj\n100000\nendobj\n1 0 obj<</Subtype/Image/Width 3 0 R/Height 4>>stream\n\nendstream");
    expect([...pdfImages(file)].map(({ width, height }) => [width, height])).toEqual([[0, 4]]);
  });

  it("reads inline pictures packed as text once, and can't measure a page where they share their data", async () => {
    const page = (images: string) => Buffer.from(`4 0 obj<<>>stream\n${images}\nendstream`);
    const inline = (end: string) => `BI /W 9/H 9/BPC 8/CS /G/F/AHx ID ${"00".repeat(81)}${end} EI `;
    expect((await checkDecodedSize(page(inline(">").repeat(500)))).mostBytes).toBeLessThan(1_000_000);
    expect((await checkDecodedSize(page(inline("").repeat(500)))).mostBytes).toBe(Infinity);
  });

  /** A palette of greys, whose bytes are also brackets, or a long one, as text in the image's dictionary. */
  const LONG_PALETTE = `[/Indexed/DeviceRGB 255<${"3c3e28 ".repeat(256)}>]`;
  const RAW_PALETTE = Buffer.concat([
    Buffer.from("[/Indexed/DeviceRGB 255("),
    Buffer.from(Array.from({ length: 256 }, (_, grey) => [grey, grey, grey]).flat().flatMap((byte) => ([0x28, 0x29, 0x5c, 0x0d].includes(byte) ? [0x5c, byte] : [byte]))),
    Buffer.from(" 9 0 obj )]"),
  ]).toString("latin1");
  /** A blank page's worth of image with a palette, on a page that may have typed text, before or after a typed page. */
  const palettePdf = (side: number, palette: string, text = "") =>
    photoPdf([{ text: TYPED }, { side, text, colorSpace: palette }, { side: 220 }]);

  it.each([["long", LONG_PALETTE], ["raw", RAW_PALETTE]])("finds an image whose dictionary holds a %s palette", async (_, palette) => {
    const { ai, calls } = fakeVision();
    expect(await failureOf(() => extractUploadText("report.pdf", palettePdf(5_000, palette), ai))).toBe("IMAGE_TOO_LARGE");
    expect(calls).toEqual([]);
    expect((await extractUploadText("report.pdf", palettePdf(6_000, palette, TYPED), ai)).text).toBe(`${TYPED}\n\n${TYPED}\n\nTRANSCRIBED`);
    expect((await extractUploadText("report.pdf", palettePdf(600, palette), ai)).text).toBe(`${TYPED}\n\nTRANSCRIBED\n\nTRANSCRIBED`);
  });

  it("says so when it can't tell what a stream is and a page came out empty", async () => {
    const pdf = photoPdf([{ text: TYPED }, { side: PAST_CAP, colorSpace: `[/Indexed/DeviceRGB 255<${"00".repeat(40_000)}>]` }]);
    expect(await failureOf(() => extractUploadText("report.pdf", pdf, fakeVision().ai))).toBe("IMAGE_TOO_LARGE");
  });

  it.each<[string, number, number]>([
    ["400 dpi A4", 3_307, 4_677],
    ["600 dpi A4", 4_960, 7_016],
    ["600 dpi Letter", 5_100, 6_600],
    ["600 dpi Legal", 5_100, 8_400],
  ])("reads a compact scan: a colour page at 150 dpi under a %s 1-bit mask", async (_, width, height) => {
    const { ai, calls } = fakeVision();
    const mask = deflateSync(Buffer.alloc(Math.ceil(width / 8) * height));
    const pdf = imageFile("/Width 1240/Height 1754/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/FlateDecode/Mask 6 0 R", deflateSync(Buffer.alloc(1_240 * 1_754 * 3, 0xee)), [
      [`<</Subtype/Image/Width ${width}/Height ${height}/ImageMask true/BitsPerComponent 1/Filter/FlateDecode`, mask],
    ]);
    expect((await extractUploadText("scan.pdf", pdf, ai)).text).toBe("TRANSCRIBED");
    expect(calls).toHaveLength(1);
  });

  it("keeps the text of a page with an oversize transparent picture when another page is blank", async () => {
    const { ai } = fakeVision();
    const pdf = photoPdf([{ side: PAST_CAP, text: TYPED, softMask: true }, {}]);
    expect((await extractUploadText("report.pdf", pdf, ai)).text.trim()).toBe(TYPED);
  });

  it("refuses a PDF with more pages than a document can fill", async () => {
    const pages = Array.from({ length: MAX_PDF_PAGES + 1 }, () => ({ text: "x" }));
    expect(await failureOf(() => extractUploadText("long.pdf", photoPdf(pages), null))).toBe("TEXT_TOO_LARGE");
  });

  it("counts pages drawn as ImageMasks toward the scanned page cap, but not small mask icons", async () => {
    const { ai, calls } = fakeVision();
    const many = (side: number) => photoPdf([{ text: TYPED }, ...Array.from({ length: MAX_SCANNED_PAGES + 1 }, () => ({ side, mask: true }))]);
    expect(await failureOf(() => extractUploadText("fax.pdf", many(224), ai))).toBe("TOO_MANY_PAGES");
    expect((await extractUploadText("icons.pdf", many(48), ai)).text).toBe(TYPED);
    expect(calls).toEqual([]);
  });

  it("reads a 1-bit black-and-white scan as grey pixels", async () => {
    const { ai, calls } = fakeVision();
    expect((await extractUploadText("bw.pdf", imagePdf(1, { bits: 1 }), ai)).text).toBe("TRANSCRIBED");
    const png = Uint8Array.from(atob(calls[0]!.image.slice("data:image/png;base64,".length)), (char) => char.charCodeAt(0));
    const view = new DataView(png.buffer);
    expect([view.getUint32(16), view.getUint32(20), png[25]]).toEqual([220, 220, 0]);
    const idat = png.subarray(41, 41 + view.getUint32(33));
    const raw = new Uint8Array(await new Response(new Blob([idat]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer());
    // Filter byte, then the first pixels: the page is black.
    expect([...raw.subarray(0, 4)]).toEqual([0, 0, 0, 0]);
  });

  it("refuses an image over 10 MB before calling the model", async () => {
    const { ai, calls } = fakeVision();
    const big = new Uint8Array(MAX_IMAGE_BYTES + 1);
    big.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(await failureOf(() => extractUploadText("big.png", big, ai))).toBe("IMAGE_TOO_LARGE");
    expect(calls).toEqual([]);
  });

  it("keeps the old answer for a scan when no model is bound, and fails images without one", async () => {
    expect(await failureOf(() => extractUploadText("vendor.pdf", corpusFile("finance/vendor-exception-ex-2026-0147.pdf"), null))).toBe("NO_TEXT");
    expect(await failureOf(() => extractUploadText("org.png", corpusFile("hr/org-chart.png"), null))).toBe("INTERNAL");
  });

  it("rejects bytes that are no image, before calling the model", async () => {
    const { ai, calls } = fakeVision();
    expect(await failureOf(() => extractUploadText("x.webp", enc("RIFF....WAVEfmt "), ai))).toBe("CORRUPT_FILE");
    expect(await failureOf(() => extractUploadText("x.jpg", corpusFile("hr/headcount-2026-11.csv"), ai))).toBe("CORRUPT_FILE");
    expect(calls).toEqual([]);
  });

  it("fails a cut-off transcription, maps an empty one to NO_TEXT and lets a malformed reply retry", async () => {
    const image = corpusFile("hr/org-chart.png");
    const cut = fakeVision({ response: "partial", usage: { completion_tokens: 4_096 } });
    expect(await failureOf(() => extractUploadText("o.png", image, cut.ai))).toBe("TEXT_TOO_LARGE");
    const empty = fakeVision({ response: "  ", usage: { completion_tokens: 1 } });
    expect(await failureOf(() => extractUploadText("o.png", image, empty.ai))).toBe("NO_TEXT");
    const fenced = fakeVision({ response: "```markdown\n| a | b |\n```" });
    expect((await extractUploadText("o.png", image, fenced.ai)).text).toBe("| a | b |");
    const bare = fakeVision({ response: "Office | Days\nDublin | 24\nDenver | 18" });
    expect((await extractUploadText("o.png", image, bare.ai)).text).toBe("| Office | Days |\n|---|---|\n| Dublin | 24 |\n| Denver | 18 |");
    const broken = fakeVision({ result: "?" });
    await expect(extractUploadText("o.png", image, broken.ai)).rejects.not.toBeInstanceOf(UploadFailure);
  });

  it("encodes page pixels as a PNG scaled to a 2,048 px long side", async () => {
    const rgba = { data: new Uint8ClampedArray(4100 * 10 * 4).fill(200), width: 4100, height: 10, channels: 4 };
    const png = await encodePng([[rgba]]);
    const view = new DataView(png.buffer, png.byteOffset);
    expect([view.getUint32(16), view.getUint32(20), png[25]]).toEqual([1366, 3, 2]);
    await expect(encodePng([[{ ...rgba, channels: 2 }]])).rejects.toBeInstanceOf(UploadFailure);
  });

  /** Bars 4 px wide of each grey, on see-through over `under`; what the picture shows of each bar and between them. */
  const shown = async (greys: number[], under: number) => {
    const width = 8 * greys.length;
    const data = new Uint8Array(4 * width * 8);
    for (let at = 0; at < width * 8; at += 1) {
      const [x, isBar] = [at % width, at % 8 < 4];
      data.set([...Array<number>(3).fill(isBar ? greys[Math.floor(x / 8)]! : under), isBar ? 255 : 0], 4 * at);
    }
    const png = Buffer.from(await encodePng([[{ data, width, height: 8, channels: 4 }]]));
    const row = inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)));
    return { bars: greys.map((_, bar) => row[1 + 3 * (8 * bar + 1)]!), page: row[1 + 3 * 6]! };
  };
  it.each([
    ["dark", [0]], ["white", [255]], ["white beside dark", [255, 0]], ["white beside a mid tone", [255, 90]], ["dark beside a mid tone", [0, 120]], ["white, grey and dark", [255, 128, 0]],
  ])("puts see-through on a colour that %s parts can all be told from", async (_, greys) => {
    for (const under of [0, 255]) {
      const { bars, page } = await shown(greys, under);
      expect(bars).toEqual(greys);
      for (const grey of greys) expect(Math.abs(grey - page)).toBeGreaterThanOrEqual(56);
    }
    expect((await shown([0], 0)).page).toBe(255);
  });
});
