import { Buffer } from "node:buffer";
import { constants, createInflate } from "node:zlib";

import { UploadFailure } from "./error-codes";

/**
 * Checks on a PDF's size before pdf.js decodes it, from the file's bytes alone. They're best effort, against accidents and
 * plainly oversize files: what they can't measure they let through, so a normal PDF is never refused for how it's written.
 */

/** The largest image pdf.js will decode: a 300 dpi A4 or Letter scan is about 8.7 million pixels, a standard phone photo (4032 x 3024) 12.19. */
export const MAX_IMAGE_PIXELS = 12_200_000;
/** The most a page's images may add up to: decoded at 3 to 4 bytes a pixel, 24.4 million is 73 to 98 MB of a 128 MB Worker. */
export const MAX_PAGE_PIXELS = 2 * MAX_IMAGE_PIXELS;
/** A 1-bit mask takes a byte a pixel at most, and compact scans keep theirs at 600 dpi: 42.8 million pixels for Legal. */
const MAX_BIT_MASK_PIXELS = 43_000_000;
/** The text of one document is at most 1 MB, so a longer file is pages of next to nothing. */
export const MAX_PDF_PAGES = 2_000;
/** One page's drawing or one font, unpacked. pdf.js holds it whole. */
const MAX_STREAM_BYTES = 32 * 1024 * 1024;
/** Everything but images, unpacked. */
const MAX_DECODED_BYTES = 128 * 1024 * 1024;
/** Images are held one page at a time, so they have no total. Past this much, the rest go unmeasured to save time. */
const MAX_MEASURED_IMAGE_BYTES = 2 * 1024 * 1024 * 1024;
/** What a pixel can take at most, 4 channels of 16 bits, and what an image can take over that (a filter byte per row). */
const MAX_PIXEL_BYTES = 8;
const IMAGE_SLACK_BYTES = 64 * 1024;
/** Longer than any dictionary, also one with a palette written into it. */
const MAX_DICTIONARY_BYTES = 64 * 1024;

/** The size an image's dictionary gives: a number, or a reference to one ("9 0 R"). */
export const WIDTH = /\/Width\s+(\d+\s+\d+\s+R\b|\d+\b)/;
export const HEIGHT = /\/Height\s+(\d+\s+\d+\s+R\b|\d+\b)/;

type Dictionary = {
  /** Its object's number. */
  id: string;
  /** Its text, one character per byte, and where that starts in the file. */
  text: string;
  from: number;
};
/** `dictionary` is null when it can't be found. `data` is empty for a stream that starts inside another one's data. */
type PdfStream = { dictionary: Dictionary | null; data: Buffer };

/** Where the dictionary at the start of `text` ends, or -1. Strings, which may hold any byte, and comments are skipped. */
function dictionaryEnd(text: string): number {
  let depth = 0;
  let parens = 0;
  let isComment = false;
  for (const { 0: token, index } of text.matchAll(/\\[^]|[()%\r\n]|<<|>>|<[\da-fA-F\s]*>?/g)) {
    if (isComment) isComment = !/[\r\n]/.test(token);
    else if (token === "(") parens += 1;
    else if (token === ")") parens -= 1;
    else if (parens > 0) continue;
    else if (token === "%") isComment = true;
    else if (token === "<<") depth += 1;
    else if (token === ">>" && --depth === 0) return index + 2;
  }
  return -1;
}

/** The dictionary that ends at `end`, read forward from the start of its object, which is after `after`. */
function dictionaryBefore(file: Buffer, end: number, after: number): Dictionary | null {
  const start = Math.max(after, end - MAX_DICTIONARY_BYTES);
  const before = file.toString("latin1", start, end);
  // The nearest "1 0 obj" is almost always the one. A string that holds such text doesn't read as a whole dictionary.
  const objects = [...before.matchAll(/(\d{1,10})\s{1,9}\d{1,5}\s{1,9}obj(?:\s|%[^\r\n]*[\r\n])*(?=<<)/g)].slice(-4).reverse();
  for (const { 0: head, 1: id, index } of objects) {
    const text = before.slice(index + head.length);
    if (dictionaryEnd(text) === text.length) {
      return { id: id!, text, from: start + index + head.length };
    }
  }
  return null;
}

const isSpace = (byte: number | undefined) => byte === 0x20 || (byte !== undefined && byte >= 0x09 && byte <= 0x0d) || byte === 0;

