import { Buffer } from "node:buffer";
import { Readable, pipeline } from "node:stream";
import { constants, createInflate } from "node:zlib";

import { UploadFailure } from "./error-codes";
import { PAGE_MAX_SIDE } from "./vision";

/**
 * Checks on a PDF's size before pdf.js decodes it, from the file's bytes alone. They're best effort, against accidents and
 * plainly oversize files: what they can't measure they let through, so a normal PDF is never refused for how it's written.
 */

/** The largest image pdf.js will decode: a 300 dpi A4 or Letter scan is about 8.7 million pixels, a standard phone photo (4032 x 3024) 12.19. */
export const MAX_IMAGE_PIXELS = 12_200_000;
/** The most a page's images may add up to when they're read. */
export const MAX_PAGE_PIXELS = 2 * MAX_IMAGE_PIXELS;
/** What a page's images may take at once: a Worker's 128 MB, less 24 for everything else in it and the file, which is held twice. */
export const imageBudget = (fileBytes: number) => 104 * 1024 * 1024 - 2 * fileBytes;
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
const isImage = ({ dictionary }: PdfStream) => dictionary === null || /\/Subtype(?:\s|%[^\r\n]*[\r\n])*(?:\/Image(?!\w)|\d)/.test(plainNames(dictionary.text));
/** Names as pdf.js reads them: any letter may be written as its number. */
const plainNames = (text: string) => text.replace(/#([\da-fA-F]{2})/g, (_, code: string) => String.fromCharCode(parseInt(code, 16)));

/**
 * `width` and `height` are 0 when they aren't in the file's plain bytes. `matte` is the image's mask when that one's kept:
 * the image was blended with a colour, and its mask takes that out again. It has the image's own size, as the PDF standard says.
 */
export type PdfImage = PdfStream & { width: number; height: number; matte?: PdfStream };

/** Every image in the file. An image is a stream, and a stream never sits inside another object, so all are in the plain bytes. */
export function* pdfImages(bytes: Uint8Array): Generator<PdfImage> {
  const file = bufferOf(bytes);
  let numbers: Map<string, number> | null = null;
  const sizeOf = (stated = "0") => {
    if (!stated.endsWith("R")) return Number(stated);
    numbers ??= numberObjects(file);
    return numbers.get(stated.split(/\s/)[0]!) ?? 0;
  };
  const sized = (stream: PdfStream): PdfImage => {
    const text = stream.dictionary?.text ?? "";
    return { ...stream, width: sizeOf(WIDTH.exec(text)?.[1]), height: sizeOf(HEIGHT.exec(text)?.[1]) };
  };
  // By object number. A file that was edited may use one twice.
  const mattes = new Map<string, PdfStream[]>();
  for (const { dictionary } of pdfStreams(file)) {
    if (/\/Matte\s*\[/.test(dictionary?.text ?? "")) mattes.set(dictionary!.id, []);
  }
  for (const stream of mattes.size > 0 ? pdfStreams(file) : []) mattes.get(stream.dictionary?.id ?? "")?.push(stream);
  /** Only a mask that's surely of the image's size: one stream, with each size given once and by its plain name. */
  const matteOf = ({ dictionary, width, height }: PdfImage): PdfStream | undefined => {
    const [mask, ...others] = mattes.get(/\/SMask\s+(\d+)\s+\d+\s+R\b/.exec(dictionary?.text ?? "")?.[1] ?? "") ?? [];
    if (!mask || others.length > 0 || dictionary!.text.match(MASK_KEY)!.length > 1) return undefined;
    const isPlain = !/#|JPXDecode/.test(mask.dictionary!.text) && mask.dictionary!.text.match(/\/(?:W|H|Width|Height)(?!\w)/g)?.length === 2;
    const own = sized(mask);
    return isPlain && width * height > 0 && own.width === width && own.height === height ? mask : undefined;
  };
  for (const stream of pdfStreams(file)) {
    if (!isImage(stream)) continue;
    const image = sized(stream);
    yield { ...image, matte: matteOf(image) };
  }
}

/** The key of an image's mask, however its letters are written. */
const MASK_KEY = /\/(?:S|#53)?(?:M|#4[Dd])(?:a|#61)(?:s|#73)(?:k|#6[Bb])(?=[\s\0()<>[\]{}/%])/g;

/**
 * A copy of the file whose images have no masks, but for a matte (one letter of the key changes, so no offset moves). The
 * model is never sent what's see-through, but pdf.js would draw a small image at the size of its mask, 4 bytes a pixel.
 */
export function withoutMasks(bytes: Uint8Array): Uint8Array {
  const copy = new Uint8Array(bytes);
  for (const { dictionary, matte } of pdfImages(bytes)) {
    for (const key of matte ? [] : (dictionary?.text.matchAll(MASK_KEY) ?? [])) {
      copy[dictionary!.from + key.index + 1] = 0x58;
    }
  }
  return copy;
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

/** One layer of deflated data. Damaged data ends the stream there, as it does for pdf.js, which then reads the file or refuses it. */
async function* inflated(source: Iterable<Buffer> | AsyncIterable<Buffer>, count: (piece: Buffer) => void): AsyncGenerator<Buffer> {
  const inflate = createInflate({ finishFlush: constants.Z_SYNC_FLUSH, chunkSize: 64 * 1024 });
  // An error reaches the loop below.
  pipeline(Readable.from(source), inflate, () => {});
  try {
    for await (const piece of inflate as AsyncIterable<Buffer>) {
      count(piece);
      yield piece;
    }
  } catch (error) {
    if (error instanceof UploadFailure) throw error;
  }
}

/**
 * What a deflated stream unpacks to, each layer of one that's packed twice, refused past `limit`: piece by piece, each of
 * the last shown to `onPiece` and dropped. Any other is one piece, and 0.
 */
async function unpackedSize(stream: PdfStream, limit: number, onPiece: (piece: Buffer) => void): Promise<number> {
  const data = unwrapped(stream);
  if (data.length < 2 || (data[0]! & 0x0f) !== 8 || data.readUInt16BE(0) % 31 !== 0) {
    onPiece(data);
    return 0;
  }
  let size = 0;
  const count = ({ length }: Buffer) => {
    size += length;
    if (size > limit) throw new UploadFailure("ARCHIVE_TOO_LARGE");
  };
  let pieces = inflated([data], count);
  const [filters = ""] = /\/F(?:ilter)?\s*\[[^\]]*/.exec(stream.dictionary?.text ?? "") ?? [];
  const layers = filters.match(/\/Fl(?:ateDecode)?(?!\w)/g)?.length ?? 1;
  for (let layer = 1; layer < layers; layer += 1) pieces = inflated(pieces, count);
  for await (const piece of pieces) onPiece(piece);
  return size;
}

/** `samples` are fewer than its channels take when a JPEG keeps its colours at a lower resolution. */
type OwnSize = { pixels: number; channels: number; samples: number };

/** The size a JPEG or JPEG 2000 image gives itself, which is what a decoder makes room for whatever the PDF says. Null for any other. */
function ownSize(picture: Buffer): OwnSize | null {
  if (picture.length > 4 && picture.readUInt16BE(0) === 0xffd8) {
    for (let at = 2; at + 9 < picture.length && picture[at] === 0xff; ) {
      const marker = picture[at + 1]!;
      if (marker >= 0xc0 && marker <= 0xc2) {
        const pixels = picture.readUInt16BE(at + 5) * picture.readUInt16BE(at + 7);
        const rates = Array.from({ length: picture[at + 9]! }, (_, channel) => picture[at + 11 + 3 * channel] ?? 0x11);
        const shares = rates.map((rate) => ((rate >> 4) * (rate & 15)) / (Math.max(...rates.map((other) => other >> 4)) * Math.max(...rates.map((other) => other & 15)) || 1));
        return { pixels, channels: rates.length, samples: pixels * shares.reduce((sum, share) => sum + share, 0) };
      }
      at += marker === 0xff ? 1 : 2 + picture.readUInt16BE(at + 2);
    }
    return null;
  }
  // JPEG 2000 starts with its size, after a small header when it's a whole file.
  const size = picture.subarray(0, 1_024).indexOf(Uint8Array.of(0xff, 0x4f, 0xff, 0x51)) + 8;
  if (size < 8 || size + 16 > picture.length) {
    return null;
  }
  const [right, bottom, left, top] = [0, 4, 8, 12].map((offset) => picture.readUInt32BE(size + offset)) as [number, number, number, number];
  const pixels = Math.max(0, right - left) * Math.max(0, bottom - top);
  return { pixels, channels: 4, samples: 4 * pixels };
}

/** What a JBIG2 image takes by the sizes its own segments give: its page at 8 pixels a byte, and its largest region at 1. */
function jbig2Bytes(data: Buffer): number {
  let [page, region] = [0, 0];
  for (let at = 0; at + 11 <= data.length; ) {
    const [number, flags] = [data.readUInt32BE(at), data[at + 4]!];
    const isMany = data[at + 5]! >> 5 === 7;
    const references = isMany ? data.readUInt32BE(at + 5) & 0x1fffffff : data[at + 5]! >> 5;
    const start = at + 5 + (isMany ? 4 + Math.ceil((references + 1) / 8) : 1) + references * (number <= 256 ? 1 : number <= 65_536 ? 2 : 4) + (flags & 0x40 ? 4 : 1);
    if (start + 12 > data.length) break;
    const type = flags & 63;
    const [width, height] = [data.readUInt32BE(start + 4), data.readUInt32BE(start + 8)];
    if (type === 48 && height !== 0xffffffff) page += (width * height) / 8;
    if (type >= 4 && type < 48 && type !== 16) region = Math.max(region, width * height);
    at = start + 4 + data.readUInt32BE(start);
  }
  return page + region;
}

/** What an image takes to decode: `kept` until its page's other images are decoded too, and `most` at its worst moment. */
export type ImageBytes = { kept: number; most: number };
/** `unpacked` is what its samples take before they're made into pixels, and `unpacking` the most while they're unpacked. */
type Samples = { unpacked: number; unpacking: number };

/** `size` is what its data unpacks to, 0 when that isn't known, and `head` how that starts. Measured on pdf.js 5.6. */
function imageBytes(text: string, pixels: number, size: number, head: Buffer): ImageBytes & Samples {
  const own = /\/DCT/.test(text) ? ownSize(head) : null;
  const isBits = /\/ImageMask\s+true|\/JBIG2Decode|\/CCF|\/CCITTFaxDecode/.test(text);
  const bits = isBits ? 1 : Number(/\/(?:BitsPerComponent|BPC)\s+(\d+)/.exec(text)?.[1] ?? 8) || 8;
  // Data may be cut short, so a colour space given by name counts too.
  const named = /\/(?:ColorSpace|CS)\s*\/(?:Device)?(?:(CMYK)|RGB)/.exec(text);
  const counted = size > 0 ? Math.round((size * 8) / (pixels * bits)) : bits === 1 ? 1 : 4;
  const channels = own?.channels || Math.max(1, counted, named ? (named[1] ? 4 : 3) : 0);
  const raw = (pixels * channels * bits) / 8;
  // These unpack into a buffer that doubles until it fits, beside the data they undo, which is copied once more as it grows.
  const isGrown = /\/Predictor\s+(?:[2-9]|1\d)|\/LZW|\/RunLengthDecode|\/RL(?!\w)/.test(text);
  const buffer = isGrown ? 2 ** Math.ceil(Math.log2(raw)) : raw;
  const held = isGrown ? 2 * buffer : raw;
  const rows = 32 * Math.max(0, ...[...text.matchAll(/\/Columns\s+(\d+)/g)].map(([, columns]) => Number(columns)));
  const jbig2 = /\/JBIG2Decode/.test(text) ? jbig2Bytes(head) : 0;
  const unpacking = rows + jbig2 + (isGrown ? 2.5 * buffer : raw + (own ? 2 * own.samples : raw));
  // Black and white is handed over packed, and spread out when it's read, maybe while another is still being decoded.
  if (bits === 1 && channels === 1 && !/\/(?:ColorSpace|CS)\s*(?:\[|\d)/.test(text)) {
    return { kept: buffer + pixels, most: Math.max(unpacking, held + pixels), unpacked: held + pixels, unpacking };
  }
  // Samples that aren't bytes are spread out first. Only plain colours are handed over as they are, the rest as 3 bytes a pixel.
  const unpacked = held + (bits === 8 ? 0 : pixels * channels * (bits < 8 ? 1 : 2));
  const made = bits === 8 && channels === 3 && !/\/Decode\s*\[/.test(text) ? 0 : 3 * pixels;
  // A grey JPEG is made colour while it's still being decoded.
  const making = unpacked + made + (own?.channels === 1 ? 2 * own.samples : 0);
  return { kept: Math.max(buffer, 3 * pixels), most: Math.max(unpacking, making), unpacked, unpacking };
}

/**
 * What a page's images take at once. First while they're decoded, or made smaller to send, beside each other. Then, once
 * the page is dropped, at 3 bytes a pixel each, with one more copy of a picture and its packed form.
 */
export function pageBytes(images: (ImageBytes & { width: number; height: number })[]): number {
  let [kept, extra, smaller, sent] = [0, 0, 0, 0];
  for (const { width, height, ...image } of images) {
    const step = Math.ceil(Math.max(width, height, 1) / PAGE_MAX_SIDE);
    const pixels = (width * height) / step ** 2;
    kept += image.kept;
    extra = Math.max(extra, image.most - image.kept);
    smaller += step > 1 ? 3 * pixels : 0;
    sent += pixels;
  }
  return Math.max(kept + Math.max(extra, smaller), 3 * sent + 6 * Math.min(sent, PAGE_MAX_SIDE ** 2));
}

const INLINE_IMAGE = /\bBI\s([^]{0,400}?)\bID\s/;
const INLINE_WIDTH = /\/W(?:idth)?\s+(\d+)/;
const INLINE_HEIGHT = /\/H(?:eight)?\s+(\d+)/;
/** Longer than an inline image's dictionary, so one cut between two pieces is still seen whole. */
const OVERLAP = 512;

export type InlineImages = {
  /** One is over the cap, so pdf.js leaves it out of its page without a word. */
  hasOversize: boolean;
  /** The most bytes the images one stream draws inline take. */
  mostBytes: number;
};

/**
 * Refuses a PDF whose drawings or fonts unpack to more than a Worker can hold, before pdf.js opens it, and returns what
 * its pages draw inline: those images have no dictionary of their own in the file's bytes.
 */
export async function checkDecodedSize(bytes: Uint8Array): Promise<InlineImages> {
  const inline: InlineImages = { hasOversize: false, mostBytes: 0 };
  let total = 0;
  for (const stream of pdfStreams(bufferOf(bytes))) {
    if (isImage(stream)) {
      continue;
    }
    const pieces: Buffer[] = [];
    let tail = "";
    let hasInline = false;
    const limit = Math.min(MAX_STREAM_BYTES, MAX_DECODED_BYTES - total);
    total += await unpackedSize(stream, limit, (piece) => {
      const text = tail + piece.toString("latin1");
      hasInline ||= INLINE_IMAGE.test(text);
      tail = text.slice(-OVERLAP);
    });
    if (!hasInline) continue;
    // Few streams draw one, so only those are held whole.
    await unpackedSize(stream, limit, (piece) => pieces.push(piece));
    const content = Buffer.concat(pieces);
    const images: (ImageBytes & { width: number; height: number })[] = [];
    for (const { 0: head, 1: text, index } of content.toString("latin1").matchAll(new RegExp(INLINE_IMAGE, "g"))) {
      const [width, height] = [INLINE_WIDTH, INLINE_HEIGHT].map((size) => Number(size.exec(text!)?.[1] ?? 0)) as [number, number];
      const pixels = width * height;
      inline.hasOversize ||= pixels > MAX_IMAGE_PIXELS;
      if (pixels === 0 || pixels > MAX_IMAGE_PIXELS) continue;
      const image: PdfStream = { dictionary: { id: "", text: `<<${text}>>`, from: 0 }, data: content.subarray(index + head.length) };
      const { kept, most } = await measured(image, pixels);
      // pdf.js hands a small one over at 4 bytes a pixel. One can't have a mask of its own.
      images.push({ width, height, kept: kept + pixels, most: /\/S?Mask\s+\d/.test(text!) ? Infinity : most + pixels });
    }
    inline.mostBytes = Math.max(inline.mostBytes, pageBytes(images));
  }
  return inline;
}

/** Unpacks an image's data to see what it takes, refused when that's more than its stated size can hold. */
async function measured(image: PdfStream, pixels: number, onSize?: (size: number) => void): Promise<ImageBytes & Samples> {
  const text = image.dictionary?.text ?? "";
  // Only deflated data can be measured, so what's around another filter can't be known.
  if (/\/BrotliDecode|\/(?:LZW|RL|LZWDecode|RunLengthDecode)\s*\/(?:\w+Decode|Fl|DCT|CCF)(?!\w)/.test(text)) return { kept: 0, most: Infinity, unpacked: 0, unpacking: Infinity };
  // The first piece is where a picture says its own size, also when it's packed.
  let head: Buffer = Buffer.alloc(0);
  const size = await unpackedSize(image, (pixels || MAX_IMAGE_PIXELS) * MAX_PIXEL_BYTES + IMAGE_SLACK_BYTES, (piece) => {
    if (head.length === 0) head = piece;
  });
  onSize?.(size);
  if ((ownSize(head)?.pixels ?? 0) > MAX_IMAGE_PIXELS) {
    throw new UploadFailure("IMAGE_TOO_LARGE");
  }
  const isPlain = !/\/F(?:ilter)?(?!\w)/.test(text);
  return imageBytes(text, pixels, size || (isPlain ? Math.min(image.data.length, 4 * pixels) : 0), head);
}

/**
 * What the file's images take to decode, by "width height": the most of those that share a size. Refuses a PDF whose images
 * are more than their dictionaries say, before one is decoded: a picture larger than the cap by its own size, or data that
 * unpacks to more than its stated size can hold. An image over the cap by its dictionary is never decoded, so it's left to
 * the caller.
 */
export async function checkImageSizes(bytes: Uint8Array): Promise<Map<string, ImageBytes>> {
  const sizes = new Map<string, ImageBytes>();
  let total = 0;
  for (const { width, height, matte, ...image } of pdfImages(bytes)) {
    const pixels = width * height;
    if (pixels > MAX_IMAGE_PIXELS) continue;
    const take = async (stream: PdfStream) =>
      total > MAX_MEASURED_IMAGE_BYTES ? imageBytes(stream.dictionary?.text ?? "", pixels, 0, Buffer.alloc(0)) : measured(stream, pixels, (size) => (total += size));
    let own: ImageBytes & Samples = await take(image);
    if (matte) {
      // Decoded beside the image, which then is made at 4 bytes a pixel.
      const mask = await take(matte);
      const beside = own.unpacked + 4 * pixels;
      own = { ...own, kept: beside + mask.unpacked, most: Math.max(own.unpacking, beside + Math.max(mask.unpacked, mask.unpacking)) };
    }
    if (pixels === 0) continue;
    const key = `${width} ${height}`;
    const other = sizes.get(key) ?? own;
    sizes.set(key, { kept: Math.max(own.kept, other.kept), most: Math.max(own.most, other.most) });
  }
  return sizes;
}
