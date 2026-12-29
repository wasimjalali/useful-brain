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
import { fileExtension, MAX_UPLOAD_BYTES } from "./upload-validation";
import { encodePng, readImageText, sniffImage, type Pixels } from "./vision";

export type ExtractedUpload = { text: string; title: string };

/** A page with fewer visible characters than this has no usable text layer and is read from its image. */
const MIN_PAGE_CHARS = 20;
/** Scanned pages read per PDF. About 5-15 s each keeps a file well inside the 10-minute step. */
export const MAX_SCANNED_PAGES = 20;
/** Pictures read per PDF. A scanned page is one, also when it's cut into strips. */
const MAX_PICTURES_READ = 2 * MAX_SCANNED_PAGES;
/** Images over this fail with IMAGE_TOO_LARGE. The model downsizes anything larger itself, so detail isn't lost. */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
/** Smaller embedded images are logos and rules, not scanned pages. */
const MIN_SCAN_PIXELS = 200 * 200;
/** A page scanned at 72 dpi. Small images that add up to this are a scan cut into tiles, not icons. */
const MIN_TILED_PIXELS = 500_000;

/** How far apart, in points, two strips of one picture may be drawn. */
const MAX_STRIP_GAP = 2;

type PdfImage = { data?: Uint8Array | Uint8ClampedArray; width?: number; height?: number };
type PdfPage = {
  getOperatorList(): Promise<{ fnArray: number[]; argsArray: unknown[][] }>;
  objs: { get(key: string, callback: (image: PdfImage | null) => void): void };
  commonObjs: { get(key: string, callback: (image: PdfImage | null) => void): void };
  cleanup(): boolean;
};
type PdfDocument = { numPages: number; getPage(number: number): Promise<PdfPage>; destroy(): Promise<void> };
type PageOps = Record<
  "save" | "restore" | "transform" | "paintFormXObjectBegin" | "paintFormXObjectEnd" | "paintImageXObject" | "paintImageMaskXObject" | "paintInlineImageXObject",
  number
>;
type Unpdf = {
  getDocumentProxy(data: Uint8Array, options: { maxImageSize: number }): Promise<PdfDocument>;
  extractText(pdf: PdfDocument, options: { mergePages: false }): Promise<{ text: string[] }>;
  getResolvedPDFJS(): Promise<{ OPS: PageOps }>;
};

/**
 * `key` is null for a small inline image, which is only ever part of something: it's counted, not read. The rest is where
 * its corner is drawn on the page, in points: `left` along its rows, `bottom` and `top` along its columns, upward.
 */
type PaintedImage = { key: string | null; width: number; height: number; mask: boolean; left: number; bottom: number; top: number };
type Matrix = [number, number, number, number, number, number];

const multiply = ([a, b, c, d, e, f]: Matrix, [g, h, i, j, k, l]: Matrix): Matrix => [
  a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f,
];

/** Along the image's own directions, so a page scanned sideways, or drawn from the top, has its strips in order too. */
function placeOf([a, b, c, d, e, f]: Matrix): Pick<PaintedImage, "left" | "bottom" | "top"> {
  const [across, up] = [Math.hypot(a, b) || 1, Math.hypot(c, d) || 1];
  const bottom = (e * c + f * d) / up;
  return { left: (e * a + f * b) / across, bottom, top: bottom + up };
}

/**
 * The images a page paints, each object once, with the size its dictionary gives. pdf.js 5.6 has three operators for
 * them: `paintImageXObject` [key, width, height], `paintImageMaskXObject` [{ data: key, width, height }] (a 1-bit
 * stencil), and `paintInlineImageXObject` [{ width, height }], which only carries inline images under 200 px in width
 * plus height; larger ones come through the first two. The grouped and repeated variants exist only in lists built for
 * rendering, never in `getOperatorList()`.
 */
async function paintedImages(page: PdfPage, ops: PageOps): Promise<PaintedImage[]> {
  const { fnArray, argsArray } = await page.getOperatorList();
  const images = new Map<string, PaintedImage>();
  const small: PaintedImage[] = [];
  const saved: Matrix[] = [];
  let matrix: Matrix = [1, 0, 0, 1, 0, 0];
  fnArray.forEach((fn, index) => {
    const args = argsArray[index]!;
    if (fn === ops.save) {
      saved.push(matrix);
    } else if (fn === ops.restore || fn === ops.paintFormXObjectEnd) {
      matrix = saved.pop() ?? matrix;
    } else if (fn === ops.transform) {
      matrix = multiply(matrix, args as Matrix);
    } else if (fn === ops.paintFormXObjectBegin) {
      saved.push(matrix);
      if (args[0]) matrix = multiply(matrix, args[0] as Matrix);
    } else if (fn === ops.paintImageXObject) {
      const [key, width, height] = args as [string, number, number];
      if (!images.has(key)) images.set(key, { key, width, height, mask: false, ...placeOf(matrix) });
    } else if (fn === ops.paintImageMaskXObject) {
      const [{ data: key, width, height }] = args as [{ data: string; width: number; height: number }];
      if (!images.has(key)) images.set(key, { key, width, height, mask: true, ...placeOf(matrix) });
    } else if (fn === ops.paintInlineImageXObject) {
      const [{ width, height }] = args as [{ width: number; height: number }];
      small.push({ key: null, width, height, mask: false, ...placeOf(matrix) });
    }
  });
  return [...images.values(), ...small];
}

