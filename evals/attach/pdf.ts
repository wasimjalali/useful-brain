import type { Paragraph } from "./cases";

/** An A4 page in points, and what fits on it in 11 point Helvetica. */
const PAGE = { width: 595, height: 842, left: 60, top: 780, line: 15, lines: 46, chars: 84 };

/** The pages as lines, wrapped as a word processor does. A file of several pages gets page numbers. */
export function pageLines(paragraphs: Paragraph[]): string[][] {
  const lines = paragraphs.flatMap((paragraph) => {
    if (typeof paragraph !== "string" && !("heading" in paragraph)) throw new Error("a PDF here has headings and plain paragraphs only");
    const wrapped: string[] = [];
    for (const word of (typeof paragraph === "string" ? paragraph : paragraph.text).split(" ")) {
      const last = wrapped.at(-1);
      if (last !== undefined && last.length + word.length < PAGE.chars) wrapped[wrapped.length - 1] = `${last} ${word}`;
      else wrapped.push(word);
    }
    return [...wrapped, ""];
  });
  const pages = Array.from({ length: Math.ceil(lines.length / PAGE.lines) }, (_, page) => lines.slice(page * PAGE.lines, (page + 1) * PAGE.lines));
  return pages.length === 1 ? pages : pages.map((page, index) => [...page, "", `Page ${index + 1} of ${pages.length}`]);
}

/** The objects as a PDF file. pdf.js, like other readers, finds them without a table of their places. */
function file(objects: string[]): Uint8Array {
  const body = ["%PDF-1.4", ...objects.map((object, index) => `${index + 1} 0 obj\n${object}\nendobj`), `trailer<</Root 1 0 R/Size ${objects.length + 1}>>`, "%%EOF"];
  return Uint8Array.from(body.join("\n"), (char) => char.charCodeAt(0));
}

const stream = (dictionary: string, data: string) => `<<${dictionary}/Length ${data.length}>>stream\n${data}\nendstream`;

/** A letter as the PDF font has it. Only what the eval's files need: plain letters and the euro sign. */
function shown(line: string): string {
  const text = line.replaceAll("€", "\x80").replace(/[\\()]/g, "\\$&");
  if (/[^\x20-\x80]/.test(text)) throw new Error(`no letter for this in the PDF font: ${line}`);
  return text;
}

/** A typed PDF, as a word processor exports it. */
export function typedPdf(paragraphs: Paragraph[]): Uint8Array {
  const pages = pageLines(paragraphs);
  const kids = pages.map((_, index) => `${4 + index * 2} 0 R`);
  return file([
    "<</Type/Catalog/Pages 2 0 R>>",
    `<</Type/Pages/Kids[${kids.join(" ")}]/Count ${pages.length}>>`,
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>",
    ...pages.flatMap((lines, index) => [
      `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${PAGE.width} ${PAGE.height}]/Contents ${5 + index * 2} 0 R/Resources<</Font<</F1 3 0 R>>>>>>`,
      stream("", `BT /F1 11 Tf ${PAGE.line} TL ${PAGE.left} ${PAGE.top} Td ${lines.map((line) => `(${shown(line)}) Tj T*`).join("\n")} ET`),
    ]),
  ]);
}

const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** The one page of a paper letter as a scanner sees it: a bit crooked, on paper that isn't quite white. The runner makes it a JPEG. */
export function scannedPage(paragraphs: Paragraph[]): string {
  const [lines, ...more] = pageLines(paragraphs);
  if (more.length > 0) throw new Error("a scan here is one page");
  const text = lines.map((line, index) => `<text x="${PAGE.left}" y="${PAGE.height - PAGE.top + index * PAGE.line}">${escape(line)}</text>`);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${PAGE.width * 2}" height="${PAGE.height * 2}" viewBox="0 0 ${PAGE.width} ${PAGE.height}">`,
    `<rect width="${PAGE.width}" height="${PAGE.height}" fill="#f4f1ea"/>`,
    `<g transform="rotate(0.7)" font-family="Helvetica, Arial, DejaVu Sans, sans-serif" font-size="11" fill="#2b2b2b">${text.join("")}</g>`,
    "</svg>",
  ].join("");
}

/** A PDF that's only a picture of its page, as an office scanner makes it. The picture is a grey JPEG. */
export function scannedPdf(jpeg: Uint8Array, width: number, height: number): Uint8Array {
  const image = Array.from(jpeg, (byte) => String.fromCharCode(byte)).join("");
  return file([
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${PAGE.width} ${PAGE.height}]/Contents 4 0 R/Resources<</XObject<</Im0 5 0 R>>>>>>`,
    stream("", `q ${PAGE.width} 0 0 ${PAGE.height} 0 0 cm /Im0 Do Q`),
    stream(`/Type/XObject/Subtype/Image/Width ${width}/Height ${height}/ColorSpace/DeviceGray/BitsPerComponent 8/Filter/DCTDecode`, image),
  ]);
}
