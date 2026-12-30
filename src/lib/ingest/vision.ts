import type { WorkersAiRunner } from "../embeddings/workers-ai-embed";
import { UploadFailure } from "./error-codes";
import { pipeTables } from "./pipe-tables";

/**
 * Reads images and scanned pages. Chosen on measured accuracy over the Brightwell images and
 * scans (decision 0009): exact tables, every org-chart name and its reporting lines.
 */
export const VISION_MODEL = "@cf/mistralai/mistral-small-3.1-24b-instruct";
const VISION_MAX_TOKENS = 4_096;
/** Pages are scaled down by whole steps until their long side fits; the model downsizes larger images itself. */
export const PAGE_MAX_SIDE = 2_048;

export const VISION_PROMPT =
  "Read this image for a company search index. First transcribe every piece of text exactly as written. " +
  "If it contains a table, write it as a markdown table with every row and every column, copying each cell exactly. " +
  'If it is a diagram or organization chart, then also list every connection between boxes as one line each, in the form "<person or box> reports to <person or box>" for org charts or "<from> -> <to>" for other diagrams. ' +
  "Output only this content.";

export type ImageMime = "image/png" | "image/jpeg" | "image/webp";

/** The image type its bytes say, or null. The extension alone is never trusted. */
export function sniffImage(bytes: Uint8Array): ImageMime | null {
  const at = (offset: number, ...values: number[]) => values.every((value, index) => bytes[offset + index] === value);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) {
    return "image/png";
  }
  if (at(0, 0xff, 0xd8, 0xff)) {
    return "image/jpeg";
  }
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) {
    return "image/webp";
  }
  return null;
}

/** Base64 in slices of whole 3-byte groups, so no binary string of the full image is ever built. */
function base64(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let index = 0; index < bytes.length; index += 0x6000) {
    parts.push(btoa(String.fromCharCode(...bytes.subarray(index, index + 0x6000))));
  }
  return parts.join("");
}

/** The model's reply ran out before the picture's text did. An upload says its text is too long. */
export class PictureCutOff extends UploadFailure {
  constructor() {
    super("TEXT_TOO_LARGE");
  }
}

