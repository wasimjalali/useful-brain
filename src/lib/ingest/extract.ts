import type { WorkersAiRunner } from "../embeddings/workers-ai-embed";
import { extractDocxText, MAX_EXTRACTED_TEXT_BYTES } from "./docx";
import { UploadFailure } from "./error-codes";
import { csvRecords, extractXlsxText } from "./tabular";
import { fileExtension, MAX_UPLOAD_BYTES } from "./upload-validation";
import { encodePng, readImageText, sniffImage, type Pixels } from "./vision";

export type ExtractedUpload = { text: string; title: string };

/** A page with fewer visible characters than this has no usable text layer and is read from its image. */
const MIN_PAGE_CHARS = 20;
/** Scanned pages read per PDF. About 5-15 s each keeps a file well inside the 10-minute step. */
export const MAX_SCANNED_PAGES = 20;
/** Images over this fail with IMAGE_TOO_LARGE. The model downsizes anything larger itself, so detail isn't lost. */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
/** Smaller embedded images are logos and rules, not scanned pages. */
const MIN_SCAN_PIXELS = 200 * 200;
/** The largest image pdf.js will decode: a 300 dpi A4 or Letter scan is about 8.7 million pixels. */
const MAX_IMAGE_PIXELS = 12_000_000;


type PdfImage = { data?: Uint8Array | Uint8ClampedArray; width?: number; height?: number };
type PdfPage = {
  getOperatorList(): Promise<{ fnArray: number[]; argsArray: unknown[][] }>;
  objs: { get(key: string, callback: (image: PdfImage | null) => void): void };
  commonObjs: { get(key: string, callback: (image: PdfImage | null) => void): void };
  cleanup(): boolean;
};
type PdfDocument = { numPages: number; getPage(number: number): Promise<PdfPage> };
type Unpdf = {
  getDocumentProxy(data: Uint8Array, options: { maxImageSize: number; stopAtErrors?: boolean }): Promise<PdfDocument>;
  extractText(pdf: PdfDocument, options: { mergePages: false }): Promise<{ text: string[] }>;
  getResolvedPDFJS(): Promise<{ OPS: { paintImageXObject: number } }>;
};

/**
 * The largest image a page paints, as pixels, or null. pdf.js hands 1-bit scans (an office
 * scanner's black-and-white mode) over bit-packed, so those are unpacked to one grey channel.
 * The page's decoded images are freed before returning: a 300 dpi page is about 26 MB.
 */
async function largestPageImage(pdf: PdfDocument, number: number, paintImage: number): Promise<Pixels | null> {
  const page = await pdf.getPage(number);
  try {
    const { fnArray, argsArray } = await page.getOperatorList();
    let best: Pixels | null = null;
    for (let index = 0; index < fnArray.length; index += 1) {
      if (fnArray[index] !== paintImage) {
        continue;
      }
      const key = String(argsArray[index]![0]);
      const image = await new Promise<PdfImage | null>((resolve) =>
        (key.startsWith("g_") ? page.commonObjs : page.objs).get(key, resolve),
      );
      const { data, width = 0, height = 0 } = image ?? {};
      if (!data || width * height < MIN_SCAN_PIXELS || (best && best.width * best.height >= width * height)) {
        continue;
      }
      const channels = data.length / (width * height);
      if ([1, 3, 4].includes(channels)) {
        best = { data, width, height, channels };
      } else if (data.length === Math.ceil(width / 8) * height) {
        best = { data: unpackBits(data, width, height), width, height, channels: 1 };
      }
    }
    return best;
  } finally {
    page.cleanup();
  }
}

/** A page's operators (pdf.js builds the list by decoding the page's images). */
async function operators(pdf: PdfDocument, number: number): Promise<number[]> {
  const page = await pdf.getPage(number);
  try {
    return (await page.getOperatorList()).fnArray;
  } finally {
    page.cleanup();
  }
}

const IMAGE_NAME = [...new TextEncoder().encode("/Image")];
const latin1 = new TextDecoder("latin1");
/**
 * Whether the file holds an image over MAX_IMAGE_PIXELS, from its bytes alone. An image is a stream, and a stream never
 * sits inside an object stream, so every image's dictionary is in the plain bytes: each `/Image` name is read with the
 * dictionary text around it, up to the stream it starts. Nothing is decoded.
 */