const area = ({ width, height }: { width: number; height: number }) => width * height;
const totalArea = (images: Array<{ width: number; height: number }>) => images.reduce((total, image) => total + area(image), 0);
const isTiled = (images: PaintedImage[]) => totalArea(images) >= MIN_TILED_PIXELS;
/** The pictures worth reading: not the logos and rules, nor what's small next to the page's largest one. */
const worthReading = <T extends { width: number; height: number }>(pictures: T[][]) => {
  const least = Math.max(MIN_SCAN_PIXELS, Math.max(...pictures.map(totalArea)) / 4);
  return pictures.filter((picture) => totalArea(picture) >= least);
};

/** A page's images as pictures, top to bottom: images of one width, each drawn right under the last, are one picture cut into strips. */
function picturesOf(painted: PaintedImage[]): PaintedImage[][] {
  const pictures: PaintedImage[][] = [];
  const isNear = (a: number, b: number) => Math.abs(a - b) <= MAX_STRIP_GAP;
  for (const image of painted.filter(({ key }) => key !== null).sort((a, b) => b.top - a.top)) {
    const above = pictures.find((picture) => {
      const last = picture.at(-1)!;
      return last.width === image.width && isNear(last.left, image.left) && isNear(last.bottom, image.top);
    });
    if (above) above.push(image);
    else pictures.push([image]);
  }
  return pictures;
}

/**
 * A page's scan as pixels: its largest picture and any at least a quarter of its size, each as its strips. "unreadable"
 * when one of them can't be decoded, or the page is a mosaic of images too small to read, "too large" when together
 * they're more than a page may decode. Empty for a page that paints nothing to read.
 * pdf.js hands 1-bit scans (an office scanner's black-and-white mode) over bit-packed, so those are unpacked to one grey
 * channel. An ImageMask is packed the same way, with its `/Decode` applied: 0 is painted and 1 is left bare, so it
 * unpacks to black ink on white paper whatever colour the page paints it in.
 * The page's other images are freed before returning: a 300 dpi page is about 26 MB.
 */
async function pageScans(pdf: PdfDocument, number: number, ops: PageOps): Promise<Pixels[][] | "unreadable" | "too large"> {
  const page = await pdf.getPage(number);
  try {
    const painted = await paintedImages(page, ops);
    const pictures = worthReading(picturesOf(painted));
    if (pictures.length === 0) {
      return isTiled(painted) ? "unreadable" : [];
    }
    if (totalArea(pictures.flat()) > MAX_PAGE_PIXELS) {
      return "too large";
    }
    const read: Pixels[][] = [];
    for (const picture of pictures) {
      const strips: Pixels[] = [];
      for (const { key } of picture) {
        const strip = await decodedImage(page, key!);
        if (!strip) return "unreadable";
        strips.push(strip);
      }
      const isOnePicture = strips.every(({ width, channels }) => width === strips[0]!.width && channels === strips[0]!.channels);
      read.push(...(isOnePicture ? [strips] : worthReading(strips.map((strip) => [strip]))));
    }
    return read;
  } finally {
    page.cleanup();
  }
}

/** An image of the page as pixels, or null when pdf.js couldn't decode it. */
async function decodedImage(page: PdfPage, key: string): Promise<Pixels | null> {
  const image = await new Promise<PdfImage | null>((resolve) => (key.startsWith("g_") ? page.commonObjs : page.objs).get(key, resolve));
  const { data, width = 0, height = 0 } = image ?? {};
  if (!data) {
    return null;
  }
  const channels = data.length / (width * height);
  if ([1, 3, 4].includes(channels)) {
    return { data, width, height, channels };
  }
  return data.length === Math.ceil(width / 8) * height ? { data: unpackBits(data, width, height), width, height, channels: 1 } : null;
}

/** Whether a page paints an image, or a mask or a mosaic large enough to be a scan (small ones are icons and bullets). */
async function paintsImage(pdf: PdfDocument, number: number, ops: PageOps): Promise<boolean> {
  const page = await pdf.getPage(number);
  try {
    const painted = await paintedImages(page, ops);
    return isTiled(painted) || painted.some((image) => image.key !== null && (!image.mask || area(image) >= MIN_SCAN_PIXELS));
  } finally {
    page.cleanup();
  }
}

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
  ops: PageOps,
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
 * their largest picture, whole or in strips, by the vision model and the transcription is added to whatever text the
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
  // Which page draws an inline image isn't known here, so a page's worth of them past the budget fails the file.
  if (inline.mostPixels > MAX_PAGE_PIXELS) {
    throw new UploadFailure("IMAGE_TOO_LARGE");
  }
  await checkImageSizes(bytes);
  const { hasOversize, hasUnsized, pixels, markHeight } = measureImages(bytes);
  // pdf.js leaves an oversize image out of its page without a word. One drawn inline, or whose size the file doesn't
  // state directly, can't be placed, so a page with nothing on it may have lost it.
  const mayLoseImage = inline.hasOversize || hasUnsized;
  let readable = blank;
  // Only a file that could hold such a page is opened a second time; most never are.
  if (hasOversize || hasUnsized || pixels > MAX_PAGE_PIXELS) {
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
      else if (mayLoseImage) throw new UploadFailure("IMAGE_TOO_LARGE");
      if (toRead.length > MAX_SCANNED_PAGES) {
        throw new UploadFailure("TOO_MANY_PAGES");
      }
    }
  }
  let picturesRead = 0;
  for (const index of toRead) {
    const scans = await onPage((doc) => pageScans(doc, index + 1, OPS));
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
    for (const scan of scans) {
      read.push(await readImageText(ai, "image/png", await encodePng(scan)));
    }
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