/** The model's transcription of one image. A malformed reply throws so the step retries. */
export async function readImageText(ai: WorkersAiRunner, mime: ImageMime, bytes: Uint8Array): Promise<string> {
  const reply = (await ai.run(VISION_MODEL, {
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: VISION_PROMPT },
          { type: "image_url", image_url: { url: `data:${mime};base64,${base64(bytes)}` } },
        ],
      },
    ],
    max_tokens: VISION_MAX_TOKENS,
  })) as { response?: unknown; usage?: { completion_tokens?: unknown } } | null;
  if (typeof reply?.response !== "string") {
    throw new Error("vision model returned no text");
  }
  // A reply that used every token was cut off; indexing half a page would hide that.
  if (typeof reply.usage?.completion_tokens === "number" && reply.usage.completion_tokens >= VISION_MAX_TOKENS) {
    throw new PictureCutOff();
  }
  const read = reply.response
    .trim()
    .replace(/^```[a-z]*\n([\s\S]*?)\n```$/, "$1")
    .trim();
  // Asked for Markdown tables, the model sometimes writes bare "a | b" lines.
  return pipeTables(read).text;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(parts: Uint8Array[]): number {
  let c = 0xffffffff;
  for (const part of parts) {
    for (const byte of part) {
      c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function u32(value: number): Uint8Array {
  return new Uint8Array([value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255]);
}

function pngChunk(type: string, data: Uint8Array): Uint8Array[] {
  const name = new TextEncoder().encode(type);
  return [u32(data.length), name, data, u32(crc32([name, data]))];
}

export type Pixels = { data: Uint8ClampedArray | Uint8Array; width: number; height: number; channels: number };
/** A picture as its strips, top to bottom, each as its tiles, left to right. Uncut, it's one strip of one tile. */
export type Picture<T> = T[][];

/** Whether data has the size it should, or ends in the last tenth of it, as a careless writer leaves it. More missing isn't the page. */
export const isNearlyWhole = (data: ArrayLike<number>, bytes: number) => data.length <= bytes && data.length >= 0.9 * bytes;

/** Brightness in 16 steps, and how close to the colour behind it a part of a picture is lost. */
const STEP = 16;
const NEAR = 64;
/** Below this a pixel is a soft edge or a shadow, not a part of the picture to read. */
const MIN_ALPHA = 64;

/**
 * The grey to put behind a tile's see-through parts: white, as on the page, unless parts of it would be lost on that, like
 * writing made for a dark slide. Then the grey that fewest parts are lost on. Null when all of it is see-through, or none:
 * it keeps its own colours.
 */
function backdropOf({ data, channels }: Pixels): number | null {
  if (channels !== 4) return null;
  const counts = new Array<number>(256 / STEP).fill(0);
  let [covered, hidden, seen] = [0, 0, 0];
  for (let at = 0; at < data.length; at += 4) {
    const alpha = data[at + 3]!;
    if (alpha < 255) hidden += 1;
    if (alpha > 0) seen += 1;
    if (alpha < MIN_ALPHA) continue;
    covered += 1;
    counts[Math.floor((0.299 * data[at]! + 0.587 * data[at + 1]! + 0.114 * data[at + 2]!) / STEP)]! += 1;
  }
  if (hidden === 0 || seen === 0) return null;
  // Past a hundredth of the picture a shade counts as much as any other, so a few words count like a large area does.
  const weights = counts.map((count) => Math.min(count, Math.ceil(covered / 100)));
  const lost = (grey: number) => weights.reduce((sum, weight, step) => sum + weight * Math.max(0, NEAR - Math.abs((step + 0.5) * STEP - grey)), 0);
  return [0, 192, 128, 64].reduce((best, grey) => (lost(grey) < lost(best) ? grey : best), 255);
}

/**
 * Decoded page pixels (1 grey, 3 RGB or 4 RGBA channels) as a PNG, box-averaged down by a whole
 * factor until the long side is at most 2,048 px. What's see-through is white, or a grey its
 * parts can be told from. Strips are all of one width, and a strip's tiles of one height. It's in colour if any tile is. Tiles
 * are read in place, never copied together.
 */
export async function encodePng(strips: Picture<Pixels>): Promise<Uint8Array> {
  const widthOf = (tiles: Pixels[]) => tiles.reduce((total, tile) => total + tile.width, 0);
  const width = widthOf(strips[0] ?? []);
  const isValid = (tiles: Pixels[]) =>
    widthOf(tiles) === width &&
    tiles.every(({ data, width: across, height, channels }) => height === tiles[0]!.height && [1, 3, 4].includes(channels) && height >= 1 && (data.length >= across * height * channels || isNearlyWhole(data, across * height * channels)));
  if (width < 1 || !strips.every(isValid)) {
    throw new UploadFailure("CORRUPT_FILE");
  }
  const rows = strips.flatMap((tiles) => Array.from({ length: tiles[0]!.height }, (_, y) => ({ tiles, y })));
  const height = rows.length;
  const step = Math.max(1, Math.ceil(Math.max(width, height) / PAGE_MAX_SIDE));
  const outWidth = Math.floor(width / step);
  const outHeight = Math.floor(height / step);
  const outChannels = strips.flat().every(({ channels }) => channels === 1) ? 1 : 3;
  const backdrops = new Map(strips.flat().map((tile) => [tile, backdropOf(tile)]));
  const stride = outWidth * outChannels + 1;
  const raw = new Uint8Array(outHeight * stride);
  const area = step * step;
  const sums = new Uint32Array(outWidth * outChannels);
  for (let y = 0; y < outHeight; y += 1) {
    sums.fill(0);
    for (const { tiles, y: tileRow } of rows.slice(y * step, (y + 1) * step)) {
      let left = 0;
      for (const tile of tiles) {
        const { data, width: across, channels } = tile;
        const behind = backdrops.get(tile) ?? null;
        const start = tileRow * across * channels;
        const end = start + Math.min(across, outWidth * step - left) * channels;
        // Grey is the same in every colour.
        const colour = channels === 1 ? 0 : 1;
        let to = Math.floor(left / step) * outChannels;
        let room = step - (left % step);
        for (let from = start; from < end; from += channels) {
          for (let c = 0; c < outChannels; c += 1) {
            const value = data[from + c * colour]! | 0;
            sums[to + c]! += behind === null ? value : behind + Math.round(((value - behind) * (data[from + 3]! | 0)) / 255);
          }
          room -= 1;
          if (room === 0) {
            to += outChannels;
            room = step;
          }
        }
        left += across;
      }
    }
    for (let at = 0; at < sums.length; at += 1) {
      raw[y * stride + 1 + at] = Math.round(sums[at]! / area);
    }
  }
  const compressed = new Uint8Array(
    await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer(),
  );
  const header = new Uint8Array([...u32(outWidth), ...u32(outHeight), 8, outChannels === 3 ? 2 : 0, 0, 0, 0]);
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    ...pngChunk("IHDR", header),
    ...pngChunk("IDAT", compressed),
    ...pngChunk("IEND", new Uint8Array()),
  ];
  const png = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    png.set(part, offset);
    offset += part.length;
  }
  return png;
}