function hasOversizeImage(bytes: Uint8Array): boolean {
  for (let at = bytes.indexOf(0x2f); at >= 0; at = bytes.indexOf(0x2f, at + 1)) {
    if (!IMAGE_NAME.every((byte, offset) => bytes[at + offset] === byte) || /[\w]/.test(String.fromCharCode(bytes[at + 6] ?? 0))) {
      continue;
    }
    const around = latin1.decode(bytes.subarray(Math.max(0, at - 1_024), at + 1_024));
    const middle = Math.min(at, 1_024);
    const start = around.lastIndexOf("obj", middle);
    const end = around.indexOf("stream", middle);
    const dictionary = around.slice(start < 0 ? 0 : start, end < 0 ? around.length : end);
    const width = Number(/\/Width\s+(\d+)/.exec(dictionary)?.[1] ?? 0);
    const height = Number(/\/Height\s+(\d+)/.exec(dictionary)?.[1] ?? 0);
    if (width * height > MAX_IMAGE_PIXELS) {
      return true;
    }
  }
  return false;
}

function unpackBits(packed: Uint8Array | Uint8ClampedArray, width: number, height: number): Uint8Array {
  const rowBytes = Math.ceil(width / 8);
  const grey = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      grey[y * width + x] = packed[y * rowBytes + (x >> 3)]! & (0x80 >> (x & 7)) ? 255 : 0;
    }
  }
  return grey;
}

/**
 * The text layer of every page. Pages without one (under 20 visible characters) are read from
 * their largest image by the vision model and the transcription is added to whatever text the
 * page has. More than 20 such pages: a PDF with text elsewhere (a slide deck of photos) keeps its
 * text layer alone; more than 20 pages that paint an image with no text at all (a long scan) is refused
 * before any model call, and blank pages don't count. Without the model nothing is read from images.
 * pdf.js decodes no image over MAX_IMAGE_PIXELS (it drops it without a word), so a small file can't make it decode a
 * huge one; a scan page whose own image was dropped that way fails the file (IMAGE_TOO_LARGE) rather than going unread.
 */
async function extractPdfText(bytes: Uint8Array, ai: WorkersAiRunner | null): Promise<string> {
  const mod = (await import("unpdf")) as unknown as Partial<Unpdf>;
  if (
    typeof mod.getDocumentProxy !== "function" ||
    typeof mod.extractText !== "function" ||
    typeof mod.getResolvedPDFJS !== "function"
  ) {
    throw new UploadFailure("INTERNAL");
  }
  const { getDocumentProxy, extractText, getResolvedPDFJS } = mod as Unpdf;
  let pdf: PdfDocument;
  let pages: string[];
  try {
    pdf = await getDocumentProxy(new Uint8Array(bytes), { maxImageSize: MAX_IMAGE_PIXELS });
    pages = (await extractText(pdf, { mergePages: false })).text;
  } catch {
    throw new UploadFailure("CORRUPT_FILE");
  }
  const visible = (text: string) => text.replace(/\s/g, "").length;
  const blank = pages.flatMap((text, index) => (visible(text) < MIN_PAGE_CHARS ? [index] : []));
  if (!ai || blank.length === 0) {
    return pages.join("\n\n");
  }
  const { OPS } = await getResolvedPDFJS();
  const onPage = async <T,>(read: (doc: PdfDocument) => Promise<T>): Promise<T> => {
    try {
      return await read(pdf);
    } catch {
      throw new UploadFailure("CORRUPT_FILE");
    }
  };
  // A scan page that shows no image may be one whose image pdf.js dropped for its size. pdf.js reports that drop only
  // as a warning, but a strict copy of the document ends the page's operator list at it: so a page that comes out
  // shorter there, in a file holding an image past the cap, had its own image dropped and fails the file.
  const oversize = hasOversizeImage(bytes);
  let strict: Promise<PdfDocument> | undefined;
  const noImage = async (index: number) => {
    if (!oversize) return;
    strict ??= getDocumentProxy(new Uint8Array(bytes), { maxImageSize: MAX_IMAGE_PIXELS, stopAtErrors: true });
    const cut = await onPage(async (doc) => (await operators(await strict!, index + 1)).length < (await operators(doc, index + 1)).length);
    if (cut) throw new UploadFailure("IMAGE_TOO_LARGE");
  };
  let toRead = blank;
  if (blank.length > MAX_SCANNED_PAGES) {
    // Photo slides keep a title on each page; scanned pages carry no text at all. Past the cap only
    // pages with no text are read, and too many of those that paint an image (a long scan, even behind
    // a typed cover sheet) is refused rather than half indexed. Blank filler pages carry nothing to read.
    toRead = [];
    for (const index of blank.filter((page) => visible(pages[page]!) === 0)) {
      if ((await onPage((doc) => operators(doc, index + 1))).includes(OPS.paintImageXObject)) toRead.push(index);
      else await noImage(index);
      if (toRead.length > MAX_SCANNED_PAGES) {
        throw new UploadFailure("TOO_MANY_PAGES");
      }
    }
  }
  for (const index of toRead) {
    const image = await onPage((doc) => largestPageImage(doc, index + 1, OPS.paintImageXObject));
    if (!image) await noImage(index);
    if (image) {
      const read = await readImageText(ai, "image/png", await encodePng(image));
      pages[index] = [pages[index]!.trim(), read].filter(Boolean).join("\n\n");
    }
  }
  return pages.join("\n\n");
}

