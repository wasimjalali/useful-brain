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
/** The largest image pdf.js will decode: a 300 dpi A4 or Letter scan is about 8.7 million pixels, a standard phone photo (4032 x 3024) 12.19. */
const MAX_IMAGE_PIXELS = 12_200_000;
/** The most a page's images may add up to: decoded at 3 to 4 bytes a pixel, 24.4 million is 73 to 98 MB of a 128 MB Worker. */
const MAX_PAGE_PIXELS = 2 * MAX_IMAGE_PIXELS;

type PdfImage = { data?: Uint8Array | Uint8ClampedArray; width?: number; height?: number };
type PdfPage = {
  getOperatorList(): Promise<{ fnArray: number[]; argsArray: unknown[][] }>;
  objs: { get(key: string, callback: (image: PdfImage | null) => void): void };
  commonObjs: { get(key: string, callback: (image: PdfImage | null) => void): void };
  cleanup(): boolean;
};
type PdfDocument = { numPages: number; getPage(number: number): Promise<PdfPage>; destroy(): Promise<void> };
type ImageOps = { paintImageXObject: number; paintImageMaskXObject: number };
type Unpdf = {
  getDocumentProxy(data: Uint8Array, options: { maxImageSize: number }): Promise<PdfDocument>;
  extractText(pdf: PdfDocument, options: { mergePages: false }): Promise<{ text: string[] }>;
  getResolvedPDFJS(): Promise<{ OPS: ImageOps }>;
};

type PaintedImage = { key: string; width: number; height: number; mask: boolean };
/**
 * The images a page paints, each once, with the size its dictionary gives. pdf.js 5.6 has three operators for them:
 * `paintImageXObject` [key, width, height], `paintImageMaskXObject` [{ data: key, width, height }] (a 1-bit stencil),
 * and `paintInlineImageXObject`, which only carries inline images under 200 px in width plus height. Those are never a
 * scan, so they're left out; larger inline images come through the first two. The grouped and repeated variants exist
 * only in lists built for rendering, never in `getOperatorList()`.
 */
async function paintedImages(page: PdfPage, ops: ImageOps): Promise<PaintedImage[]> {
  const { fnArray, argsArray } = await page.getOperatorList();
  const images = new Map<string, PaintedImage>();
  fnArray.forEach((fn, index) => {
    if (fn === ops.paintImageXObject) {
      const [key, width, height] = argsArray[index] as [string, number, number];
      images.set(key, { key, width, height, mask: false });
    } else if (fn === ops.paintImageMaskXObject) {
      const [{ data: key, width, height }] = argsArray[index] as [{ data: string; width: number; height: number }];
      images.set(key, { key, width, height, mask: true });
    }
  });
  return [...images.values()];
}

/**
 * The largest image a page paints, as pixels, or null. pdf.js hands 1-bit scans (an office
 * scanner's black-and-white mode) over bit-packed, so those are unpacked to one grey channel. An
 * ImageMask is packed the same way, with its `/Decode` applied: 0 is painted and 1 is left bare, so
 * it unpacks to black ink on white paper whatever colour the page paints it in.
 * The page's decoded images are freed before returning: a 300 dpi page is about 26 MB.
 */
