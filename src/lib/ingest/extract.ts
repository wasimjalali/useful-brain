import type { WorkersAiRunner } from "../embeddings/workers-ai-embed";
import { extractDocxText, MAX_EXTRACTED_TEXT_BYTES } from "./docx";
import { UploadFailure } from "./error-codes";
import { csvRecords, extractXlsxText } from "./tabular";
import {
  AS_FOUR_COLOURS,
  checkDecodedSize,
  checkImageSizes,
  dropMasks,
  fitsBudget,
  HEIGHTS,
  imageBudget,
  mostOf,
  pageBytes,
  pdfImages,
  MAX_IMAGE_PIXELS,
  MAX_PDF_PAGES,
  WIDTHS,
} from "./pdf-limits";
import { decodedImages, pageScans, paintsImage, pictureCount, pictureShare, type GridJoin, type PageOps, type PdfDocument } from "./pdf-pages";
import { fileExtension, MAX_UPLOAD_BYTES } from "./upload-validation";
import { encodePng, readImageText, sniffImage } from "./vision";

export type ExtractedUpload = { text: string; title: string };

/** A page with fewer visible characters than this has no usable text layer and is read from its image. */
const MIN_PAGE_CHARS = 20;
/** A page with fewer than this may be mostly a picture. A page with this much says something itself. */
const MIN_OWN_TEXT_CHARS = 200;
/** The part of its page a picture covers when the page is mostly that picture. A logo covers far less. */
const MIN_PICTURE_SHARE = 0.25;
/** On this many such pages, the same words but for digits and spaces are a stamp on a scan, not what a page says. */
const STAMP_REPEATS = 3;
/** Scanned pages read per PDF. About 5-15 s each keeps a file well inside the 10-minute step. */
export const MAX_SCANNED_PAGES = 20;
/** Pictures read per PDF, for each scanned page it may have: a scan and two photos. A scanned page is one, also when it's cut into strips or tiles. */
const PICTURES_PER_PAGE = 3;
/** Vision calls at once per PDF. At 15 s a picture the most one file may hold take 7.5 of the step's 10 minutes. */
const MAX_VISION_CALLS = 2;
/** What a picture takes while it's sent, over its own bytes: those, and its text form in the message and in the request. */
const SENT_COPIES = 4;
/** Images over this fail with IMAGE_TOO_LARGE. The model downsizes anything larger itself, so detail isn't lost. */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

/** What one file may ask of the reader. An upload to the library gets `UPLOAD_LIMITS`, a file in a chat less. */
export type ReadLimits = {
  /** Pages of a PDF read from their image. */
  scannedPages: number;
  /** What a page's images may take at once, when that's less than there is. */
  pictureBytes: number;
  /** Characters of text, when that's less than MAX_EXTRACTED_TEXT_BYTES. */
  textChars: number;
  /** Refuse the file when a scanned page's pictures can't all be read, also when it has a few words to go by. */
  everyPicture: boolean;
};
const UPLOAD_LIMITS: ReadLimits = {
  scannedPages: MAX_SCANNED_PAGES,
  pictureBytes: Infinity,
  textChars: Infinity,
  everyPicture: false,
};

type Unpdf = {
  getDocumentProxy(data: Uint8Array, options: { maxImageSize: number }): Promise<PdfDocument>;
  extractText(pdf: PdfDocument, options: { mergePages: false }): Promise<{ text: string[] }>;
  getResolvedPDFJS(): Promise<{ OPS: PageOps }>;
};

const MARK_WIDTH = 101;
type Size = { width: number; height: number };
const sizeKey = ({ width, height }: Size) => `${width} ${height}`;
/**
 * What the file's image dictionaries add up to, keeping only numbers. `markHeight` is a height no image MARK_WIDTH wide
 * has: together they mark an oversize image in the undecodable copy, so no real image is taken for one.
 */
