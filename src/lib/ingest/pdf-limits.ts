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
/**
 * What a page's images may take at once: a Worker's 128 MB, less the file itself and 22 for everything else, of which pdf.js
 * and the rest of the code take about 11. Measured on the staging Worker (30 December 2026): a page that holds 111 million
 * bytes with its file is read there. A 12 megapixel JPEG at full colour resolution (4:4:4) takes 110 million, so it's read
 * only in a file under about 1.4 MB, which a real photo rarely is. At 4:2:0 it takes less and is read.
 */
export const imageBudget = (fileBytes: number) => 106 * 1024 * 1024 - fileBytes;
/** Whether a page's images fit. A count that isn't one never does. */
export const fitsBudget = (bytes: number, budget: number) => bytes >= 0 && bytes <= budget;
/** The text of one document is at most 1 MB, so a longer file is pages of next to nothing. */
export const MAX_PDF_PAGES = 2_000;
/** One page's drawing or one font, unpacked. pdf.js holds it whole. */
const MAX_STREAM_BYTES = 32 * 1024 * 1024;
/** Everything but images, unpacked. */
const MAX_DECODED_BYTES = 128 * 1024 * 1024;
/** Images are held one page at a time, so they have no total. Past this much, the rest go unmeasured to save time. */
const MAX_MEASURED_IMAGE_BYTES = 2 * 1024 * 1024 * 1024;
/** Past this many inline images, the rest go unmeasured too: each takes a while to start unpacking. */
const MAX_MEASURED_INLINE = 10_000;
/** What a pixel can take at most, 4 channels of 16 bits, and what an image can take over that (a filter byte per row). */
const MAX_PIXEL_BYTES = 8;
const IMAGE_SLACK_BYTES = 64 * 1024;
/** Longer than any dictionary, also one with a palette written into it. */
const MAX_DICTIONARY_BYTES = 64 * 1024;

/** Past this and the file's own length, a word that may start a stream counts as one that can't be identified. */
const MAX_REREAD_BYTES = 1024 * 1024;
/** A mask that was saved more often than this isn't looked at: which one counts isn't known. */
const MAX_SAVED_MASKS = 50;

/** The size an image's dictionary gives: a number, or a reference to one ("9 0 R"). */
export const WIDTHS = /\/W(?:idth)?\s+(\d+\s+\d+\s+R\b|\d+\b)/g;
export const HEIGHTS = /\/H(?:eight)?\s+(\d+\s+\d+\s+R\b|\d+\b)/g;

type Dictionary = {
  /** Its object's number, and whether it can't be another. */
  id: number;
  isSureId: boolean;
  /** As `plainDictionary` writes it, one character per byte, and where that starts in the file. */
  text: string;
  from: number;
};
/** `dictionary` is null when it can't be found. `data` is empty for a stream that starts inside another one's data. */
type PdfStream = { dictionary: Dictionary | null; data: Buffer };

/**
 * The dictionary at the start of `raw` as pdf.js reads it, each character still in its place: strings, which may hold any
 * byte, and comments are blank, and no letter of a name is written as its number. Null when it doesn't end, or when more
 * than spaces and comments follow it.
 */
