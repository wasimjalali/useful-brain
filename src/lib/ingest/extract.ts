import type { WorkersAiRunner } from "../embeddings/workers-ai-embed";
import { extractDocxText, MAX_EXTRACTED_TEXT_BYTES } from "./docx";
import { UploadFailure } from "./error-codes";
import { csvRecords, extractXlsxText } from "./tabular";
import { checkDecodedSize, MAX_PDF_PAGES } from "./pdf-limits";
import { decodedImages, pageScans, paintedImages, paintsImage, pictureCount, type GridJoin, type PageOps, type PdfDocument } from "./pdf-pages";
import { decodeBytes, isOversize, isUnsized, MAX_IMAGE_PIXELS, pdfPictures, pictureBudget, tagPictures, type PdfPicture, type PictureTags, type StrayPicture } from "./pdf-pictures";
import { fileExtension, MAX_UPLOAD_BYTES } from "./upload-validation";
import { encodePng, readImageText, sniffImage, type Picture, type Pixels } from "./vision";

export type ExtractedUpload = { text: string; title: string };

/** A page with fewer visible characters than this has no usable text layer and is read from its image. */
const MIN_PAGE_CHARS = 20;
/** Scanned pages read per PDF. About 5-15 s each keeps a file well inside the 10-minute step. */
export const MAX_SCANNED_PAGES = 20;
/** Pictures read per PDF: a scan and two photos on each page. A scanned page is one, also when it's cut into strips or tiles. */
const MAX_PICTURES_READ = 3 * MAX_SCANNED_PAGES;
/** Vision calls at once per PDF. At 15 s a picture the most one file may hold take 7.5 of the step's 10 minutes. */
const MAX_VISION_CALLS = 2;
/** What a picture takes while it's sent, over its own bytes: those, and its text form in the message and in the request. */
const SENT_COPIES = 4;
/** Images over this fail with IMAGE_TOO_LARGE. The model downsizes anything larger itself, so detail isn't lost. */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
type Unpdf = {
  getDocumentProxy(data: Uint8Array, options: { maxImageSize: number }): Promise<PdfDocument>;
  extractText(pdf: PdfDocument, options: { mergePages: false }): Promise<{ text: string[] }>;
  getResolvedPDFJS(): Promise<{ OPS: PageOps }>;
};

/** What pictures take as pixels. A grid's blanks share their bytes. */
const decodedBytes = (pictures: Picture<Pixels>[]) => [...new Set(pictures.flat(2).map(({ data }) => data.buffer))].reduce((total, { byteLength }) => total + byteLength, 0);

/**
 * A copy of the file whose images pdf.js can place on a page but not decode: each image dictionary loses its `/Filter`,
 * `/Decode` and `/BitsPerComponent` keys, or their short forms (one letter changes, so no offset moves). A tagged image is
 * given its tag as its size, also so that one over the cap is placed: pdf.js leaves those out of the page without a word.
 */
function undecodableCopy(bytes: Uint8Array, pictures: PdfPicture[], tags: PictureTags): Uint8Array {
  const copy = new Uint8Array(bytes);
  for (const picture of pictures) {
    const { dictionary } = picture.stream;
    if (!dictionary) continue;
    for (const key of dictionary.text.matchAll(/\/(?:Filter|F|Decode|D|BitsPerComponent|BPC)\b/g)) {
      copy[dictionary.from + key.index + 1] = 0x58;
    }
    for (const [index, size] of tags.get(picture)?.entries() ?? []) {
      const { at, length } = picture.places![index]!;
      copy.set(new TextEncoder().encode(String(size).padStart(length, "0")), at);
    }
  }
  return copy;
}