function measureImages(bytes: Uint8Array): { hasOversize: boolean; hasUnsized: boolean; sizes: Size[]; markHeight: number | undefined } {
  let hasOversize = false;
  let hasUnsized = false;
  const sizes: Size[] = [];
  const freeHeights = new Set(Array.from({ length: 898 }, (_, index) => 997 - index));
  for (const { width, height, isSure } of pdfImages(bytes)) {
    hasOversize ||= width * height > MAX_IMAGE_PIXELS;
    hasUnsized ||= width * height === 0 || !isSure;
    if (width * height <= MAX_IMAGE_PIXELS) sizes.push({ width, height });
    if (width === MARK_WIDTH) freeHeights.delete(height);
  }
  return { hasOversize, hasUnsized, sizes, markHeight: [...freeHeights][0] };
}

/**
 * A copy of the file whose images pdf.js can place on a page but not decode: each image dictionary loses its `/Filter`,
 * `/Decode` and `/BitsPerComponent` keys, or their short forms (one letter changes, so no offset moves), and an oversize image is given
 * the mark as its size, because pdf.js leaves an image over the cap out of the page without a word.
 */
function undecodableCopy(bytes: Uint8Array, markHeight: number | undefined): Uint8Array {
  const copy = new Uint8Array(bytes);
  for (const { dictionary, width, height, isSure } of pdfImages(bytes)) {
    if (!dictionary) continue;
    const { from, text } = dictionary;
    for (const key of text.matchAll(/\/(?:Filter|F|Decode|D|BitsPerComponent|BPC)\b/g)) {
      copy[from + key.index + 1] = 0x58;
    }
    if (markHeight && isSure && width * height > MAX_IMAGE_PIXELS && width >= 100 && height >= 100) {
      for (const [pattern, size] of [[WIDTHS, MARK_WIDTH], [HEIGHTS, markHeight]] as const) {
        const [{ index, 0: match, 1: stated }] = [...text.matchAll(pattern)] as [RegExpExecArray];
        copy.set(new TextEncoder().encode(String(size).padStart(stated!.length, "0")), from + index + match.length - stated!.length);
      }
    }
  }
  return copy;
}

/**
 * What pdf.js can't read of a page's images, known without decoding any: together they take too much, or one is over
 * the cap. The budget comes first: an oversize image is only dropped, but a page over budget must not be decoded at all.
 */
async function pageImageLimit(
  undecodable: PdfDocument,
  number: number,
  ops: PageOps,
  markHeight: number | undefined,
  bytesOf: (sizes: Size[]) => number,
  budget: number,
): Promise<"over budget" | "oversize" | number> {
  const page = await undecodable.getPage(number);
  try {
    const images = [...(await decodedImages(page, ops)).values()];
    const isMarked = ({ width, height }: Size) => width === MARK_WIDTH && height === markHeight;
    const needed = bytesOf(images.filter((image) => !isMarked(image)));
    if (!fitsBudget(needed, budget)) {
      return "over budget";
    }
    return images.some(isMarked) ? "oversize" : needed;
  } finally {
    page.cleanup();
  }
}

/**
 * The text layer of every page. Pages without one (under 20 visible characters) are read from
 * their largest picture, whole or in pieces, by the vision model and the transcription is added to whatever text the
 * page has. A stamp page is one with under 200 that is mostly a picture and whose words, digits and spaces aside, are on
 * 3 or more such pages (or are none, like a bare page number): it's treated as a page with no text in everything below.
 * Other such pages with 20 or more are read too while that stays within `limits.scannedPages`, and nothing about their
 * pictures refuses the file. More than `limits.scannedPages` pages with no text that paint an image (a long scan) is
 * refused before any model call, rather than half indexed, and blank pages don't count. Without the model nothing is read
 * from images.
 * The file's size once unpacked, its page count and its images' sizes are checked before anything is decoded
 * (pdf-limits.ts). pdf.js decodes no image over MAX_IMAGE_PIXELS (it drops it without a word), and a page whose images
 * take more memory than there is isn't decoded. A page with no text that loses its image
 * this way fails the file as IMAGE_TOO_LARGE, or PAGE_TOO_HEAVY when they're too much together, before any model call. A page with a few characters (a captioned photo
 * slide) keeps them instead, and a file left with no text at all that holds an oversize image fails the same way.
 * A page with no text whose scan can't be decoded fails the file as PAGE_UNREADABLE: text from the other pages alone
 * would pass for the whole document. With `limits.everyPicture` a page with a few characters is held to the same: its
 * picture counts, and is read or fails the file.
 * The file is held once while its images are decoded, so `bytes` is handed over and empty afterwards.
 */
