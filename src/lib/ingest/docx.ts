import { UploadFailure } from "./error-codes";
import { decodeEntities, entryBytes, inflatedChunks, readZipEntries, ZIP_TIME_BUDGET_MS } from "./zip";

export { ZIP_MAX_ENTRIES as DOCX_MAX_ENTRIES } from "./zip";
export const MAX_EXTRACTED_TEXT_BYTES = 1_000_000;
const MAX_PENDING_XML_CHARS = 4 * 1024 * 1024;
const DOCUMENT_ENTRY = "word/document.xml";

function corrupt(): never {
  throw new UploadFailure("CORRUPT_FILE");
}

const RUN_TOKENS = /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\s*\/>|<w:br\s*\/>|<w:cr\s*\/>/g;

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
  const style = xml.match(/<w:pStyle\s+w:val="(Title|Heading([1-6]))"/);
  if (style) {
    return `${"#".repeat(style[2] ? Number(style[2]) : 1)} ${trimmed}`;
  }
  return /<w:numPr>/.test(xml) ? `- ${trimmed}` : trimmed;
}

/** Text of word/document.xml, one blank line between paragraphs, headings as Markdown. */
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
  const take = (paragraph: string) => {
    const text = paragraphText(paragraph);
    if (!text) {
      return;
    }
    textBytes += new TextEncoder().encode(text).byteLength + 2;
    if (textBytes > MAX_EXTRACTED_TEXT_BYTES) {
      throw new UploadFailure("TEXT_TOO_LARGE");
    }
    paragraphs.push(text);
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
  return paragraphs.join("\n\n");
}