function decodeUtf8(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    throw new UploadFailure("CORRUPT_FILE");
  }
}

/**
 * CSV text as spreadsheet apps write it: UTF-8 (with or without a BOM), UTF-16 with a BOM, or
 * Windows-1252, the default "CSV" export of Excel on Windows.
 */
function decodeSpreadsheetText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(bytes);
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(bytes);
  }
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    const text = new TextDecoder("windows-1252").decode(bytes);
    // Control characters mean a binary file under a .csv name, not a legacy text export.
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text)) {
      throw new UploadFailure("CORRUPT_FILE");
    }
    return text;
  }
}

function titleFor(fileName: string, text: string): string {
  const heading = text.slice(0, 4_000).match(/^#\s+(.+?)\s*$/m);
  if (heading?.[1]) {
    return heading[1].slice(0, 200);
  }
  const dot = fileName.lastIndexOf(".");
  return (dot > 0 ? fileName.slice(0, dot) : fileName).slice(0, 200);
}

/** An image's text, read by the vision model. The bytes must really be a PNG, JPEG or WebP. */
async function extractImageText(bytes: Uint8Array, ai: WorkersAiRunner | null): Promise<string> {
  const mime = sniffImage(bytes);
  if (!mime) {
    throw new UploadFailure("CORRUPT_FILE");
  }
  // The request carries the image as base64 text, several copies deep; past this a Worker's memory is at risk.
  if (bytes.byteLength > MAX_IMAGE_BYTES) {
    throw new UploadFailure("IMAGE_TOO_LARGE");
  }
  if (!ai) {
    throw new UploadFailure("INTERNAL");
  }
  return readImageText(ai, mime, bytes);
}

/**
 * The only place upload bytes become text. Every file failure is an UploadFailure
 * with a closed code, so the workflow records it without retrying. Images and
 * scanned PDF pages need `ai` (the vision model); a model error throws plainly so
 * the step retries.
 */
export async function extractUploadText(
  fileName: string,
  bytes: Uint8Array,
  ai: WorkersAiRunner | null,
): Promise<ExtractedUpload> {
  const extension = fileExtension(fileName);
  if (!extension) {
    throw new UploadFailure("UNSUPPORTED_FORMAT");
  }
  if (bytes.byteLength === 0) {
    throw new UploadFailure("EMPTY_FILE");
  }
  if (bytes.byteLength > MAX_UPLOAD_BYTES) {
    throw new UploadFailure("FILE_TOO_LARGE");
  }
  let raw: string;
  if (extension === "pdf") {
    raw = await extractPdfText(bytes, ai);
  } else if (extension === "docx") {
    raw = await extractDocxText(bytes);
  } else if (extension === "xlsx") {
    raw = await extractXlsxText(bytes, MAX_EXTRACTED_TEXT_BYTES);
  } else if (extension === "csv") {
    // Records repeat each header, so a CSV over twice the text limit can't fit; refuse it before parsing.
    if (bytes.byteLength > 2 * MAX_EXTRACTED_TEXT_BYTES) {
      throw new UploadFailure("TEXT_TOO_LARGE");
    }
    raw = csvRecords(decodeSpreadsheetText(bytes), MAX_EXTRACTED_TEXT_BYTES);
  } else if (extension === "png" || extension === "jpg" || extension === "jpeg" || extension === "webp") {
    raw = await extractImageText(bytes, ai);
  } else {
    raw = decodeUtf8(bytes);
  }
  const text = raw
    .replace(/^﻿/, "")
    .replace(/\u0000/g, "")
    .replace(/\r\n?/g, "\n")
    .trim();
  if (!text) {
    throw new UploadFailure(["md", "markdown", "txt", "csv"].includes(extension) ? "EMPTY_FILE" : "NO_TEXT");
  }
  if (new TextEncoder().encode(text).byteLength > MAX_EXTRACTED_TEXT_BYTES) {
    throw new UploadFailure("TEXT_TOO_LARGE");
  }
  return { text, title: titleFor(fileName, text) };
}
