import { Buffer } from "node:buffer";
import { Readable, pipeline } from "node:stream";
import { constants, createInflate } from "node:zlib";

import { UploadFailure } from "./error-codes";

/** A PDF's streams and their dictionaries, read from the file's plain bytes. Nothing here decodes a picture. */

/** Everything but images, unpacked. */
export const MAX_DECODED_BYTES = 128 * 1024 * 1024;
/** Longer than any dictionary, also one with a palette written into it. */
const MAX_DICTIONARY_BYTES = 64 * 1024;

export type Dictionary = {
  /** Its object's number. */
  id: string;
  /** Its text, one character per byte, and where that starts in the file. */
  text: string;
  from: number;
};
/** `dictionary` is null when it can't be found. `data` is empty for a stream that starts inside another one's data. */
export type PdfStream = { dictionary: Dictionary | null; data: Buffer };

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
      const from = start + index + head.length;
      // Read again, so that what's kept isn't a piece of a much longer text.
      return { id: id!, text: file.toString("latin1", from, end), from };
    }
  }
  return null;
}

const isSpace = (byte: number | undefined) => byte === 0x20 || (byte !== undefined && byte >= 0x09 && byte <= 0x0d) || byte === 0;

/** Every stream in the file, found by its keyword: nothing is decoded. No byte is searched or handed out more than a few times. */
export function* pdfStreams(file: Buffer): Generator<PdfStream> {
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

/** What a dictionary says, by key: the value as it's written, and where that starts in `text`. The last one counts, as for pdf.js. */
export function entriesOf(text: string): Map<string, { value: string; at: number }> {
  const entries = new Map<string, { value: string; at: number }>();
  let depth = 0;
  let parens = 0;
  let isComment = false;
  let key: string | null = null;
  let from = 0;
  const close = (end: number) => {
    if (key === null) return;
    const written = text.slice(from, end);
    entries.set(key, { value: written.trim(), at: from + written.length - written.trimStart().length });
    key = null;
  };
  for (const { 0: token, index } of text.matchAll(/\\[^]|[()%\r\n[\]]|<<|>>|<[\da-fA-F\s]*>?|\/[^\s()<>[\]{}/%]*/g)) {
    if (isComment) isComment = !/[\r\n]/.test(token);
    else if (token === "(") parens += 1;
    else if (token === ")") parens -= 1;
    else if (parens > 0) continue;
    else if (token === "%") isComment = true;
    else if (token === "<<" || token === "[") depth += 1;
    else if (token === ">>" || token === "]") {
      if (depth === 1) close(index);
      depth -= 1;
    } else if (depth === 1 && token.startsWith("/")) {
      // A name right after a key is its value. Any other starts the next key.
      if (key !== null && text.slice(from, index).trim() === "") continue;
      close(index);
      key = plainName(token);
      from = index + token.length;
    }
  }
  return entries;
}

/** A name without its slash, as pdf.js reads it. */
export const plainName = (name: string) => name.slice(1).replace(/#([\da-fA-F]{2})/g, (_, code: string) => String.fromCharCode(parseInt(code, 16)));

/** The start of each of the file's objects that isn't a stream, by number: a size, a colour space. The last one counts, as in a file that was edited. */
export function plainObjects(file: Buffer): Map<string, string> {
  const objects = new Map<string, string>();
  let after = 0;
  for (let at = file.indexOf("endobj"); at >= 0; at = file.indexOf("endobj", at + 6)) {
    const start = Math.max(after, after + file.subarray(after, at).lastIndexOf(" obj") - 20);
    const [, id, value] = /(\d+)\s+\d+\s+obj\s*([^]*)$/.exec(file.toString("latin1", start, Math.min(at, start + 1_024))) ?? [];
    if (id) objects.set(id, value!.trim());
    after = at + 6;
  }
  return objects;
}

/** One that can't be identified counts as an image, of unknown size, so a page never loses one without a word. */
export const isImage = ({ dictionary }: PdfStream) => dictionary === null || /\/Subtype\s*\/Image(?!\w)/.test(dictionary.text);

export const bufferOf = (bytes: Uint8Array) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);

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
export function unwrapped({ dictionary, data }: PdfStream): Buffer {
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

/** One layer of deflated data, piece by piece. Damaged data ends the stream there, as it does for pdf.js, which then reads the file or refuses it. */
async function* inflated(source: Iterable<Buffer> | AsyncIterable<Buffer>, onSize: (size: number) => void): AsyncGenerator<Buffer> {
  const inflate = createInflate({ finishFlush: constants.Z_SYNC_FLUSH, chunkSize: 64 * 1024 });
  // An error reaches the loop below.
  pipeline(Readable.from(source), inflate, () => {});
  try {
    for await (const piece of inflate as AsyncIterable<Buffer>) {
      onSize(piece.length);
      yield piece;
    }
  } catch (error) {
    if (error instanceof UploadFailure) throw error;
  }
}

const isDeflated = (data: Buffer) => data.length >= 2 && (data[0]! & 0x0f) === 8 && data.readUInt16BE(0) % 31 === 0;

/**
 * What a deflated stream unpacks to, each layer of one packed more than once, refused past `limit`: piece by piece, each of
 * the last shown to `onPiece` and dropped. Any other is one piece, and 0.
 */
export async function unpackedSize(stream: PdfStream, limit: number, onPiece: (piece: Buffer) => void, layers = 1): Promise<number> {
  const data = unwrapped(stream);
  if (!isDeflated(data)) {
    onPiece(data);
    return 0;
  }
  let size = 0;
  const count = (length: number) => {
    size += length;
    if (size > limit) throw new UploadFailure("ARCHIVE_TOO_LARGE");
  };
  let pieces: Iterable<Buffer> | AsyncIterable<Buffer> = [data];
  for (let layer = 0; layer < layers; layer += 1) pieces = inflated(pieces, count);
  for await (const piece of pieces) onPiece(piece);
  return size;
}