/**
 * The text layer of every page. Pages without one (under 20 visible characters) are read from
 * their largest picture, whole or in pieces, by the vision model and the transcription is added to whatever text the
 * page has. More than 20 such pages: a PDF with text elsewhere (a slide deck of photos) keeps its
 * text layer alone; more than 20 pages that paint an image with no text at all (a long scan) is refused
 * before any model call, and blank pages don't count. Without the model nothing is read from images.
 * The file's size once unpacked and its page count are checked before anything is decoded (pdf-limits.ts). pdf.js decodes
 * no image over MAX_IMAGE_PIXELS (it drops it without a word), and a page whose images take more than a Worker has room
 * for, each with its mask, isn't decoded (pdf-pictures.ts). A page with no text that loses its image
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
  const pictures = pdfPictures(bytes);
  /**
   * Reads a copy whose image objects can be placed but not decoded, which is what takes a page's time and memory. Images
   * drawn inline in the page aren't objects, so those are decoded here too.
   */
  const onUndecodable = <T,>(tags: PictureTags, read: (doc: PdfDocument) => Promise<T>): Promise<T> =>
    onPage(async () => {
      const undecodable = await getDocumentProxy(undecodableCopy(bytes, pictures, tags), { maxImageSize: MAX_IMAGE_PIXELS });
      try {
        return await read(undecodable);
      } finally {
        await undecodable.destroy();
      }
    });
  const budget = pictureBudget(bytes.byteLength);
  // Which page draws an inline image isn't known here, so a page's worth of them past the budget fails the file.
  if (inline.mostBytes > budget) {
    throw new UploadFailure("IMAGE_TOO_LARGE");
  }
  const hasOversize = pictures.some(isOversize);
  // pdf.js leaves an oversize image out of its page without a word. One drawn inline, or whose size isn't in
  // the file's plain bytes, can't be placed, so a page with nothing on it may have lost it.
  const mayLoseImage = inline.hasOversize || pictures.some(isUnsized);
  const tags = tagPictures(pictures, inline.sizes);
  const tagged = new Map<string, PdfPicture[]>();
  for (const [picture, tag] of tags) tagged.set(tag.join(" "), [...(tagged.get(tag.join(" ")) ?? []), picture]);
  const onTag = ({ width, height }: StrayPicture) => tagged.get(`${width} ${height}`) ?? [];
  // One without a tag, whose size isn't in the file's plain bytes, may have a mask that can't be counted.
  const hidesMask = pictures.some((picture) => !tags.has(picture) && picture.mask !== "none");
  const mayBeMasked = (image: PdfPicture | StrayPicture) => hidesMask && !("mask" in image) && !inline.sizes.has(`${image.width} ${image.height}`);
  // Photo slides keep a title on each page; scanned pages carry no text at all. Past the cap only
  // pages with no text are read, and too many of those that paint an image (a long scan, even behind
  // a typed cover sheet) is refused rather than half indexed. Blank filler pages carry nothing to read.
  const isLong = blank.length > MAX_SCANNED_PAGES;
  let toRead: number[] = [];
  /** What each page's pictures take to decode. */
  const needs = new Map<number, number>();
  await onUndecodable(tags, async (undecodable) => {
    let scans = 0;
    for (const index of blank) {
      const isEmpty = visible(pages[index]!) === 0;
      if (isLong && !isEmpty) continue;
      const page = await undecodable.getPage(index + 1);
      try {
        if (isLong) {
          const painted = (await paintedImages(page, OPS)).map((image) => {
            const { width, height } = onTag(image)[0] ?? image;
            return { ...image, width, height };
          });
          if (paintsImage(painted)) scans += 1;
          else if (mayLoseImage) throw new UploadFailure("IMAGE_TOO_LARGE");
          else continue;
          if (scans > MAX_SCANNED_PAGES) throw new UploadFailure("TOO_MANY_PAGES");
        }
        // What pdf.js can't read of the page's images, known without decoding any: one is over the cap, or together they
        // take too much. An oversize image is only dropped, but a page that takes too much must not be decoded at all.
        const images = [...(await decodedImages(page, OPS)).values()].flatMap<PdfPicture | StrayPicture>((image) => (onTag(image).length > 0 ? onTag(image) : [image]));
        const [oversize, decoded] = [images.filter(isOversize), images.filter((image) => !isOversize(image))];
        const needed = decoded.some(mayBeMasked) ? Infinity : await decodeBytes(decoded);
        if (isEmpty && (needed > budget || oversize.length > 0)) {
          throw new UploadFailure("IMAGE_TOO_LARGE");
        }
        if (needed > budget) continue;
        needs.set(index, needed);
        toRead.push(index);
      } finally {
        page.cleanup();
      }
    }
  });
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
    await onUndecodable(new Map(), async (undecodable) => {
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
  let sending = 0;
  /** Waits until no more than one picture is with the model, and what's sent leaves room for this much. */
  const roomFor = async (needed: number) => {
    while (calls.size > 0 && (calls.size >= MAX_VISION_CALLS || sending + needed > budget)) await Promise.race(calls);
  };
  try {
    for (const index of toRead) {
      await roomFor(needs.get(index)!);
      if (failures.length > 0) throw failures[0];
      const scans = await onPage(async (doc) => {
        try {
          return await pageScans(doc, index + 1, OPS, gridJoin());
        } finally {
          // pdf.js keeps a picture that more than one page draws for as long as the file is open.
          await doc.cleanup();
        }
      });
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
        await roomFor(decodedBytes(scans));
        // Taken off the page, so its pixels are freed once it's encoded, not once the page is read.
        const png = await encodePng(scans.shift()!);
        if (failures.length > 0) throw failures[0];
        const sent = SENT_COPIES * png.byteLength;
        sending += sent;
        const call: Promise<void> = readImageText(ai, "image/png", png)
          .then((text) => void (read[at] = text), (error: unknown) => void failures.push(error))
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
