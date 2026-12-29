import { Buffer } from "node:buffer";
import { createInflate, constants } from "node:zlib";

import { UploadFailure } from "./error-codes";

/** The largest image pdf.js will decode: a 300 dpi A4 or Letter scan is about 8.7 million pixels, a standard phone photo (4032 x 3024) 12.19. */
export const MAX_IMAGE_PIXELS = 12_200_000;
/** The most a page's images may add up to: decoded at 3 to 4 bytes a pixel, 24.4 million is 73 to 98 MB of a 128 MB Worker. */
export const MAX_PAGE_PIXELS = 2 * MAX_IMAGE_PIXELS;
/** The text of one document is at most 1 MB, so a longer file is pages of next to nothing. */
export const MAX_PDF_PAGES = 2_000;
/** One page's drawing or one font, unpacked. pdf.js holds it whole. */
const MAX_STREAM_BYTES = 32 * 1024 * 1024;
/** Everything but images, unpacked. */
export const MAX_DECODED_BYTES = 128 * 1024 * 1024;
/** All images, unpacked. They're held one page at a time, so this bounds time, not memory. */
const MAX_DECODED_IMAGE_BYTES = 2 * 1024 * 1024 * 1024;
/** What a pixel can take at most, 4 channels of 16 bits, and what an image can take over that (a filter byte per row). */
const MAX_PIXEL_BYTES = 8;
const IMAGE_SLACK_BYTES = 64 * 1024;

const WINDOW = 1_024;
export const WIDTH = /\/Width\s+(\d+)\b(?!\s+\d+\s+R\b)/;
export const HEIGHT = /\/Height\s+(\d+)\b(?!\s+\d+\s+R\b)/;

type PdfStream = {
  /** Its dictionary, as text, one character per byte, and where that starts in the file. */
  dictionary: string;
  from: number;
  /** Where its data starts. */
  data: number;
};

/** Every stream in the file, found by its keyword: nothing is parsed or decoded. */
function* pdfStreams(file: Buffer): Generator<PdfStream> {
  for (let at = file.indexOf("stream"); at >= 0; at = file.indexOf("stream", at + 6)) {
    const [next, afterNext] = [file[at + 6], file[at + 7]];
    if ((next !== 0x0a && next !== 0x0d) || file.toString("latin1", Math.max(0, at - 3), at) === "end") {
      continue;
    }
    const windowStart = Math.max(0, at - WINDOW);
    const before = file.toString("latin1", windowStart, at);
    const start = Math.max(0, before.lastIndexOf("obj"));
    yield { dictionary: before.slice(start), from: windowStart + start, data: at + (next === 0x0d && afterNext === 0x0a ? 8 : 7) };
  }
}

/** The size a JPEG or JPEG 2000 gives itself, which is what a decoder makes room for whatever the PDF says. 0 for any other image. */
function ownPixels(file: Buffer, { dictionary, data }: PdfStream): number {
  const head = file.subarray(data, data + WINDOW);
  if (/\/DCT/.test(dictionary)) {
    const start = head.indexOf(Uint8Array.of(0xff, 0xd8));
    for (let at = data + start + 2; start >= 0 && at + 9 < file.length && file[at] === 0xff; ) {
      const marker = file[at + 1]!;
      if (marker >= 0xc0 && marker <= 0xc2) {
        return file.readUInt16BE(at + 5) * file.readUInt16BE(at + 7);
      }
      at += marker === 0xff ? 1 : 2 + file.readUInt16BE(at + 2);
    }
  } else if (/\/JPX/.test(dictionary)) {
    const start = head.indexOf(Uint8Array.of(0xff, 0x4f, 0xff, 0x51));
    const size = data + start + 8;
    if (start >= 0 && size + 16 <= file.length) {
      const [right, bottom, left, top] = [0, 4, 8, 12].map((offset) => file.readUInt32BE(size + offset)) as [number, number, number, number];
      return Math.max(0, right - left) * Math.max(0, bottom - top);
    }
  }
  return 0;
}

export type ImageDictionary = PdfStream & {
  /** 0 when the file doesn't state it directly. */
  width: number;
  height: number;
};

const bufferOf = (bytes: Uint8Array) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const isImage = ({ dictionary }: PdfStream) => /\/Subtype\s*\/Image(?!\w)/.test(dictionary);

/**
 * Every image's dictionary, from the file's bytes alone. An image is a stream, and a stream never sits inside an object
 * stream, so every image's dictionary is in the plain bytes. Nothing is decoded.
 */
export function* imageDictionaries(bytes: Uint8Array): Generator<ImageDictionary> {
  for (const stream of pdfStreams(bufferOf(bytes))) {
    if (isImage(stream)) {
      yield {
        ...stream,
        width: Number(WIDTH.exec(stream.dictionary)?.[1] ?? 0),
        height: Number(HEIGHT.exec(stream.dictionary)?.[1] ?? 0),
      };
    }
  }
}