async function extractPdfText(bytes: Uint8Array, ai: WorkersAiRunner | null, limits: ReadLimits): Promise<string> {
  const maxPicturesRead = PICTURES_PER_PAGE * limits.scannedPages;
  const mod = (await import("unpdf")) as unknown as Partial<Unpdf>;
  if (
    typeof mod.getDocumentProxy !== "function" ||
    typeof mod.extractText !== "function" ||
    typeof mod.getResolvedPDFJS !== "function"
  ) {
    throw new UploadFailure("INTERNAL", "the PDF reader is missing");
  }
  const { getDocumentProxy, extractText, getResolvedPDFJS } = mod as Unpdf;
  const inline = await checkDecodedSize(bytes);
  const open = async (file: Uint8Array): Promise<PdfDocument> => {
    try {
      return await getDocumentProxy(file, { maxImageSize: MAX_IMAGE_PIXELS });
    } catch (error) {
      throw new UploadFailure("CORRUPT_FILE", error);
    }
  };
  let pages: string[];
  const typed = await open(new Uint8Array(bytes));
  try {
    if (typed.numPages > MAX_PDF_PAGES) {
      throw new UploadFailure("TEXT_TOO_LARGE");
    }
    pages = (await extractText(typed, { mergePages: false })).text;
  } catch (error) {
    throw error instanceof UploadFailure ? error : new UploadFailure("CORRUPT_FILE", error);
  } finally {
    await typed.destroy();
  }
  const visible = (text: string) => text.replace(/\s/g, "").length;
  const short = pages.flatMap((text, index) => (visible(text) < MIN_OWN_TEXT_CHARS ? [index] : []));
  if (!ai || short.length === 0) {
    return pages.join("\n\n");
  }
  const { OPS } = await getResolvedPDFJS();
  const onPage = async <T,>(read: () => Promise<T>): Promise<T> => {
    try {
      return await read();
    } catch (error) {
      throw error instanceof UploadFailure ? error : new UploadFailure("CORRUPT_FILE", error);
    }
  };
  /**
   * Reads a copy whose image objects can be placed but not decoded, which is what takes a page's time and memory. Images
   * drawn inline in the page aren't objects, so those are decoded here too.
   */
  const onUndecodable = <T,>(mark: number | undefined, read: (doc: PdfDocument) => Promise<T>): Promise<T> =>
    onPage(async () => {
      const undecodable = await open(undecodableCopy(bytes, mark));
      try {
        return await read(undecodable);
      } finally {
        await undecodable.destroy();
      }
    });
  // Which page draws an inline image isn't known here, so a page's worth of them past the budget fails the file.
  const budget = Math.min(imageBudget(bytes.byteLength), limits.pictureBytes);
  if (!fitsBudget(inline.mostBytes, budget)) {
    throw new UploadFailure("PAGE_TOO_HEAVY");
  }
  // A picture keeps its mask, which says what's see-through, unless its page would go over the budget with it.
  const { takes, masked, masks, unsized } = await checkImageSizes(bytes);
  dropMasks(bytes, masks);
  // One whose size isn't in the file's plain bytes counts as an 8-bit image in four colours. Any picture may be one of those,
  // also when another has the same size, so then it counts as the one that takes most.
  const takesOf = (size: Size) => mostOf([masked.get(sizeKey(size)) ?? takes.get(sizeKey(size)) ?? AS_FOUR_COLOURS(size.width * size.height), ...unsized.map((at) => at(size.width * size.height))]);
  const bytesOf = (sizes: Size[]) => pageBytes(sizes.map((size) => ({ ...size, ...takesOf(size) })));
  const { hasOversize, hasUnsized, sizes, markHeight } = measureImages(bytes);
  // pdf.js leaves an oversize image out of its page without a word. One drawn inline, or whose size isn't in
  // the file's plain bytes, can't be placed, so a page with nothing on it may have lost it.
  const mayLoseImage = inline.hasOversize || hasUnsized;
  /** Pages with a few words that are mostly a picture. With `everyPicture` every short page is read anyway, so none are told apart. */
  const pictured: number[] = [];
  const captioned = limits.everyPicture ? [] : short.filter((index) => visible(pages[index]!) > 0);
  if (captioned.length > 0) {
    const isMarked = ({ width, height }: Size) => width === MARK_WIDTH && height === markHeight;
    await onUndecodable(markHeight, async (undecodable) => {
      for (const index of captioned) {
        if (((await pictureShare(undecodable, index + 1, OPS, isMarked)) ?? 0) >= MIN_PICTURE_SHARE) pictured.push(index);
      }
    });
  }
  const words = (index: number) => pages[index]!.replace(/[\d\s]/g, "");
  const times = new Map<string, number>();
  for (const index of pictured) times.set(words(index), (times.get(words(index)) ?? 0) + 1);
  const stamps = new Set(pictured.filter((index) => words(index) === "" || times.get(words(index))! >= STAMP_REPEATS));
  /** Whether the file can't do without a page's pictures. */
  const needsPictures = (index: number) => limits.everyPicture || visible(pages[index]!) === 0 || stamps.has(index);
  const own = short.filter((index) => needsPictures(index) || visible(pages[index]!) < MIN_PAGE_CHARS);
  /** Read only to add to their words, which stand whatever becomes of the reading. */
  let extra = new Set(pictured.filter((index) => !own.includes(index)));
  if (own.length + extra.size > limits.scannedPages) extra = new Set();
  const blank = [...own, ...extra].sort((a, b) => a - b);
  if (blank.length === 0) {
    return pages.join("\n\n");
  }
  let readable = blank;
  /** What each page's images take. The file's together, for a file that has room for all of them. */
  const needs = new Map<number, number>();
  const all = bytesOf(sizes);
  /** What a page's images take, their masks left out when they're too much with them. */
  const neededOf = (images: Size[]) => {
    if (!fitsBudget(bytesOf(images), budget)) images.forEach((image) => masked.delete(sizeKey(image)));
    return bytesOf(images);
  };
  // Only a file that could hold such a page is opened a second time; most never are.
  if (hasOversize || hasUnsized || !fitsBudget(all, budget)) {
    readable = await onUndecodable(markHeight, async (undecodable) => {
      const kept: number[] = [];
      for (const index of blank) {
        const limit = await pageImageLimit(undecodable, index + 1, OPS, markHeight, neededOf, budget);
        if (typeof limit === "string" && needsPictures(index)) {
          throw new UploadFailure(limit === "over budget" ? "PAGE_TOO_HEAVY" : "IMAGE_TOO_LARGE");
        }
        if (limit === "over budget") continue;
        kept.push(index);
        if (typeof limit === "number") needs.set(index, limit);
      }
      return kept;
    });
  }
  dropMasks(bytes, masks.filter(({ size }) => masked.has(size)));
  let toRead = readable;
  if (blank.length > limits.scannedPages) {
    // Photo slides keep a title on each page; scanned pages carry no text at all, or a stamp. Past the cap only
    // those are read, and too many of those that paint an image (a long scan, even behind a typed cover sheet)
    // is refused rather than half indexed. Blank filler pages carry nothing to read.
    const scans: number[] = [];
    await onUndecodable(undefined, async (undecodable) => {
      for (const index of blank.filter(needsPictures)) {
        if (await paintsImage(undecodable, index + 1, OPS, limits.everyPicture)) scans.push(index);
        else if (mayLoseImage) throw new UploadFailure("IMAGE_TOO_LARGE");
        if (scans.length > limits.scannedPages) {
          throw new UploadFailure("TOO_MANY_PAGES");
        }
      }
    });
    toRead = scans;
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
      const [empty, captioned] = [toRead.filter(needsPictures), toRead.filter((index) => !needsPictures(index))];
      const roomLeft = async (join: GridJoin) => {
        let room = maxPicturesRead;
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
  let sending = 0;
  /** Waits until no more than one picture is with the model, and what's sent leaves room for this much. */
  const roomFor = async (needed: number) => {
    while (calls.size > 0 && (calls.size >= MAX_VISION_CALLS || sending + needed > budget)) await Promise.race(calls);
  };
  const pdf = toRead.length > 0 ? await open(bytes) : null;
  try {
    for (const index of toRead) {
      await roomFor(needs.get(index) ?? all);
      if (failures.length > 0) throw failures[0];
      const scans = await onPage(async () => {
        try {
          return await pageScans(pdf!, index + 1, OPS, gridJoin());
        } finally {
          // pdf.js keeps a picture that more than one page draws for as long as the file is open.
          await pdf!.cleanup();
        }
      }).catch((error: unknown) => {
        if (extra.has(index) && error instanceof UploadFailure) return "unreadable" as const;
        throw error;
      });
      const isEmpty = needsPictures(index);
      if (isEmpty && scans.length === 0 && mayLoseImage) {
        throw new UploadFailure("IMAGE_TOO_LARGE");
      }
      if (typeof scans === "string" || picturesRead + scans.length > maxPicturesRead) {
        if (isEmpty) throw new UploadFailure(scans === "too large" ? "PAGE_TOO_HEAVY" : "PAGE_UNREADABLE");
        continue;
      }
      picturesRead += scans.length;
      const read: string[] = [];
      transcribed.set(index, read);
      for (let at = 0; scans.length > 0; at += 1) {
        await roomFor(pageBytes(scans.flat(2).map(({ data, width, height }) => ({ width, height, kept: data.byteLength, most: data.byteLength, left: data.byteLength }))));
        // Taken off the page, so its pixels are freed once it's encoded, not once the page is read.
        const png = await encodePng(scans.shift()!);
        if (failures.length > 0) throw failures[0];
        const sent = SENT_COPIES * png.byteLength;
        sending += sent;
        const call: Promise<void> = readImageText(ai, "image/png", png)
          .then((text) => void (read[at] = text), (error: unknown) => {
            // A reply that was cut off leaves such a page its words.
            if (!(extra.has(index) && error instanceof UploadFailure)) failures.push(error);
          })
          .finally(() => {
            sending -= sent;
            calls.delete(call);
          });
        calls.add(call);
      }
    }
  } finally {
    // A file that fails still waits for the call beside the one that did: none goes on after the step ended.
    await Promise.all(calls);
    await pdf?.destroy();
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
    throw new UploadFailure("INTERNAL", "the vision model is missing");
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
  limits: ReadLimits = UPLOAD_LIMITS,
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
    raw = await extractPdfText(bytes, ai, limits);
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
  if (text.length > limits.textChars || new TextEncoder().encode(text).byteLength > MAX_EXTRACTED_TEXT_BYTES) {
    throw new UploadFailure("TEXT_TOO_LARGE");
  }
  // A heading in a PDF's or a picture's text is mostly the model's, which writes one on one reading and not the next.
  const isTitledByName = extension === "pdf" || extension === "png" || extension === "jpg" || extension === "jpeg" || extension === "webp";
  return { text, title: titleFor(fileName, isTitledByName ? "" : text) };
}