async function largestPageImage(pdf: PdfDocument, number: number, ops: ImageOps): Promise<Pixels | null> {
  const page = await pdf.getPage(number);
  try {
    let best: Pixels | null = null;
    for (const { key } of await paintedImages(page, ops)) {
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

/** Whether a page paints an image, or a mask large enough to be a scan (small masks are icons and bullets). */
async function paintsImage(pdf: PdfDocument, number: number, ops: ImageOps): Promise<boolean> {
  const page = await pdf.getPage(number);
  try {
    return (await paintedImages(page, ops)).some(({ mask, width, height }) => !mask || width * height >= MIN_SCAN_PIXELS);
  } finally {
    page.cleanup();
  }
}

const IMAGE_NAME = [...new TextEncoder().encode("/Image")];
const latin1 = new TextDecoder("latin1");
const WIDTH = /\/Width\s+(\d+)\b(?!\s+\d+\s+R\b)/;
const HEIGHT = /\/Height\s+(\d+)\b(?!\s+\d+\s+R\b)/;
type ImageDictionary = { from: number; text: string; width: number; height: number };
/**
 * Every image's dictionary, from the file's bytes alone. An image is a stream, and a stream never sits inside an object
 * stream, so every image's dictionary is in the plain bytes: each `/Subtype /Image` is read with the dictionary text
 * around it, up to the stream it starts. Nothing is decoded. `from` is where `text` starts, one byte per character.
 */
function* imageDictionaries(bytes: Uint8Array): Generator<ImageDictionary> {
  for (let at = bytes.indexOf(0x2f); at >= 0; at = bytes.indexOf(0x2f, at + 1)) {
    if (!IMAGE_NAME.every((byte, offset) => bytes[at + offset] === byte) || /[\w]/.test(String.fromCharCode(bytes[at + 6] ?? 0))) {
      continue;
    }
    const windowStart = Math.max(0, at - 1_024);
    const around = latin1.decode(bytes.subarray(windowStart, at + 1_024));
    const middle = at - windowStart;
    if (!/\/Subtype\s*$/.test(around.slice(0, middle))) {
      continue;
    }
    const start = Math.max(0, around.lastIndexOf("obj", middle));
    const end = around.indexOf("stream", middle);
    const text = around.slice(start, end < 0 ? around.length : end);
    yield { from: windowStart + start, text, width: Number(WIDTH.exec(text)?.[1] ?? 0), height: Number(HEIGHT.exec(text)?.[1] ?? 0) };
  }
}

const MARK_WIDTH = 101;
/**
 * What the file's image dictionaries add up to, keeping only numbers. `markHeight` is a height no image MARK_WIDTH wide
 * has: together they mark an oversize image in the undecodable copy, so no real image is taken for one.
 */
function measureImages(bytes: Uint8Array): { hasOversize: boolean; pixels: number; markHeight: number | undefined } {
  let hasOversize = false;
  let pixels = 0;
  const freeHeights = new Set(Array.from({ length: 898 }, (_, index) => 997 - index));
  for (const { width, height } of imageDictionaries(bytes)) {
    hasOversize ||= width * height > MAX_IMAGE_PIXELS;
    pixels += width * height;
    if (width === MARK_WIDTH) freeHeights.delete(height);
  }
  return { hasOversize, pixels, markHeight: [...freeHeights][0] };
}

/**
 * A copy of the file whose images pdf.js can place on a page but not decode: each image dictionary loses its `/Filter`,
 * `/Decode` and `/BitsPerComponent` keys (one letter changes, so no offset moves), and an oversize image is given
 * the mark as its size, because pdf.js leaves an image over the cap out of the page without a word.
 */
function undecodableCopy(bytes: Uint8Array, markHeight: number | undefined): Uint8Array {
  const copy = new Uint8Array(bytes);
  for (const { from, text, width, height } of imageDictionaries(bytes)) {
    for (const key of text.matchAll(/\/(?:Filter|Decode|BitsPerComponent)\b/g)) {
      copy[from + key.index + 1] = 0x58;
    }
    if (markHeight && width * height > MAX_IMAGE_PIXELS && width >= 100 && height >= 100) {
      for (const [pattern, size] of [[WIDTH, MARK_WIDTH], [HEIGHT, markHeight]] as const) {
        const { index, 0: match, 1: digits } = pattern.exec(text)!;
        copy.set(new TextEncoder().encode(String(size).padStart(digits!.length, "0")), from + index + match.length - digits!.length);
      }
    }
  }
  return copy;
}

/**
 * What pdf.js can't read of a page's images, known without decoding any: together they're too many pixels, or one is over
 * the cap. The budget comes first: an oversize image is only dropped, but a page over budget must not be decoded at all.
 */
async function pageImageLimit(
  undecodable: PdfDocument,
  number: number,
  ops: ImageOps,
  markHeight: number | undefined,
): Promise<"over budget" | "oversize" | null> {
  const page = await undecodable.getPage(number);
  try {
    const images = await paintedImages(page, ops);
    const isMarked = ({ width, height }: PaintedImage) => width === MARK_WIDTH && height === markHeight;
    // A mask stays packed, 8 pixels to a byte.
    const pixels = images
      .filter((image) => !isMarked(image))
      .reduce((total, { width, height, mask }) => total + (width * height) / (mask ? 8 : 1), 0);
    if (pixels > MAX_PAGE_PIXELS) {
      return "over budget";
    }
    return images.some(isMarked) ? "oversize" : null;
  } finally {
    page.cleanup();
  }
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
 * pdf.js decodes no image over MAX_IMAGE_PIXELS (it drops it without a word), and a page whose images add up to more
 * than MAX_PAGE_PIXELS, by the sizes the file states directly, isn't decoded. A page with no text that loses its image
 * this way fails the file as IMAGE_TOO_LARGE before any model call. A page with a few characters (a captioned photo
 * slide) keeps them instead, and a file left with no text at all that holds an oversize image fails the same way.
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
    } catch (error) {
      throw error instanceof UploadFailure ? error : new UploadFailure("CORRUPT_FILE");
    }
  };
  const { hasOversize, pixels, markHeight } = measureImages(bytes);
  let readable = blank;
  // Only a file that could hold such a page is opened a second time; most never are.
  if (hasOversize || pixels > MAX_PAGE_PIXELS) {
    readable = await onPage(async () => {
      const undecodable = await getDocumentProxy(undecodableCopy(bytes, markHeight), { maxImageSize: MAX_IMAGE_PIXELS });
      try {
        const kept: number[] = [];
        for (const index of blank) {
          const limit = await pageImageLimit(undecodable, index + 1, OPS, markHeight);
          if (limit && visible(pages[index]!) === 0) {
            throw new UploadFailure("IMAGE_TOO_LARGE");
          }
          if (limit !== "over budget") kept.push(index);
        }
        return kept;
      } finally {
        await undecodable.destroy();
      }
    });
  }
  let toRead = readable;
  if (blank.length > MAX_SCANNED_PAGES) {
    // Photo slides keep a title on each page; scanned pages carry no text at all. Past the cap only
    // pages with no text are read, and too many of those that paint an image (a long scan, even behind
    // a typed cover sheet) is refused rather than half indexed. Blank filler pages carry nothing to read.
    toRead = [];
    for (const index of blank.filter((page) => visible(pages[page]!) === 0)) {
      if (await onPage((doc) => paintsImage(doc, index + 1, OPS))) toRead.push(index);
      if (toRead.length > MAX_SCANNED_PAGES) {
        throw new UploadFailure("TOO_MANY_PAGES");
      }
    }
  }
  for (const index of toRead) {
    const image = await onPage((doc) => largestPageImage(doc, index + 1, OPS));
    if (image) {
      const read = await readImageText(ai, "image/png", await encodePng(image));
      pages[index] = [pages[index]!.trim(), read].filter(Boolean).join("\n\n");
    }
  }
  const text = pages.join("\n\n");
  if (!text.trim() && hasOversize) {
    throw new UploadFailure("IMAGE_TOO_LARGE");
  }
  return text;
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