function plainDictionary(raw: string): string | null {
  let [depth, parens, end, from] = [0, 0, -1, 0];
  let isComment = false;
  let text = "";
  const isBlank = () => isComment || parens > 0;
  const copyTo = (index: number, blank: boolean) => {
    text += blank ? " ".repeat(index - from) : raw.slice(from, index);
    from = index;
  };
  for (const { 0: token, index } of raw.matchAll(/\\[^]|[()%\r\n]|<<|>>|<[\da-fA-F\s]*>?/g)) {
    const wasBlank = isBlank();
    if (isComment) isComment = !/[\r\n]/.test(token);
    else if (token === "(") parens += 1;
    else if (token === ")") parens = Math.max(0, parens - 1);
    else if (parens > 0) continue;
    else if (token === "%") isComment = true;
    else if (token === "<<") depth += 1;
    else if (token === ">>" && --depth === 0) end = index + 2;
    if (wasBlank !== isBlank()) copyTo(index, wasBlank);
  }
  copyTo(raw.length, isBlank());
  if (end < 0 || /[^\s\0]/.test(text.slice(end))) return null;
  return text
    .slice(0, end)
    .replace(/\/[^\s\0()<>[\]{}/%]*#[^\s\0()<>[\]{}/%]*/g, (name) =>
      name.replace(/#([\da-fA-F]{2})/g, (_, code: string) => String.fromCharCode(parseInt(code, 16)).replace(/\W/, "_")).padEnd(name.length),
    )
    .replace(/\0/g, " ");
}

/** A number as pdf.js reads one, like "10", "010" or "10.0". It isn't looked for inside a longer one. */
const OBJECT_HEAD = /(?<![\d.-]|\d[eE])(\d[\d.-]*(?:[eE][+-]?\d+)?)[\s\0]+\d[\d.-]*[\s\0]+obj[\s\0]*(?=<<)/g;
const blankComments = (text: string) => text.replace(/%[^\r\n]*/g, (comment) => " ".repeat(comment.length));

/** Each object that starts with a dictionary: its number, and where the dictionary is. */
function objectHeads(text: string): Pick<Dictionary, "id" | "isSureId" | "from">[] {
  const heads = new Map<number, Pick<Dictionary, "id" | "isSureId" | "from">>();
  // Its first line may hold comments, and what's in front of it may only look like one. So it's looked for as written, with
  // the comments inside such a line blank, and with all of them blank. One pattern for all would read a long line again and again.
  const inside = text.replace(/(?:\d|obj)(?:[\s\0]|%[^\r\n]*)+/g, (gap) => (gap.includes("%") ? blankComments(gap) : gap));
  for (const searched of text.includes("%") ? [blankComments(text), inside, text] : [text]) {
    for (const { 0: head, 1: stated, index } of searched.matchAll(OBJECT_HEAD)) {
      const [id, from] = [Number(stated), index + head.length];
      // What looks like a comment may hold the real start of the line: a number before "obj", or all of it after.
      const word = index + head.lastIndexOf("obj");
      const isSureId = !/%[^\r\n\d%]*\d/.test(text.slice(index, word)) && !text.slice(word + 3, from).includes("obj");
      if (Number.isSafeInteger(id)) heads.set(from, { id, isSureId, from });
    }
  }
  return [...heads.values()].sort((a, b) => a.from - b.from);
}

/** The dictionary that ends at `end`, read forward from the start of its object, which is after `after`. */
function dictionaryBefore(file: Buffer, end: number, after: number): Dictionary | null {
  const start = Math.max(after, end - MAX_DICTIONARY_BYTES);
  const before = file.toString("latin1", start, end);
  // The nearest "1 0 obj" is almost always the one. A string that holds such text doesn't read as a whole dictionary.
  for (const { id, isSureId, from } of objectHeads(before).slice(-4).reverse()) {
    const text = plainDictionary(before.slice(from));
    if (text !== null) return { id, isSureId, text, from: start + from };
  }
  return null;
}

const isSpace = (byte: number | undefined) => byte === 0x20 || (byte !== undefined && byte >= 0x09 && byte <= 0x0d) || byte === 0;

/** Whether the line that ends at `end` holds a comment, as one between a dictionary and its data does. */
function endsInComment(file: Buffer, end: number): boolean {
  for (let at = end - 1; at >= Math.max(0, end - 1_024) && file[at] !== 0x0a && file[at] !== 0x0d; at -= 1) {
    if (file[at] === 0x25) return true;
  }
  return false;
}

/** Every stream in the file, found by its keyword: nothing is decoded. No byte is searched or handed out more than a few times. */
function* pdfStreams(file: Buffer): Generator<PdfStream> {
  let after = 0;
  let end = 0;
  /** What was read again in vain, for words after a comment that may be a stream's. */
  let reread = 0;
  for (let at = file.indexOf("stream"); at >= 0; at = file.indexOf("stream", at + 6)) {
    let before = at;
    while (before > after && isSpace(file[before - 1])) before -= 1;
    // Anywhere else it's a word, or the end of "endstream".
    const isAfterBrackets = file[before - 1] === 0x3e && file[before - 2] === 0x3e;
    const isAfterComment = !isAfterBrackets && (file[at - 1] === 0x0a || file[at - 1] === 0x0d) && endsInComment(file, before);
    if (before < after + 2 || !(isAfterBrackets || isAfterComment)) {
      continue;
    }
    const isPastLimit = isAfterComment && reread > MAX_REREAD_BYTES + file.length;
    const dictionary = isPastLimit ? null : dictionaryBefore(file, at, after);
    if (isAfterComment && !dictionary && !isPastLimit) {
      reread += Math.min(at - after, MAX_DICTIONARY_BYTES);
      continue;
    }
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
const isImage = ({ dictionary }: PdfStream) => dictionary === null || /\/Subtype\s*(?:\/Image(?!\w)|\d)/.test(dictionary.text);

/** The key of an image's mask, with the object that is one. */
const MASK = /\/S?Mask(?!\w)(?:\s*(\d+)\s+\d+\s+R\b)?/g;

/** `width` and `height` are the largest it gives, and 0 when they aren't in the file's plain bytes. `isSure` when it gives each once, as a plain number or a reference to one. */
type Sized = PdfStream & { width: number; height: number; isSure: boolean };
export type PdfImage = Sized & {
  /**
   * Its mask, or each that its number stands for, when the image was blended with a colour: only the mask takes that out
   * again, so it's never left out, whatever it takes.
   */
  mattes: Sized[];
  /** Its other masks: where in the file the key is, and each stream its number stands for. */
  masks: { at: number; streams: Sized[] }[];
};

/** Every image in the file. An image is a stream, and a stream never sits inside another object, so all are in the plain bytes. */
export function* pdfImages(bytes: Uint8Array): Generator<PdfImage> {
  const file = bufferOf(bytes);
  let numbers: Map<number, number> | null = null;
  /** Where the last stream is that holds other objects, or may. */
  let lastPacked = 0;
  const sizeOf = (stated: string) => {
    if (!stated.endsWith("R")) return Number(stated);
    numbers ??= numberObjects(file, lastPacked);
    const size = numbers.get(parseInt(stated, 10)) ?? 0;
    // It's written in the place of its reference, so one that's longer counts as not found.
    return String(size).length > stated.length ? 0 : size;
  };
  const sized = (stream: PdfStream): Sized => {
    const own = ownKeys(stream);
    const [widths, heights] = [WIDTHS, HEIGHTS].map((pattern) => [...(stream.dictionary?.text ?? "").matchAll(pattern)].map(([, stated]) => sizeOf(stated!))) as [number[], number[]];
    return { ...stream, width: Math.max(0, ...widths), height: Math.max(0, ...heights), isSure: widths.length === 1 && heights.length === 1 && isStatedOnce(own, "W(?:idth)?", ANY_SIZE) && isStatedOnce(own, "H(?:eight)?", ANY_SIZE) };
  };
  // By object number. A file that was edited may use one twice.
  const masksById = new Map<number, PdfStream[]>();
  let hasUnknown = false;
  for (const stream of pdfStreams(file)) {
    hasUnknown ||= !stream.dictionary?.isSureId;
    if (/\/First(?!\w)/.test(stream.dictionary?.text ?? "/First")) lastPacked = stream.data.byteOffset - file.byteOffset;
    for (const [, id] of isImage(stream) ? (stream.dictionary?.text ?? "").matchAll(MASK) : []) {
      if (id) masksById.set(Number(id), []);
    }
  }
  // One that can't be identified may be any mask saved again, so then none is known and all are left out.
  if (hasUnknown) masksById.clear();
  for (const stream of masksById.size > 0 ? pdfStreams(file) : []) masksById.get(stream.dictionary?.id ?? -1)?.push(stream);
  const maskOf = new Map([...masksById].map(([id, streams]) => [id, { streams: streams.length > MAX_SAVED_MASKS ? [] : streams.map(sized), isMatte: streams.length <= MAX_SAVED_MASKS && streams.some(({ dictionary }) => /\/Matte(?!\w)/.test(dictionary!.text)) }]));
  const NO_MASK = { streams: [], isMatte: false };
  for (const stream of pdfStreams(file)) {
    if (!isImage(stream)) continue;
    const { text = "", from = 0 } = stream.dictionary ?? {};
    const all = [...text.matchAll(MASK)].map(({ 1: id, index }) => ({ at: from + index, ...(maskOf.get(Number(id ?? -1)) ?? NO_MASK) }));
    const [mattes, masks] = [all.filter(({ isMatte }) => isMatte), all.filter(({ isMatte }) => !isMatte)];
    yield { ...sized(stream), mattes: mattes.flatMap(({ streams }) => streams), masks };
  }
}

/** Writes a size in the place of its reference, so the size that was counted is the size that's read. */
function writeSize(bytes: Uint8Array, { dictionary, width, height, isSure }: Sized): void {
  if (!dictionary || !isSure || width === 0 || height === 0) return;
  for (const [pattern, size] of [[WIDTHS, width], [HEIGHTS, height]] as const) {
    for (const { index, 0: match, 1: stated } of dictionary.text.matchAll(pattern)) {
      if (!stated!.endsWith("R")) continue;
      const at = dictionary.from + index + match.length - stated!.length;
      bytes.set(new TextEncoder().encode(String(size).padEnd(stated!.length)), at);
    }
  }
}

/** A mask that can stay on its picture: where its key is, and its picture's size as `checkImageSizes` writes it. */
export type KeptMask = { at: number; size: string };

/** Takes the masks off the file's images, but for `kept` and mattes. One letter of the key changes, so no offset moves. */
export function dropMasks(bytes: Uint8Array, kept: KeptMask[]): void {
  const stay = new Set(kept.map(({ at }) => at));
  const found = [...pdfImages(bytes)].flatMap(({ masks }) => masks.map(({ at }) => at)).filter((at) => !stay.has(at));
  for (const at of found) bytes[at + 1] = 0x58;
}

/** A dictionary's own keys, without those of the dictionaries in it: `/DecodeParms` may give a depth too. */
const ownKeys = ({ dictionary }: PdfStream) => (dictionary?.text ?? "").slice(2, -2).replace(/<<[^<>]*>>/g, "<<>>");

/** What follows each time a dictionary gives a key, up to the next one. */
const valuesOf = (text: string, key: string) => [...text.matchAll(new RegExp(`/${key}(?![^\\s/<>[\\](){}%])([^/]*)`, "g"))].map(([, value]) => value!.trim());

/** A size as a number, maybe with a point, or a reference to one. Any other way, what's worked out from it may not be what's decoded. */
const ANY_SIZE = /^(?:\d+(?:\.0*)?|\d+\s+\d+\s+R)$/;
function isStatedOnce(own: string, key: string, number: RegExp): boolean {
  const values = valuesOf(own, key);
  return values.length === 1 && number.test(values[0]!);
}

/** Whether a stream gives its size as two plain numbers. */
const isPlainlySized = (stream: Sized) => stream.isSure && ["Width", "Height"].every((key) => isStatedOnce(ownKeys(stream), key, /^[1-9]\d{0,5}$/));

/**
 * Whether a mask is of the plain kind pdf.js is sure to read, whole, and no larger than its picture, which then stays the
 * size it is. A page whose picture has any other mask is read without it: with it, it might not be read at all, and what
 * it takes isn't known.
 */
function isPlainMask(mask: Sized, picture: Sized, unpacked: number): boolean {
  const text = ownKeys(mask);
  const [depth, isStencil, space, packing] = ["BitsPerComponent", "ImageMask", "ColorSpace", "DecodeParms"].map((key) => valuesOf(text, key)) as [string[], string[], string[], string[]];
  const bits = isStencil.length > 0 ? 1 : Number(depth[0]);
  const isKind = isStencil.length > 0 ? isStencil.join() === "true" && ["", "1"].includes(depth.join()) : depth.length === 1 && /^[1248]$/.test(depth[0]!) && space.length === 1 && /\/ColorSpace\s*\/DeviceGray(?!\w)/.test(text);
  const isPlainlyPacked = packing.length === 0 || (packing.join() === "<<>>" && /\/DecodeParms\s*<<(?:\s*\/(?:Predictor|Colors|BitsPerComponent|Columns)\s+\d+)*\s*>>/.test(mask.dictionary?.text ?? ""));
  // A JPEG 2000 picture is made at the size it gives itself.
  const isSizedByItself = /\/JPX/.test(picture.dictionary?.text ?? "");
  // The short names of the same keys count too for pdf.js.
  const isClear = !/\/(?:W|H|BPC|CS|IM|D|DP|F)(?!\w)/.test(text) && valuesOf(text, "Filter").length <= 1;
  return isKind && isPlainlyPacked && isClear && !isSizedByItself && isPlainlySized(mask) && isPlainlySized(picture) && mask.width <= picture.width && mask.height <= picture.height && isWhole(mask, unpacked, bits);
}

/** Whether a stream, plain or deflated once to `unpacked` bytes, holds every row of its image. */
function isWhole(image: Sized, unpacked: number, pixelBits: number): boolean {
  const { data, width, height } = image;
  const text = ownKeys(image);
  const isDeflated = /\/Filter\s*(?:\/FlateDecode(?!\w)|\[\s*\/FlateDecode\s*\])/.test(text);
  const size = isDeflated ? unpacked : /\/F(?:ilter)?(?!\w)/.test(text) ? 0 : data.length;
  return size > 0 && size >= Math.ceil((width * pixelBits) / 8) * height;
}

/**
 * Whether a picture's data may end early. pdf.js hands these two kinds over as they are, so one that's cut short is
 * noticed, but under a mask it fills them up to their size.
 */
function mayBeCutShort(picture: Sized, unpacked: number): boolean {
  const text = ownKeys(picture);
  if (/\/(?:DCT|JPX)/.test(text)) return false;
  if (/\/ColorSpace\s*\/DeviceRGB(?!\w)/.test(text)) return !isWhole(picture, unpacked, 3 * Number(/\/BitsPerComponent\s+(\d+)/.exec(text)?.[1] ?? 8));
  return /\/ColorSpace\s*\/DeviceGray(?!\w)/.test(text) && /\/BitsPerComponent\s+1(?!\d)/.test(text) && !isWhole(picture, unpacked, 1);
}

/**
 * The file's objects that are only a number, by object number, 0 for one that isn't plainly the current one. The last
 * counts when a file that was edited has two. After a later save with packed objects, one of those may be newer.
 */
function numberObjects(file: Buffer, lastPacked: number): Map<number, number> {
  const numbers = new Map<number, number>();
  const lastSave = file.lastIndexOf("%%EOF", lastPacked);
  for (let at = file.indexOf("obj"); at >= 0; at = file.indexOf("obj", at + 3)) {
    const [, id] = /(?<![\d.-])(\d{1,10})\s+\d+\s*$/.exec(file.toString("latin1", Math.max(0, at - 24), at)) ?? [];
    if (!id) continue;
    const [, value] = /^\s*(\d{1,10})(?:\.0*)?\s*(?:%[^\r\n]*\s*)?endobj/.exec(file.toString("latin1", at + 3, at + 131)) ?? [];
    numbers.set(Number(id), at < lastSave ? 0 : Number(value ?? 0));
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
  const [, filters = ""] = /\/(?:Filter|F)\s*(?:\[\s*)?((?:\/\w+\s*)+)/.exec(dictionary?.text ?? "") ?? [];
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

/** What an image takes to decode: `most` at its worst moment, `kept` while its page's other images are decoded, and `left` once they all are. */
export type ImageBytes = { kept: number; most: number; left: number };
/** `unpacked` is what its samples take before they're made into pixels, and `unpacking` the most while they're unpacked. */
type Samples = { unpacked: number; unpacking: number };

/** What an image takes at a number of pixels. `size` is what its data unpacks to, 0 when that isn't known. */
type Kind = (pixels: number, size: number) => ImageBytes & Samples;

/** An image's kind, read from its dictionary once. `head` is how its data starts. Measured on pdf.js 5.6. */
function kindOf(text: string, head: Buffer): Kind {
  const own = /\/DCT/.test(text) ? ownSize(head) : null;
  const isBits = /\/ImageMask\s+true|\/JBIG2Decode|\/CCF|\/CCITTFaxDecode/.test(text);
  const bits = isBits ? 1 : Number(/\/(?:BitsPerComponent|BPC)\s+(\d+)/.exec(text)?.[1] ?? 8) || 8;
  // Data may be cut short, so a colour space given by name counts too.
  const named = /\/(?:ColorSpace|CS)\s*\/(?:Device)?(?:(CMYK)|RGB)/.exec(text);
  const isGrown = /\/Predictor\s+(?:[2-9]|1\d)|\/LZW|\/RunLengthDecode|\/RL(?!\w)/.test(text);
  const rows = 32 * [...text.matchAll(/\/Columns\s+(\d+)/g)].reduce((most, [, columns]) => Math.max(most, Number(columns)), 0);
  const isPlainSpace = !/\/(?:ColorSpace|CS)\s*(?:\[|\d)/.test(text);
  const isAsStored = !/\/Decode\s*\[/.test(text);
  return (pixels, size) => {
    const counted = size > 0 ? Math.round((size * 8) / (pixels * bits)) : bits === 1 ? 1 : 4;
    const channels = own?.channels || Math.max(1, counted, named ? (named[1] ? 4 : 3) : 0);
    const raw = (pixels * channels * bits) / 8;
    // These unpack into a buffer that doubles until it fits, beside the data they undo, which is copied once more as it grows.
    const buffer = isGrown ? 2 ** Math.ceil(Math.log2(raw)) : raw;
    const held = isGrown ? 2 * buffer : raw;
    const unpacking = rows + (isGrown ? 2.5 * buffer : raw + (own ? 2 * own.samples : raw));
    // Black and white is handed over packed, and spread out when it's read, maybe while another is still being decoded.
    if (bits === 1 && channels === 1 && isPlainSpace) {
      return { kept: buffer + pixels, left: buffer + pixels, most: Math.max(unpacking, held + pixels), unpacked: held + pixels, unpacking };
    }
    // Samples that aren't bytes are spread out first. Only plain colours are handed over as they are, the rest as 3 bytes a pixel.
    const unpacked = held + (bits === 8 ? 0 : pixels * channels * (bits < 8 ? 1 : 2));
    const made = bits === 8 && channels === 3 && isAsStored ? 0 : 3 * pixels;
    // A grey JPEG is made colour while it's still being decoded.
    const making = unpacked + made + (own?.channels === 1 ? 2 * own.samples : 0);
    const kept = Math.max(buffer, 3 * pixels);
    return { kept, left: kept, most: Math.max(unpacking, making), unpacked, unpacking };
  };
}
const imageBytes = (text: string, pixels: number) => kindOf(text, Buffer.alloc(0))(pixels, 0);

/** How many pixels an image is sent at. */
const sentPixels = (width: number, height: number) => (width * height) / Math.ceil(Math.max(width, height, 1) / PAGE_MAX_SIDE) ** 2;
/** Made ready to send, a pixel takes 3 bytes, once as pixels, once as a copy of them and once packed. */
const SENDING_BYTES = 9;

/** The most of each. */
export const mostOf = (all: ImageBytes[]): ImageBytes =>
  all.reduce((most, image) => ({ kept: Math.max(most.kept, image.kept), most: Math.max(most.most, image.most), left: Math.max(most.left, image.left) }), { kept: 0, most: 0, left: 0 });

/** What a page's images take at once: while they're decoded, beside the one that takes most, or while they're made ready to send. */
export function pageBytes(images: (ImageBytes & { width: number; height: number })[]): number {
  let [kept, extra, left, sent] = [0, 0, 0, 0];
  for (const { width, height, ...image } of images) {
    kept += image.kept;
    extra = Math.max(extra, image.most - image.kept);
    left += image.left;
    sent += sentPixels(width, height);
  }
  return Math.max(kept + extra, left + SENDING_BYTES * Math.min(sent, PAGE_MAX_SIDE ** 2));
}

/** An inline image's dictionary is between these two words, and at most this long. */
const INLINE_WORDS = /\bBI(?=[\s\0/%])|\bID[\s\0]/g;
const MAX_INLINE_DICTIONARY = 400;

/** The images drawn inline: each one's dictionary, and where its data starts. */
function* inlineImages(text: string): Generator<{ raw: string; data: number }> {
  let starts: number[] = [];
  for (const { 0: word, index } of text.matchAll(INLINE_WORDS)) {
    if (word === "BI") {
      starts.push(index + 2);
      while (index - starts[0]! > MAX_INLINE_DICTIONARY) starts.shift();
      continue;
    }
    const start = starts.find((from) => index - from <= MAX_INLINE_DICTIONARY);
    starts = [];
    if (start !== undefined) yield { raw: text.slice(start, index), data: index + word.length };
  }
}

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
  let [measuredInline, unpackedInline] = [0, 0];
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
      hasInline ||= !inlineImages(text).next().done;
      tail = text.slice(-OVERLAP);
    });
    if (!hasInline) continue;
    // Few streams draw one, so only those are held whole.
    await unpackedSize(stream, limit, (piece) => pieces.push(piece));
    const content = Buffer.concat(pieces);
    const images: (ImageBytes & { width: number; height: number })[] = [];
    /** Where the data packed as text ends, by its last character, and how much of it was read. */
    const ends = new Map<string, number>();
    let readAsText = 0;
    for (const { raw, data } of inlineImages(content.toString("latin1"))) {
      const text = plainDictionary(`<<${raw}\n>>`) ?? raw;
      const [width, height] = [WIDTHS, HEIGHTS].map((pattern) => Math.max(0, ...[...text.matchAll(pattern)].map(([, stated]) => Number(stated) || 0))) as [number, number];
      const pixels = width * height;
      inline.hasOversize ||= pixels > MAX_IMAGE_PIXELS;
      if (pixels === 0 || pixels > MAX_IMAGE_PIXELS) continue;
      const image: PdfStream = { dictionary: { id: -1, isSureId: true, text, from: 0 }, data: content.subarray(data) };
      const mark = /\/(?:ASCIIHexDecode|AHx)(?!\w)/.test(text) ? ">" : /\/(?:ASCII85Decode|A85)(?!\w)/.test(text) ? "~" : null;
      if (mark) {
        if ((ends.get(mark) ?? -1) < data) ends.set(mark, (content.indexOf(mark, data) + 1 || content.length + 1) - 1);
        image.data = content.subarray(data, ends.get(mark)! + 1);
        readAsText += image.data.length;
      }
      const take = async (): Promise<ImageBytes> => {
        // Pictures drawn one after another don't share their data, so this is a page that can't be measured.
        if (readAsText > 2 * content.length) return { kept: 0, most: Infinity, left: 0 };
        if (measuredInline >= MAX_MEASURED_INLINE || unpackedInline > MAX_MEASURED_IMAGE_BYTES) return imageBytes(text, pixels);
        measuredInline += 1;
        return measured(image, pixels, (size) => (unpackedInline += size));
      };
      const { kept, most, left } = await take();
      // pdf.js hands a small one over at 4 bytes a pixel. One can't have a mask of its own.
      images.push({ width, height, kept: kept + pixels, left: left + pixels, most: /\/S?Mask\s+\d/.test(text) ? Infinity : most + pixels });
    }
    inline.mostBytes = Math.max(inline.mostBytes, pageBytes(images));
  }
  return inline;
}

/** What an image takes if it has this many pixels. */
type AtSize = (pixels: number) => ImageBytes;

/** The most bytes a pixel's samples are: of four colours, when it doesn't name its own. */
function bytesAPixel(text: string): number {
  const bits = Number(/\/(?:BitsPerComponent|BPC)\s+(\d+)(?!\s+\d+\s+R)/.exec(text)?.[1] ?? 8) || 8;
  return (bits * (/\/(?:ColorSpace|CS)\s*\/(?:Device)?RGB/.test(text) ? 3 : 4)) / 8;
}

/** Unpacks an image's data to see what it takes, refused when that's more than its stated size can hold. */
async function measured(image: PdfStream, pixels: number, onSize?: (size: number) => void): Promise<ImageBytes & Samples & { at?: AtSize }> {
  const text = image.dictionary?.text ?? "";
  // Only deflated data can be measured, so what's around another filter can't be known.
  if (/\/BrotliDecode|\/(?:LZW|RL|LZWDecode|RunLengthDecode)\s*\/(?:\w+Decode|Fl|DCT|CCF)(?!\w)/.test(text)) return { kept: 0, left: 0, most: Infinity, unpacked: 0, unpacking: Infinity };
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
  const own = size || (isPlain ? image.data.length : 0);
  const [kind, most] = [kindOf(text, head), bytesAPixel(text)];
  const at = (count: number) => kind(count, Math.min(own, most * count));
  return { ...kind(pixels, size || (isPlain ? Math.min(own, 4 * pixels) : 0)), at };
}

/** What a picture and its mask take: decoded side by side, then made at the larger size of the two and 4 bytes a pixel, and sent like that. */
function maskedBytes(picture: Sized, alone: Samples, matte: Sized, mask: Samples): ImageBytes {
  const [across, down] = [Math.max(picture.width, matte.width), Math.max(picture.height, matte.height)];
  const pixels = picture.width * picture.height;
  const left = 4 * across * down;
  const beside = alone.unpacked + left;
  const resized = across * down > pixels ? 3 * pixels : 0;
  const sending = left + SENDING_BYTES * sentPixels(across, down);
  return { kept: beside + mask.unpacked, left, most: Math.max(alone.unpacking, beside + mask.unpacking, beside + mask.unpacked + resized, sending) };
}

/** More pictures whose size isn't found than this aren't told apart. */
const MAX_UNSIZED = 50;
/** An 8-bit image in four colours. */
export const AS_FOUR_COLOURS: AtSize = (pixels) => ({ kept: 4 * pixels, most: 8 * pixels, left: 4 * pixels });

/**
 * `takes` is without the masks in `masks`, and `masked` with them, for the sizes that have one. `unsized` is for the pictures
 * whose size isn't in the file's plain bytes: any of a page's may be one of them.
 */
export type ImageSizes = { unsized: AtSize[]; takes: Map<string, ImageBytes>; masked: Map<string, ImageBytes>; masks: KeptMask[] };

/**
 * What the file's images take to decode, by "width height": the most of those that share a size. Refuses a PDF whose images
 * are more than their dictionaries say, before one is decoded: a picture larger than the cap by its own size, or data that
 * unpacks to more than its stated size can hold. An image over the cap by its dictionary is never decoded, so it's left to
 * the caller.
 */
export async function checkImageSizes(bytes: Uint8Array): Promise<ImageSizes> {
  const takes = new Map<string, ImageBytes>();
  const masked = new Map<string, ImageBytes>();
  const masks: KeptMask[] = [];
  const unsized: AtSize[] = [];
  const candidates: (KeptMask & { picture: Sized; alone: Samples; mask: Sized })[] = [];
  /** What each image takes and unpacks to, by where its dictionary is. A mask is an image of the file too. */
  const found = new Map<number, Samples & { size: number }>();
  const count = (sizes: Map<string, ImageBytes>, key: string, image: ImageBytes) => sizes.set(key, mostOf([image, ...(sizes.has(key) ? [sizes.get(key)!] : [])]));
  /** By where its dictionary is. Many pictures may share one. */
  const matteTakes = new Map<number, ImageBytes & Samples>();
  let total = 0;
  const take = async (stream: PdfStream, pixels: number): Promise<ImageBytes & Samples & { at?: AtSize }> =>
    total > MAX_MEASURED_IMAGE_BYTES ? imageBytes(stream.dictionary?.text ?? "", pixels) : measured(stream, pixels, (size) => (total += size));
  for (const image of pdfImages(bytes)) {
    const { width, height, isSure, mattes } = image;
    writeSize(bytes, image);
    // One that gives two sizes may be decoded at the smaller.
    const pixels = isSure ? width * height : Math.min(width * height, MAX_IMAGE_PIXELS);
    if (pixels > MAX_IMAGE_PIXELS) continue;
    const before = total;
    const alone = await take(image, pixels);
    if (image.dictionary) found.set(image.dictionary.from, { unpacked: alone.unpacked, unpacking: alone.unpacking, size: total - before });
    if ((pixels === 0 || !isSure) && unsized.length <= MAX_UNSIZED) unsized.push((unsized.length < MAX_UNSIZED && alone.at) || AS_FOUR_COLOURS);
    if (pixels === 0) continue;
    const key = `${width} ${height}`;
    count(takes, key, alone);
    const [mask, ...others] = image.masks;
    // Of two masks, or two that share a number, it isn't known which one counts.
    if (mask?.streams.length === 1 && others.length + mattes.length === 0 && isSure) {
      candidates.push({ picture: image, alone, mask: mask.streams[0]!, at: mask.at, size: key });
    }
    for (const matte of mattes) {
      const own = matte.width * matte.height;
      writeSize(bytes, matte);
      if (!matte.isSure || own === 0 || own > MAX_IMAGE_PIXELS) {
        count(takes, key, { kept: 0, left: 0, most: Infinity });
        continue;
      }
      const from = matte.dictionary!.from;
      const taken = matteTakes.get(from) ?? (await take(matte, own));
      matteTakes.set(from, taken);
      count(takes, key, maskedBytes(image, alone, matte, taken));
    }
  }
  // Measured by now, also a mask that's behind its picture in the file.
  for (const { picture, alone, mask, at, size } of candidates) {
    const own = found.get(mask.dictionary?.from ?? -1);
    if (!own || !isPlainMask(mask, picture, own.size) || mayBeCutShort(picture, found.get(picture.dictionary?.from ?? -1)?.size ?? 0)) continue;
    count(masked, size, maskedBytes(picture, alone, mask, own));
    masks.push({ at, size });
  }
  for (const size of masked.keys()) count(masked, size, takes.get(size)!);
  return { takes, masked, masks, unsized };
}