/** Every stream in the file, found by its keyword: nothing is decoded. No byte is searched or handed out more than a few times. */
function* pdfStreams(file: Buffer): Generator<PdfStream> {
  let after = 0;
  let end = 0;
  for (let at = file.indexOf("stream"); at >= 0; at = file.indexOf("stream", at + 6)) {
    let before = at;
    while (before > after && isSpace(file[before - 1])) before -= 1;
    // Anywhere else it's a word, or the end of "endstream".
    if (before < after + 2 || file[before - 1] !== 0x3e || file[before - 2] !== 0x3e) {
      continue;
    }
    const dictionary = dictionaryBefore(file, before, after);
    let start = at + 6;
    while (file[start] === 0x20) start += 1;
    if (file[start] === 0x0d) start += 1;
    if (file[start] === 0x0a) start += 1;
    let data = file.subarray(start, start);
    if (end < start) {
      const next = file.indexOf("endstream", start);
      end = next < 0 ? file.length : next;
      data = file.subarray(start, end);
    }
    yield { dictionary, data };
    after = start;
  }
}

/** One that can't be identified counts as an image, of unknown size, so a page never loses one without a word. */
const isImage = ({ dictionary }: PdfStream) => dictionary === null || /\/Subtype\s*\/Image(?!\w)/.test(dictionary.text);

/** `width` and `height` are 0 when they aren't in the file's plain bytes. */
export type PdfImage = PdfStream & { width: number; height: number };

/** Every image in the file. An image is a stream, and a stream never sits inside another object, so all are in the plain bytes. */
export function* pdfImages(bytes: Uint8Array): Generator<PdfImage> {
  const file = bufferOf(bytes);
  let numbers: Map<string, number> | null = null;
  const sizeOf = (stated = "0") => {
    if (!stated.endsWith("R")) return Number(stated);
    numbers ??= numberObjects(file);
    return numbers.get(stated.split(/\s/)[0]!) ?? 0;
  };
  for (const stream of pdfStreams(file)) {
    if (isImage(stream)) {
      const text = stream.dictionary?.text ?? "";
      yield { ...stream, width: sizeOf(WIDTH.exec(text)?.[1]), height: sizeOf(HEIGHT.exec(text)?.[1]) };
    }
  }
}

/** The file's objects that are only a number, by object number. The last one counts, as in a file that was edited. */
function numberObjects(file: Buffer): Map<string, number> {
  const numbers = new Map<string, number>();
  for (let at = file.indexOf("endobj"); at >= 0; at = file.indexOf("endobj", at + 6)) {
    const [, id, value] = /(\d+)\s+\d+\s+obj\s*(\d+)\s*$/.exec(file.toString("latin1", Math.max(0, at - 48), at)) ?? [];
    if (id) numbers.set(id, Number(value));
  }
  return numbers;
}

const bufferOf = (bytes: Uint8Array) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);

function fromAscii85(text: Buffer): Buffer {
  let zeros = 0;
  for (const byte of text) zeros += byte === 0x7a ? 1 : 0;
  const size = Math.ceil((text.length - zeros) * 0.8) + 4 * zeros + 4;
  if (size > MAX_DECODED_BYTES) {
    throw new UploadFailure("ARCHIVE_TOO_LARGE");
  }
  const out = Buffer.alloc(size);
  let at = 0;
  let digits = 0;
  let value = 0;
  for (const byte of text) {
    if (byte === 0x7a) {
      at += 4;
    } else if (byte >= 0x21 && byte <= 0x75) {
      value = value * 85 + byte - 0x21;
      digits += 1;
      if (digits === 5) {
        at = out.writeUInt32BE(value % 2 ** 32, at);
        [digits, value] = [0, 0];
      }
    }
  }
  if (digits > 1) {
    out.writeUInt32BE((value * 85 ** (5 - digits) + 85 ** (5 - digits) - 1) % 2 ** 32, at);
    at += digits - 1;
  }
  return out.subarray(0, at);
}

