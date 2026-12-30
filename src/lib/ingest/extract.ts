import type { WorkersAiRunner } from "../embeddings/workers-ai-embed";
import { extractDocxText, MAX_EXTRACTED_TEXT_BYTES } from "./docx";
import { UploadFailure } from "./error-codes";
import { csvRecords, extractXlsxText } from "./tabular";
import {
  checkDecodedSize,
  checkImageSizes,
  HEIGHT,
  pdfImages,
  MAX_IMAGE_PIXELS,
  MAX_PAGE_PIXELS,
  MAX_PDF_PAGES,
  WIDTH,
} from "./pdf-limits";
import { distinctImages, pageScans, paintedImages, paintsImage, pictureCount, type GridJoin, type PageOps, type PdfDocument } from "./pdf-pages";
import { fileExtension, MAX_UPLOAD_BYTES } from "./upload-validation";
import { encodePng, readImageText, sniffImage } from "./vision";

export type ExtractedUpload = { text: string; title: string };

/** A page with fewer visible characters than this has no usable text layer and is read from its image. */
const MIN_PAGE_CHARS = 20;
/** Scanned pages read per PDF. About 5-15 s each keeps a file well inside the 10-minute step. */
export const MAX_SCANNED_PAGES = 20;
/** Pictures read per PDF: a scan and two photos on each page. A scanned page is one, also when it's cut into strips or tiles. */
const MAX_PICTURES_READ = 3 * MAX_SCANNED_PAGES;
/** Vision calls at once per PDF. At 15 s a picture the most one file may hold take 7.5 of the step's 10 minutes. */
const MAX_VISION_CALLS = 2;
/** Images over this fail with IMAGE_TOO_LARGE. The model downsizes anything larger itself, so detail isn't lost. */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
type Unpdf = {
  getDocumentProxy(data: Uint8Array, options: { maxImageSize: number }): Promise<PdfDocument>;
  extractText(pdf: PdfDocument, options: { mergePages: false }): Promise<{ text: string[] }>;
  getResolvedPDFJS(): Promise<{ OPS: PageOps }>;
};

const MARK_WIDTH = 101;
/**
 * What the file's image dictionaries add up to, keeping only numbers. `markHeight` is a height no image MARK_WIDTH wide
 * has: together they mark an oversize image in the undecodable copy, so no real image is taken for one.
 */
function measureImages(bytes: Uint8Array): { hasOversize: boolean; hasUnsized: boolean; pixels: number; markHeight: number | undefined } {
  let hasOversize = false;
  let hasUnsized = false;
  let pixels = 0;
  const freeHeights = new Set(Array.from({ length: 898 }, (_, index) => 997 - index));
  for (const { width, height } of pdfImages(bytes)) {
    hasOversize ||= width * height > MAX_IMAGE_PIXELS;
    hasUnsized ||= width * height === 0;
    pixels += width * height;
    if (width === MARK_WIDTH) freeHeights.delete(height);
  }
  return { hasOversize, hasUnsized, pixels, markHeight: [...freeHeights][0] };
}

/**
 * A copy of the file whose images pdf.js can place on a page but not decode: each image dictionary loses its `/Filter`,
 * `/Decode` and `/BitsPerComponent` keys, or their short forms (one letter changes, so no offset moves), and an oversize image is given
 * the mark as its size, because pdf.js leaves an image over the cap out of the page without a word.
 */
