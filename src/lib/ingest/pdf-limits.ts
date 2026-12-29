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
/** The widest row a filter may be told to expect, far past any page: it makes room for one before it reads any. */
const MAX_COLUMNS = 100_000;
/** Unpacked at once, on top of the file: an ASCII filter's output, 4 bytes for one "z" at most. */
const MAX_ASCII_BYTES = 32 * 1024 * 1024;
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
    const windowStart = Math.max(0, at - WINDOW);
    const before = file.toString("latin1", windowStart, at);
    // The keyword ends its line, or follows a dictionary: pdf.js skips whatever else is on that line.
    const isKeyword = file[at + 6] === 0x0a || file[at + 6] === 0x0d || /(?:>>|\s)$/.test(before);
    if (!isKeyword || before.endsWith("end")) {
      continue;
    }
    let data = at + 6;
    while (data < file.length && file[data] !== 0x0a && file[data] !== 0x0d) data += 1;
    data += file[data] === 0x0d && file[data + 1] === 0x0a ? 2 : 1;
    const start = Math.max(0, before.lastIndexOf("obj"));
    yield { dictionary: before.slice(start), from: windowStart + start, data };
  }
}

/** The size a JPEG, JPEG 2000 or JBIG2 image gives itself, which is what a decoder makes room for whatever the PDF says. 0 for any other image. */
function ownPixels(picture: Buffer, dictionary: string): number {
  const head = picture.subarray(0, WINDOW);
  if (/\/DCT/.test(dictionary)) {
    const start = head.indexOf(Uint8Array.of(0xff, 0xd8));
    for (let at = start + 2; start >= 0 && at + 9 < picture.length && picture[at] === 0xff; ) {
      const marker = picture[at + 1]!;
      if (marker >= 0xc0 && marker <= 0xc2) {
        return picture.readUInt16BE(at + 5) * picture.readUInt16BE(at + 7);
      }
      at += marker === 0xff ? 1 : 2 + picture.readUInt16BE(at + 2);
    }
  } else if (/\/JPX/.test(dictionary)) {
    const start = head.indexOf(Uint8Array.of(0xff, 0x4f, 0xff, 0x51));
    const size = start + 8;
    if (start >= 0 && size + 16 <= picture.length) {
      const [right, bottom, left, top] = [0, 4, 8, 12].map((offset) => picture.readUInt32BE(size + offset)) as [number, number, number, number];
      return Math.max(0, right - left) * Math.max(0, bottom - top);
    }
  } else if (/\/JBIG2/.test(dictionary) && head.length > 19 && (head[4]! & 0x3f) === 48) {
    // Its page comes first: the number, kind, references, page and length of that segment, then the size.
    const [width, height] = [head.readUInt32BE(11), head.readUInt32BE(15)];
    return height === 0xffffffff ? 0 : width * height;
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

/** 0 too when it's stated twice: which one counts is for pdf.js to say. */
const statedSize = (dictionary: string, pattern: RegExp) =>
  [...dictionary.matchAll(new RegExp(pattern, "g"))].reduce((only, match, index) => (index === 0 ? Number(match[1]) : 0), 0);

/**
 * Every image's dictionary, from the file's bytes alone. An image is a stream, and a stream never sits inside an object
 * stream, so every image's dictionary is in the plain bytes. Nothing is decoded.
 */
export function* imageDictionaries(bytes: Uint8Array): Generator<ImageDictionary> {
  for (const stream of pdfStreams(bufferOf(bytes))) {
    if (isImage(stream)) {
      yield {
        ...stream,
        width: statedSize(stream.dictionary, WIDTH),
        height: statedSize(stream.dictionary, HEIGHT),
      };
    }
  }
}

/** The filters of a stream, in the order they're undone, or null when the file names them somewhere else. */
function filtersOf(dictionary: string): string[] | null {
  // A name may spell any of its letters as #xx.
  const text = dictionary.replace(/#([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  const [, list] = /\/Filter\s*(\[[^\]]*\]|\/\w+|\d+\s+\d+\s+R)/.exec(text) ?? [];
  if (list && /\d+\s+\d+\s+R\b/.test(list)) {
    return null;
  }
  return [...(list ?? "").matchAll(/\/(\w+)/g)].map((match) => match[1]!);
}

/** Undoes ASCII85 or ASCIIHex, up to its end mark. */
function fromAscii(data: Buffer, isHex: boolean): Buffer {
  const end = data.indexOf(isHex ? ">" : "~");
  const text = data.subarray(0, end < 0 ? data.length : end);
  if (isHex) {
    return Buffer.from(text.toString("latin1").replace(/[^0-9a-f]/gi, ""), "hex");
  }
  let zeros = 0;
  for (const byte of text) zeros += byte === 0x7a ? 1 : 0;
  const out = Buffer.alloc(text.length + 4 * zeros + 4);
  if (out.length > MAX_ASCII_BYTES) {
    throw new UploadFailure("ARCHIVE_TOO_LARGE");
  }
  let size = 0;
  let digits = 0;
  let value = 0;
  const flush = (bytes: number) => {
    out.writeUInt32BE(value % 2 ** 32, size);
    size += bytes;
    digits = 0;
    value = 0;
  };
  for (const byte of text) {
    if (byte === 0x7a && digits === 0) {
      flush(4);
    } else if (byte >= 0x21 && byte <= 0x75) {
      value = value * 85 + byte - 0x21;
      digits += 1;
      if (digits === 5) flush(4);
    }
  }
  if (digits > 1) {
    const bytes = digits - 1;
    for (; digits < 5; digits += 1) value = value * 85 + 84;
    flush(bytes);
  }
  return out.subarray(0, size);
}

/** What LZW data unpacks to, counted from the lengths of its codes. Its text isn't kept. */
function lzwSize(data: Buffer, early: number, limit: number): number {
  const lengths = new Uint16Array(4_097).fill(1, 0, 256);
  let [size, next, bits, previous, held, value] = [0, 258, 9, 0, 0, 0];
  for (const byte of data) {
    value = ((value << 8) | byte) & 0xffffff;
    held += 8;
    if (held < bits) continue;
    held -= bits;
    const code = (value >> held) & ((1 << bits) - 1);
    if (code === 257) break;
    if (code === 256) {
      [next, bits, previous] = [258, 9, 0];
      continue;
    }
    const length = code < next ? lengths[code]! : previous + 1;
    if (previous > 0 && next < 4_096) {
      lengths[next] = previous + 1;
      next += 1;
      if (next + early >= 1 << bits && bits < 12) bits += 1;
    }
    previous = length;
    size += length;
    if (size > limit) {
      throw new UploadFailure("ARCHIVE_TOO_LARGE");
    }
  }
  return size;
}

function runLengthSize(data: Buffer, limit: number): number {
  let size = 0;
  for (let at = 0; at < data.length && data[at] !== 128; ) {
    const run = data[at]!;
    size += run < 128 ? run + 1 : 257 - run;
    at += run < 128 ? run + 2 : 2;
    if (size > limit) {
      throw new UploadFailure("ARCHIVE_TOO_LARGE");
    }
  }
  return size;
}

const isDeflated = (data: Buffer) => data.length > 1 && (data[0]! & 0x0f) === 8 && data.readUInt16BE(0) % 31 === 0;
const isEncrypted = (file: Buffer) => file.includes("/Encrypt ") || file.includes("/Encrypt<<");
const PACKED = /^(?:Fl|FlateDecode|LZW|LZWDecode|RL|RunLengthDecode|Br|BrotliDecode)$/;

/**
 * What a stream unpacks to, refused past `limit`, with each piece shown to `onPiece` where it can be. Data packed twice,
 * or in a way named elsewhere in the file, isn't something a PDF writer makes, and is refused: it can't be measured.
 */
async function streamSize(file: Buffer, stream: PdfStream, limit: number, onPiece: (piece: Buffer) => void): Promise<number> {
  const filters = filtersOf(stream.dictionary);
  const packed = filters?.filter((name) => PACKED.test(name)) ?? [];
  if (filters === null || packed.length > 1 || packed.some((name) => name.startsWith("Br"))) {
    throw new UploadFailure("ARCHIVE_TOO_LARGE");
  }
  if ([...stream.dictionary.matchAll(/\/Columns\s+(\d+)/g)].some((match) => Number(match[1]) > MAX_COLUMNS)) {
    throw new UploadFailure("ARCHIVE_TOO_LARGE");
  }
  let data = file.subarray(stream.data);
  if (filters.length > 0 && !/^(?:Fl|FlateDecode|DCT|DCTDecode|JPX|JPXDecode)$/.test(filters[0]!)) {
    // The rest say where they end less surely than those do, so it's the later of what the file says and shows.
    const length = Number(/\/Length\s+(\d+)\b(?!\s+\d+\s+R\b)/.exec(stream.dictionary)?.[1] ?? 0);
    const end = data.indexOf("endstream");
    data = data.subarray(0, end < 0 ? data.length : Math.max(end, length));
  }
  let unwrapped = 0;
  for (const name of filters) {
    const isHex = /^(?:AHx|ASCIIHexDecode)$/.test(name);
    if (!isHex && !/^(?:A85|ASCII85Decode)$/.test(name)) break;
    data = fromAscii(data, isHex);
    unwrapped += data.length;
  }
  if (unwrapped > limit) {
    throw new UploadFailure("ARCHIVE_TOO_LARGE");
  }
  const left = limit - unwrapped;
  // An encrypted file's bytes mean nothing here, and these two would find a size in any.
  if (packed.some((name) => !name.startsWith("Fl")) && isEncrypted(file)) {
    return unwrapped;
  }
  if (packed.some((name) => name.startsWith("LZW"))) {
    return unwrapped + lzwSize(data, /\/EarlyChange\s+0\b/.test(stream.dictionary) ? 0 : 1, left);
  }
  if (packed.some((name) => name.startsWith("R"))) {
    return unwrapped + runLengthSize(data, left);
  }
  // Its first bytes say so too, whatever its dictionary does.
  if (isDeflated(data)) {
    return unwrapped + (await unpackedSize(data, left, onPiece));
  }
  onPiece(data);
  return unwrapped;
}

/** Unpacks a deflated stream piece by piece and keeps nothing. Past `limit` the file is refused. Returns its size. */
async function unpackedSize(data: Buffer, limit: number, onPiece: (piece: Buffer) => void): Promise<number> {
  const inflate = createInflate({ finishFlush: constants.Z_SYNC_FLUSH, chunkSize: 64 * 1024 });
  // It ends where its own data does, wherever the file says that is.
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
  let seenTo = 0;
  for (const stream of pdfStreams(file)) {
    if (isImage(stream)) {
      continue;
    }
    let tail = "";
    let pixels = 0;
    const findInline = (piece: Buffer) => {
      if (piece.buffer === file.buffer) {
        // Not packed, so it's a part of the file, up to its end mark. Each part is looked at once.
        if (stream.data < seenTo) return;
        const end = piece.indexOf("endstream");
        piece = end < 0 ? piece : piece.subarray(0, end);
        seenTo = stream.data + piece.length;
      }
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
    total += await streamSize(file, stream, Math.min(MAX_STREAM_BYTES, MAX_DECODED_BYTES - total), findInline);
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
    const { from } = image;
    const pixels = image.width * image.height;
    if (pixels > MAX_IMAGE_PIXELS) {
      const id = /(\d+)\s+\d+\s*$/.exec(file.toString("latin1", Math.max(0, from - 24), from))?.[1];
      if (id && masks.has(id)) {
        throw new UploadFailure("IMAGE_TOO_LARGE");
      }
      continue;
    }
    const limit = (pixels || MAX_IMAGE_PIXELS) * MAX_PIXEL_BYTES + IMAGE_SLACK_BYTES;
    // The first piece is where a picture says its own size, also when it's wrapped in another filter.
    let head: Buffer | null = null;
    total += await streamSize(file, image, Math.min(limit, MAX_DECODED_IMAGE_BYTES - total), (piece) => (head ??= piece));
    if (head && ownPixels(head, image.dictionary) > MAX_IMAGE_PIXELS) {
      throw new UploadFailure("IMAGE_TOO_LARGE");
    }
  }
}
