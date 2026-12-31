import type { Paragraph } from "./cases";

const encode = (text: string) => new TextEncoder().encode(text);
const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function header(size: number, signature: number, fields: Array<[offset: number, bytes: 2 | 4, value: number]>): Uint8Array {
  const view = new DataView(new ArrayBuffer(size));
  view.setUint32(0, signature, true);
  for (const [offset, bytes, value] of fields) {
    if (bytes === 2) view.setUint16(offset, value, true);
    else view.setUint32(offset, value, true);
  }
  return new Uint8Array(view.buffer);
}

function join(parts: Uint8Array[]): Uint8Array {
  const all = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.byteLength;
  }
  return all;
}

/** A small Word file, as the app's own reader takes it: stored, not compressed, and without checksums. */
export function docx(paragraphs: Paragraph[]): Uint8Array {
  const line = (text: string, style = "") => `<w:p>${style && `<w:pPr>${style}</w:pPr>`}<w:r><w:t xml:space="preserve">${escape(text)}</w:t></w:r></w:p>`;
  const body = paragraphs
    .map((paragraph) => {
      if (typeof paragraph === "string") return line(paragraph);
      if ("item" in paragraph) return line(paragraph.item, `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>`);
      if ("heading" in paragraph) return line(paragraph.text, `<w:pStyle w:val="Heading${paragraph.heading}"/>`);
      return `<w:tbl>${paragraph.rows.map((row) => `<w:tr>${row.map((cell) => `<w:tc>${line(cell)}</w:tc>`).join("")}</w:tr>`).join("")}</w:tbl>`;
    })
    .join("");
  const entries = [
    { name: encode("[Content_Types].xml"), data: encode("<Types/>") },
    {
      name: encode("word/document.xml"),
      data: encode(`<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`),
    },
  ];
  const files: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const local = join([header(30, 0x04034b50, [[18, 4, data.byteLength], [22, 4, data.byteLength], [26, 2, name.byteLength]]), name, data]);
    directory.push(
      header(46, 0x02014b50, [[20, 4, data.byteLength], [24, 4, data.byteLength], [28, 2, name.byteLength], [42, 4, offset]]),
      name,
    );
    files.push(local);
    offset += local.byteLength;
  }
  const listed = join(directory);
  const end = header(22, 0x06054b50, [[8, 2, entries.length], [10, 2, entries.length], [12, 4, listed.byteLength], [16, 4, offset]]);
  return join([...files, listed, end]);
}