/** Unpacks a deflated stream piece by piece and keeps nothing. Past `limit` the file is refused. Returns its size. */
async function unpackedSize(file: Buffer, data: number, limit: number, onPiece?: (piece: Buffer) => void): Promise<number> {
  const inflate = createInflate({ finishFlush: constants.Z_SYNC_FLUSH, chunkSize: 64 * 1024 });
  // It ends where its own data does, wherever the file says that is.
  inflate.end(file.subarray(data));
  let size = 0;
  try {
    for await (const piece of inflate as AsyncIterable<Buffer>) {
      size += piece.length;
      if (size > limit) {
        throw new UploadFailure("ARCHIVE_TOO_LARGE");
      }
      onPiece?.(piece);
    }
  } catch (error) {
    // Damaged data ends the stream there, as it does for pdf.js, which then reads the file or refuses it.
    if (error instanceof UploadFailure) throw error;
  }
  return size;
}

const isDeflated = (file: Buffer, data: number) =>
  data + 1 < file.length && (file[data]! & 0x0f) === 8 && file.readUInt16BE(data) % 31 === 0;

const INLINE_IMAGE = /\bBI\s([^]{0,400}?)\bID\s/g;
const INLINE_WIDTH = /\/W(?:idth)?\s+(\d+)/;
const INLINE_HEIGHT = /\/H(?:eight)?\s+(\d+)/;
/** Longer than an inline image's dictionary, so one cut between two pieces is still seen whole. */
const OVERLAP = 512;

export type InlineImages = {
  /** One is over the cap, so pdf.js leaves it out of its page without a word. */
  hasOversize: boolean;
  /** The most pixels one stream draws inline. */
  mostPixels: number;
};

/**
 * Refuses a PDF that unpacks to more than a Worker can hold, before pdf.js opens it, and returns what its pages draw
 * inline: those images have no dictionary of their own in the file's bytes.
 */
export async function checkDecodedSize(bytes: Uint8Array): Promise<InlineImages> {
  const file = bufferOf(bytes);
  const inline: InlineImages = { hasOversize: false, mostPixels: 0 };
  let total = 0;
  for (const stream of pdfStreams(file)) {
    if (isImage(stream)) {
      continue;
    }
    let tail = "";
    let pixels = 0;
    const findInline = (piece: Buffer) => {
      const text = tail + piece.toString("latin1");
      let read = Math.max(0, text.length - OVERLAP);
      for (const match of text.matchAll(INLINE_IMAGE)) {
        const size = Number(INLINE_WIDTH.exec(match[1]!)?.[1] ?? 0) * Number(INLINE_HEIGHT.exec(match[1]!)?.[1] ?? 0);
        inline.hasOversize ||= size > MAX_IMAGE_PIXELS;
        pixels += size > MAX_IMAGE_PIXELS ? 0 : size;
        read = Math.max(read, match.index + match[0].length);
      }
      tail = text.slice(read);
    };
    if (isDeflated(file, stream.data)) {
      total += await unpackedSize(file, stream.data, Math.min(MAX_STREAM_BYTES, MAX_DECODED_BYTES - total), findInline);
    } else {
      const end = file.indexOf("endstream", stream.data);
      findInline(file.subarray(stream.data, end < 0 ? file.length : end));
    }
    inline.mostPixels = Math.max(inline.mostPixels, pixels);
  }
  return inline;
}

/**
 * Refuses a PDF whose images are more than their dictionaries say, before one is decoded: a picture larger than its
 * dictionary's size, or data that unpacks to more than that size can hold. An image over the cap by its dictionary is
 * never decoded, so it's left to the caller, unless it's another one's mask, which pdf.js decodes at any size.
 */
export async function checkImageSizes(bytes: Uint8Array): Promise<void> {
  const file = bufferOf(bytes);
  const images = [...imageDictionaries(bytes)];
  const masks = new Set(images.flatMap(({ dictionary }) => [...dictionary.matchAll(/\/S?Mask\s+(\d+)\s+\d+\s+R\b/g)].map((match) => match[1]!)));
  let total = 0;
  for (const image of images) {
    const { data, from } = image;
    const pixels = image.width * image.height;
    if (pixels > MAX_IMAGE_PIXELS) {
      const id = /(\d+)\s+\d+\s*$/.exec(file.toString("latin1", Math.max(0, from - 24), from))?.[1];
      if (id && masks.has(id)) {
        throw new UploadFailure("IMAGE_TOO_LARGE");
      }
      continue;
    }
    if (isDeflated(file, data)) {
      const limit = (pixels || MAX_IMAGE_PIXELS) * MAX_PIXEL_BYTES + IMAGE_SLACK_BYTES;
      total += await unpackedSize(file, data, Math.min(limit, MAX_DECODED_IMAGE_BYTES - total));
    } else if (ownPixels(file, image) > MAX_IMAGE_PIXELS) {
      throw new UploadFailure("IMAGE_TOO_LARGE");
    }
  }
}
