import type { WorkersAiRunner } from "../embeddings/workers-ai-embed";
import { extractDocxText, MAX_EXTRACTED_TEXT_BYTES } from "./docx";
import { UploadFailure } from "./error-codes";
import { extractXlsxText, parseCsv, recordsText } from "./tabular";
import { fileExtension, MAX_UPLOAD_BYTES } from "./upload-validation";
import { encodePng, readImageText, sniffImage, type Pixels } from "./vision";

export type ExtractedUpload = { text: string; title: string };

/** A page with fewer visible characters than this has no usable text layer and is read from its image. */
const MIN_PAGE_CHARS = 20;
/** Scanned pages read per PDF. About 5-15 s each keeps a file well inside the 10-minute step. */
export const MAX_SCANNED_PAGES = 20;
/** Smaller embedded images are logos and rules, not scanned pages. */
const MIN_SCAN_PIXELS = 200 * 200;

type Unpdf = {
  getDocumentProxy(data: Uint8Array): Promise<unknown>;
  extractText(pdf: unknown, options: { mergePages: false }): Promise<{ text: string[] }>;
  extractImages(pdf: unknown, page: number): Promise<Pixels[]>;
};

/**
 * The text layer of every page. A page without one is read from its largest image by the vision
 * model, so scanned PDFs index too; without the model such pages stay empty.
 */
async function extractPdfText(bytes: Uint8Array, ai: WorkersAiRunner | null): Promise<string> {
  const mod = (await import("unpdf")) as unknown as Partial<Unpdf>;
  if (typeof mod.getDocumentProxy !== "function" || typeof mod.extractText !== "function" || typeof mod.extractImages !== "function") {
    throw new UploadFailure("INTERNAL");
  }
  const { getDocumentProxy, extractText, extractImages } = mod as Unpdf;
  let pdf: unknown;
  let pages: string[];
  try {
    pdf = await getDocumentProxy(new Uint8Array(bytes));
    pages = (await extractText(pdf, { mergePages: false })).text;
  } catch {
    throw new UploadFailure("CORRUPT_FILE");
  }
  if (!ai) {
    return pages.join("\n\n");
  }
  let scanned = 0;
  for (let index = 0; index < pages.length; index += 1) {
    if (pages[index]!.replace(/\s/g, "").length >= MIN_PAGE_CHARS) {
      continue;
    }
    let images: Pixels[];
    try {
      images = await extractImages(pdf, index + 1);
    } catch {
      throw new UploadFailure("CORRUPT_FILE");
    }
    const page = images
      .filter((image) => image.width * image.height >= MIN_SCAN_PIXELS)
      .sort((a, b) => b.width * b.height - a.width * a.height)[0];
    if (!page) {
      continue;
    }
    scanned += 1;
    if (scanned > MAX_SCANNED_PAGES) {
      throw new UploadFailure("TOO_MANY_PAGES");
    }
    pages[index] = await readImageText(ai, "image/png", await encodePng(page));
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
    raw = await extractXlsxText(bytes);
  } else if (extension === "csv") {
    raw = recordsText(parseCsv(decodeUtf8(bytes).replace(/^\uFEFF/, "")));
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