/** A stream's data without the text encodings around it. */
function unwrapped({ dictionary, data }: PdfStream): Buffer {
  const [, filters = ""] = /\/(?:Filter|F)\s*\[?\s*((?:\/\w+\s*)+)/.exec(dictionary?.text ?? "") ?? [];
  for (const [name] of filters.matchAll(/\w+/g)) {
    const isHex = name === "ASCIIHexDecode" || name === "AHx";
    if (!isHex && name !== "ASCII85Decode" && name !== "A85") {
      break;
    }
    const end = data.indexOf(isHex ? ">" : "~");
    const text = end < 0 ? data : data.subarray(0, end);
    data = isHex ? Buffer.from(text.toString("latin1").replace(/\s/g, ""), "hex") : fromAscii85(text);
  }
  return data;
}

/** What a deflated stream unpacks to, refused past `limit`: piece by piece, each shown to `onPiece` and dropped. Any other is one piece, and 0. */
async function unpackedSize(stream: PdfStream, limit: number, onPiece: (piece: Buffer) => void): Promise<number> {
  const data = unwrapped(stream);
  if (data.length < 2 || (data[0]! & 0x0f) !== 8 || data.readUInt16BE(0) % 31 !== 0) {
    onPiece(data);
    return 0;
  }
  const inflate = createInflate({ finishFlush: constants.Z_SYNC_FLUSH, chunkSize: 64 * 1024 });
  inflate.end(data);
  let size = 0;
  try {
    for await (const piece of inflate as AsyncIterable<Buffer>) {
      size += piece.length;
      if (size > limit) {
        throw new UploadFailure("ARCHIVE_TOO_LARGE");
      }
      onPiece(piece);
    }
  } catch (error) {
    // Damaged data ends the stream there, as it does for pdf.js, which then reads the file or refuses it.
    if (error instanceof UploadFailure) throw error;
  }
  return size;
}

/** The size a JPEG or JPEG 2000 image gives itself, which is what a decoder makes room for whatever the PDF says. 0 for any other. */
function ownPixels(picture: Buffer): number {
  if (picture.length > 4 && picture.readUInt16BE(0) === 0xffd8) {
    for (let at = 2; at + 9 < picture.length && picture[at] === 0xff; ) {
      const marker = picture[at + 1]!;
      if (marker >= 0xc0 && marker <= 0xc2) {
        return picture.readUInt16BE(at + 5) * picture.readUInt16BE(at + 7);
      }
      at += marker === 0xff ? 1 : 2 + picture.readUInt16BE(at + 2);
    }
    return 0;
  }
  // JPEG 2000 starts with its size, after a small header when it's a whole file.
  const size = picture.subarray(0, 1_024).indexOf(Uint8Array.of(0xff, 0x4f, 0xff, 0x51)) + 8;
  if (size < 8 || size + 16 > picture.length) {
    return 0;
  }
  const [right, bottom, left, top] = [0, 4, 8, 12].map((offset) => picture.readUInt32BE(size + offset)) as [number, number, number, number];
  return Math.max(0, right - left) * Math.max(0, bottom - top);
}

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
 * Refuses a PDF whose drawings or fonts unpack to more than a Worker can hold, before pdf.js opens it, and returns what
 * its pages draw inline: those images have no dictionary of their own in the file's bytes.
 */
export async function checkDecodedSize(bytes: Uint8Array): Promise<InlineImages> {
  const inline: InlineImages = { hasOversize: false, mostPixels: 0 };
  let total = 0;
  for (const stream of pdfStreams(bufferOf(bytes))) {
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
    total += await unpackedSize(stream, Math.min(MAX_STREAM_BYTES, MAX_DECODED_BYTES - total), findInline);
    inline.mostPixels = Math.max(inline.mostPixels, pixels);
  }
  return inline;
}

/**
 * Refuses a PDF whose images are more than their dictionaries say, before one is decoded: a picture larger than the cap by
 * its own size, or data that unpacks to more than its stated size can hold. An image over the cap by its dictionary is
 * never decoded, and neither is its mask, so both are left to the caller. Any other mask is decoded at whatever size it has.
 */
export async function checkImageSizes(bytes: Uint8Array): Promise<void> {
  const masks = new Set<string>();
  for (const { dictionary, width, height } of pdfImages(bytes)) {
    if (width * height <= MAX_IMAGE_PIXELS) {
      for (const [, id] of dictionary?.text.matchAll(/\/S?Mask\s+(\d+)\s+\d+\s+R\b/g) ?? []) masks.add(id!);
    }
  }
  let total = 0;
  for (const image of pdfImages(bytes)) {
    const pixels = image.width * image.height;
    if (pixels > MAX_IMAGE_PIXELS) {
      const { id, text } = image.dictionary!;
      const isBitMask = /\/ImageMask\s+true|\/BitsPerComponent\s+1\b/.test(text);
      if (masks.has(id) && !(isBitMask && pixels <= MAX_BIT_MASK_PIXELS)) {
        throw new UploadFailure("IMAGE_TOO_LARGE");
      }
      continue;
    }
    // The first piece is where a picture says its own size, also when it's packed.
    let head: Buffer | null = null;
    total += await unpackedSize(image, (pixels || MAX_IMAGE_PIXELS) * MAX_PIXEL_BYTES + IMAGE_SLACK_BYTES, (piece) => (head ??= piece));
    if (head && ownPixels(head) > MAX_IMAGE_PIXELS) {
      throw new UploadFailure("IMAGE_TOO_LARGE");
    }
    if (total > MAX_MEASURED_IMAGE_BYTES) {
      return;
    }
  }
}
