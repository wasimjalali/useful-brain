import { Buffer } from "node:buffer";

import { decodeBytes, inlinePicture, isOversize, isUnsized, type PdfPicture } from "./pdf-pictures";
import { bufferOf, isImage, MAX_DECODED_BYTES, pdfStreams, unpackedSize } from "./pdf-streams";

/**
 * Checks on a PDF's size before pdf.js decodes it, from the file's bytes alone. They're best effort, against accidents and
 * plainly oversize files: what they can't measure they let through, so a normal PDF is never refused for how it's written.
 */

/** The text of one document is at most 1 MB, so a longer file is pages of next to nothing. */
export const MAX_PDF_PAGES = 2_000;
/** One page's drawing or one font, unpacked. pdf.js holds it whole. */
const MAX_STREAM_BYTES = 32 * 1024 * 1024;

/** Longer than an inline image's dictionary, also one with a palette. */
const MAX_INLINE_DICTIONARY = 8 * 1024;

export type InlineImages = {
  /** One is over the cap, so pdf.js leaves it out of its page without a word. */
  hasOversize: boolean;
  /** The most bytes the images that one stream draws inline take to decode. */
  mostBytes: number;
  /** Their sizes, as "width height". */
  sizes: Set<string>;
};

/**
 * Refuses a PDF whose drawings or fonts unpack to more than a Worker can hold, before pdf.js opens it, and returns what
 * its pages draw inline: those images have no dictionary of their own in the file's bytes.
 */
export async function checkDecodedSize(bytes: Uint8Array): Promise<InlineImages> {
  const inline: InlineImages = { hasOversize: false, mostBytes: 0, sizes: new Set() };
  let total = 0;
  for (const stream of pdfStreams(bufferOf(bytes))) {
    if (isImage(stream)) {
      continue;
    }
    const layers = stream.dictionary!.text.match(/\/Fl(?:ateDecode)?(?!\w)/g)?.length ?? 1;
    const limit = Math.min(MAX_STREAM_BYTES, MAX_DECODED_BYTES - total);
    let tail = "";
    let hasInline = false;
    const findInline = (piece: Buffer) => {
      const text = tail + piece.toString("latin1");
      hasInline ||= /\bBI\s/.test(text);
      tail = text.slice(-3);
    };
    total += await unpackedSize(stream, limit, findInline, layers);
    if (!hasInline) continue;
    // Few streams draw one, so only those are held whole.
    const pieces: Buffer[] = [];
    await unpackedSize(stream, limit, (piece) => pieces.push(piece), layers);
    const pictures = inlinePictures(Buffer.concat(pieces));
    inline.hasOversize ||= pictures.some(isOversize);
    for (const { width, height } of pictures) inline.sizes.add(`${width} ${height}`);
    inline.mostBytes = Math.max(inline.mostBytes, await decodeBytes(pictures.filter((picture) => !isOversize(picture))));
  }
  return inline;
}

/** The images a drawing holds between "BI", "ID" and their data. */
function inlinePictures(content: Buffer): PdfPicture[] {
  const text = content.toString("latin1");
  const pictures: PdfPicture[] = [];
  /** Where each "BI" since the last image ended: words of a text may be one too. */
  let starts: number[] = [];
  const marks = [...text.matchAll(/\b(BI|ID)\s/g)];
  for (const [index, { 0: mark, 1: kind, index: at }] of marks.entries()) {
    if (kind === "BI") {
      starts.push(at + mark.length);
      continue;
    }
    const data = content.subarray(at + mark.length, marks.slice(index + 1, index + 2)[0]?.index);
    const near = [starts.at(-1), starts[0]].filter((start) => start !== undefined && at - start <= MAX_INLINE_DICTIONARY) as number[];
    const picture = near.map((start) => inlinePicture(text.slice(start, at), data)).find((found) => !isUnsized(found));
    if (picture) {
      pictures.push(picture);
      starts = [];
    }
  }
  return pictures;
}