function undecodableCopy(bytes: Uint8Array, markHeight: number | undefined): Uint8Array {
  const copy = new Uint8Array(bytes);
  for (const { dictionary, width, height } of pdfImages(bytes)) {
    if (!dictionary) continue;
    const { from, text } = dictionary;
    for (const key of text.matchAll(/\/(?:Filter|F|Decode|D|BitsPerComponent|BPC)\b/g)) {
      copy[from + key.index + 1] = 0x58;
    }
    if (markHeight && width * height > MAX_IMAGE_PIXELS && width >= 100 && height >= 100) {
      for (const [pattern, size] of [[WIDTH, MARK_WIDTH], [HEIGHT, markHeight]] as const) {
        const { index, 0: match, 1: stated } = pattern.exec(text)!;
        copy.set(new TextEncoder().encode(String(size).padStart(stated!.length, "0")), from + index + match.length - stated!.length);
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
  ops: PageOps,
  markHeight: number | undefined,
): Promise<"over budget" | "oversize" | null> {
  const page = await undecodable.getPage(number);
  try {
    const images = distinctImages(await paintedImages(page, ops));
    const isMarked = ({ width, height }: { width: number; height: number }) => width === MARK_WIDTH && height === markHeight;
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

/**
 * The text layer of every page. Pages without one (under 20 visible characters) are read from
 * their largest picture, whole or in pieces, by the vision model and the transcription is added to whatever text the
 * page has. More than 20 such pages: a PDF with text elsewhere (a slide deck of photos) keeps its
 * text layer alone; more than 20 pages that paint an image with no text at all (a long scan) is refused
 * before any model call, and blank pages don't count. Without the model nothing is read from images.
 * The file's size once unpacked, its page count and its images' sizes are checked before anything is decoded
 * (pdf-limits.ts). pdf.js decodes no image over MAX_IMAGE_PIXELS (it drops it without a word), and a page whose images
 * add up to more than MAX_PAGE_PIXELS isn't decoded. A page with no text that loses its image
 * this way fails the file as IMAGE_TOO_LARGE before any model call. A page with a few characters (a captioned photo
 * slide) keeps them instead, and a file left with no text at all that holds an oversize image fails the same way.
 * A page with no text whose scan can't be decoded fails the file as PAGE_UNREADABLE: text from the other pages alone
 * would pass for the whole document.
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
  const inline = await checkDecodedSize(bytes);
  let pdf: PdfDocument;
  let pages: string[];
  try {
    pdf = await getDocumentProxy(new Uint8Array(bytes), { maxImageSize: MAX_IMAGE_PIXELS });
  } catch {
    throw new UploadFailure("CORRUPT_FILE");
  }
  if (pdf.numPages > MAX_PDF_PAGES) {
    throw new UploadFailure("TEXT_TOO_LARGE");
  }
  try {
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
  /**
   * Reads a copy whose image objects can be placed but not decoded, which is what takes a page's time and memory. Images
   * drawn inline in the page aren't objects, so those are decoded here too.
   */
  const onUndecodable = <T,>(mark: number | undefined, read: (doc: PdfDocument) => Promise<T>): Promise<T> =>
    onPage(async () => {
      const undecodable = await getDocumentProxy(undecodableCopy(bytes, mark), { maxImageSize: MAX_IMAGE_PIXELS });
      try {
        return await read(undecodable);
      } finally {
        await undecodable.destroy();
      }
    });
  // Which page draws an inline image isn't known here, so a page's worth of them past the budget fails the file.
  if (inline.mostPixels > MAX_PAGE_PIXELS) {
    throw new UploadFailure("IMAGE_TOO_LARGE");
  }
  await checkImageSizes(bytes);
  const { hasOversize, hasUnsized, pixels, markHeight } = measureImages(bytes);
  // pdf.js leaves an oversize image out of its page without a word. One drawn inline, or whose size isn't in
  // the file's plain bytes, can't be placed, so a page with nothing on it may have lost it.
  const mayLoseImage = inline.hasOversize || hasUnsized;
  let readable = blank;
  // Only a file that could hold such a page is opened a second time; most never are.
  if (hasOversize || hasUnsized || pixels > MAX_PAGE_PIXELS) {
    readable = await onUndecodable(markHeight, async (undecodable) => {
      const kept: number[] = [];
      for (const index of blank) {
        const limit = await pageImageLimit(undecodable, index + 1, OPS, markHeight);
        if (limit && visible(pages[index]!) === 0) {
          throw new UploadFailure("IMAGE_TOO_LARGE");
        }
        if (limit !== "over budget") kept.push(index);
      }
      return kept;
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
      else if (mayLoseImage) throw new UploadFailure("IMAGE_TOO_LARGE");
      if (toRead.length > MAX_SCANNED_PAGES) {
        throw new UploadFailure("TOO_MANY_PAGES");
      }
    }
  }
  // Every page's pictures are counted before the first is read, so a file with too many costs no model call. Unmarked, an
  // oversize image is left out here as it is when the page is read. Tiles drawn apart are joined only where one would be
  // left out otherwise, or in a file that has too many pictures otherwise, so a grid of photos in any other file is read one by one.
  // Where pdf.js may have left a tile out, the page isn't known to be whole, so nothing is joined.
  let joinsGrids = false;
  const gridJoin = (): GridJoin => {
    if (mayLoseImage) return "never";
    return joinsGrids ? "always" : "if incomplete";
  };
  if (toRead.length > 0) {
    await onUndecodable(undefined, async (undecodable) => {
      const [empty, captioned] = [toRead.filter((index) => visible(pages[index]!) === 0), toRead.filter((index) => visible(pages[index]!) > 0)];
      const roomLeft = async (join: GridJoin) => {
        let room = MAX_PICTURES_READ;
        for (const index of empty) room -= await pictureCount(undecodable, index + 1, OPS, join);
        return room;
      };
      if ((await roomLeft(gridJoin())) < 0) {
        joinsGrids = true;
        if ((await roomLeft(gridJoin())) < 0) throw new UploadFailure("PAGE_UNREADABLE");
      }
      // A page with a caption can go without its pictures, so the pages that can't are read first. After them come the captioned
      // ones there's room for without joining, so the room that joining saves is never taken from a page.
      let room = await roomLeft("never");
      const [fitting, others]: [number[], number[]] = [[], []];
      for (const index of captioned) {
        const count = await pictureCount(undecodable, index + 1, OPS, "never");
        const isFitting = count > 0 && count <= room;
        if (isFitting) room -= count;
        (isFitting ? fitting : others).push(index);
      }
      toRead = [...empty, ...fitting, ...others];
    });
  }
  let picturesRead = 0;
  const transcribed = new Map<number, string[]>();
  const calls = new Set<Promise<void>>();
  const failures: unknown[] = [];
  try {
    for (const index of toRead) {
      const scans = await onPage((doc) => pageScans(doc, index + 1, OPS, gridJoin()));
      const isEmpty = visible(pages[index]!) === 0;
      if (isEmpty && scans.length === 0 && mayLoseImage) {
        throw new UploadFailure("IMAGE_TOO_LARGE");
      }
      if (typeof scans === "string" || picturesRead + scans.length > MAX_PICTURES_READ) {
        if (isEmpty) throw new UploadFailure(scans === "too large" ? "IMAGE_TOO_LARGE" : "PAGE_UNREADABLE");
        continue;
      }
      picturesRead += scans.length;
      const read: string[] = [];
      transcribed.set(index, read);
      for (let at = 0; scans.length > 0; at += 1) {
        while (calls.size >= MAX_VISION_CALLS) await Promise.race(calls);
        // Taken off the page, so its pixels are freed once it's encoded, not once the page is read.
        const png = await encodePng(scans.shift()!);
        if (failures.length > 0) throw failures[0];
        const call: Promise<void> = readImageText(ai, "image/png", png)
          .then((text) => void (read[at] = text), (error: unknown) => void failures.push(error))
          .finally(() => calls.delete(call));
        calls.add(call);
      }
    }
  } finally {
    // A file that fails still waits for the call beside the one that did: none goes on after the step ended.
    await Promise.all(calls);
  }
  if (failures.length > 0) throw failures[0];
  for (const [index, read] of transcribed) {
    pages[index] = [pages[index]!.trim(), ...read].filter(Boolean).join("\n\n");
  }
  const text = pages.join("\n\n");
  if (!text.trim() && (hasOversize || inline.hasOversize)) {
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
