import { Buffer } from "node:buffer";

import { bufferOf, entriesOf, isImage, pdfStreams, plainName, plainObjects, unpackedSize, unwrapped, type PdfStream } from "./pdf-streams";
import { PAGE_MAX_SIDE } from "./vision";

/**
 * What a PDF's pictures take to decode, worked out from their dictionaries before pdf.js (5.6) decodes one. It decodes all
 * of a page's pictures at once, each with its own copy of its mask, and draws one that has a mask at the larger size of the
 * two, at 4 bytes a pixel. So a small picture can take as much as its mask does.
 */

/** The largest image pdf.js will decode: a 300 dpi A4 or Letter scan is about 8.7 million pixels, a standard phone photo (4032 x 3024) 12.19. */
export const MAX_IMAGE_PIXELS = 12_200_000;
/** The most a page's images may add up to when they're read. */
export const MAX_PAGE_PIXELS = 2 * MAX_IMAGE_PIXELS;

/** All a Worker has, what its code and data take of that beside the file, and how often the file itself is held. */
const WORKER_BYTES = 128 * 1024 * 1024;
const OTHER_BYTES = 24 * 1024 * 1024;
const FILE_COPIES = 2;
/** What a page's pictures may take at once, with those on their way to the model. */
export const pictureBudget = (fileBytes: number) => WORKER_BYTES - OTHER_BYTES - FILE_COPIES * fileBytes;

/** What a pixel can take at most, 4 channels of 16 bits, and what an image can take over that (a filter byte per row). */
const MAX_PIXEL_BYTES = 8;
const IMAGE_SLACK_BYTES = 64 * 1024;
/** Enough of a packed JPEG to hold the size it gives itself, which comes after its camera and colour details. */
const MAX_HEAD_BYTES = 1024 * 1024;

/** Memory: `kept` until the page's other pictures are decoded too, and `extra` for a moment, one at a time. */
type Take = { kept: number; extra: number };
const TOO_MUCH = { kept: Infinity, extra: 0, samples: Infinity, left: Infinity, sent: 0 };
/** "rgb" and "grey" are the colour spaces pdf.js can hand over as they are. */
type Colours = { kind: "rgb" | "grey" | "other"; /** 0 when they aren't in the file's plain bytes. */ channels: number };
/** A picture or a mask, as its dictionary describes it. A size is 0 when it isn't given, and NaN when it isn't in the file's plain bytes. */
type Layer = {
  stream: PdfStream;
  width: number;
  height: number;
  bits: number;
  isStencil: boolean;
  isInverted: boolean;
  colours: Colours;
  filters: string[];
  hasPredictor: boolean;
  /** The bytes a filter takes for one row, by its own settings. */
  rowBytes: number;
  data?: Promise<LayerData>;
};
/** `samples` is what of it is the picture itself, and `kept` also what it was unpacked from. */
type LayerData = Take & { width: number; height: number; channels: number; samples: number };
/** Where a value is in the file. */
type Place = { at: number; length: number };
export type PdfPicture = Layer & {
  /** "colours" makes some of the picture's own colours see-through. "unknown" is one that can't be found. */
  mask: Layer | "none" | "colours" | "unknown";
  /** Where its width and height are, or null when the file doesn't show them. */
  places: [Place, Place] | null;
};

const FILTER_NAMES = new Map(
  Object.entries({ Fl: "FlateDecode", LZW: "LZWDecode", RL: "RunLengthDecode", A85: "ASCII85Decode", AHx: "ASCIIHexDecode", CCF: "CCITTFaxDecode", DCT: "DCTDecode" }),
);
const TEXT_FILTERS: ReadonlySet<string> = new Set(["ASCII85Decode", "ASCIIHexDecode", "Crypt"]);
const REFERENCE = /^(\d+)\s+\d+\s+R$/;
const referenced = (value = "") => REFERENCE.exec(value)?.[1] ?? null;
type Entries = ReturnType<typeof entriesOf>;

/** Reads what dictionaries say, and what they refer to elsewhere in the file. */
class DictionaryReader {
  #objects: Map<string, string> | null = null;
  /** The channels of each colour profile, by its object's number. */
  readonly #profiles = new Map<string, number>();

  constructor(private readonly file: Buffer | null) {}

  addProfile({ dictionary }: PdfStream): void {
    const channels = /\/N\s+(\d+)/.exec(dictionary?.text ?? "")?.[1];
    if (channels) this.#profiles.set(dictionary!.id, Number(channels));
  }

  resolve(value = ""): string {
    const id = referenced(value);
    if (id === null || this.file === null) return value;
    this.#objects ??= plainObjects(this.file);
    return this.#objects.get(id) ?? value;
  }

  /** The value under a key or its short form, which pdf.js looks for first. */
  value(entries: Entries, long: string, short = long): string {
    return this.resolve((entries.get(short) ?? entries.get(long))?.value);
  }

  #size(value: string): number {
    if (value === "") return 0;
    return /^\+?[\d.]+$/.test(value) ? Math.ceil(Number(value)) : NaN;
  }

  #colours(value: string): Colours {
    const family = /^\[?\s*\/(\w+)/.exec(value)?.[1] ?? "";
    if (/^(?:DeviceRGB|RGB)$/.test(family)) return { kind: "rgb", channels: 3 };
    if (/^(?:DeviceGray|G)$/.test(family)) return { kind: "grey", channels: 1 };
    if (/^(?:CalRGB|Lab)$/.test(family)) return { kind: "other", channels: 3 };
    if (/^(?:DeviceCMYK|CMYK)$/.test(family)) return { kind: "other", channels: 4 };
    if (/^(?:CalGray|Indexed|I|Separation)$/.test(family)) return { kind: "other", channels: 1 };
    if (family === "DeviceN") return { kind: "other", channels: this.resolve(value.replace(/^\[\s*\/DeviceN\s*/, "")).split("]")[0]!.split("/").length - 1 };
    const channels = (family === "ICCBased" && this.#profiles.get(/(\d+)\s+\d+\s+R/.exec(value)?.[1] ?? "")) || 0;
    return { kind: channels === 3 ? "rgb" : channels === 1 ? "grey" : "other", channels };
  }

  layer(stream: PdfStream, entries: Entries): Layer {
    const filters = [...this.value(entries, "Filter", "F").matchAll(/\/[^\s()<>[\]{}/%]+/g)].map(([name]) => FILTER_NAMES.get(plainName(name)) ?? plainName(name));
    const settings = this.value(entries, "DecodeParms", "DP");
    const setting = (key: string, otherwise: number) => {
      const stated = [...settings.matchAll(new RegExp(`/${key}\\s+(\\d+)`, "g"))].map(([, value]) => Number(value));
      return stated.length > 0 ? Math.max(...stated) : otherwise;
    };
    const isStencil = this.value(entries, "ImageMask", "IM") === "true";
    const isFax = filters.includes("CCITTFaxDecode");
    const hasPredictor = setting("Predictor", 1) > 1;
    const row = Math.ceil((setting("Columns", 1) * setting("Colors", 1) * setting("BitsPerComponent", 8)) / 8);
    return {
      stream,
      width: this.#size(this.value(entries, "Width", "W")),
      height: this.#size(this.value(entries, "Height", "H")),
      bits: isStencil || filters.includes("JBIG2Decode") ? 1 : this.#size(this.value(entries, "BitsPerComponent", "BPC")) || 8,
      isStencil,
      isInverted: entries.has("Decode") || entries.has("D"),
      colours: isStencil ? { kind: "grey", channels: 1 } : this.#colours(this.value(entries, "ColorSpace", "CS")),
      filters,
      hasPredictor,
      // A fax decoder keeps two rows of 4-byte numbers.
      rowBytes: isFax ? 8 * setting("Columns", 1_728) : hasPredictor ? row : 0,
    };
  }
}

/** Every image in the file, with its mask. An image is a stream, and a stream never sits inside another object, so all are in the plain bytes. */
export function pdfPictures(bytes: Uint8Array): PdfPicture[] {
  const file = bufferOf(bytes);
  const reader = new DictionaryReader(file);
  const images: PdfStream[] = [];
  let hasUnread = false;
  for (const stream of pdfStreams(file)) {
    hasUnread ||= stream.dictionary === null;
    if (isImage(stream)) images.push(stream);
    else reader.addProfile(stream);
  }
  const read = images.map((stream) => ({ stream, entries: entriesOf(stream.dictionary?.text ?? "") }));
  const maskOf = (entries: Entries) => referenced(entries.get("SMask")?.value) ?? referenced(entries.get("Mask")?.value);
  const maskIds = new Set(read.map(({ entries }) => maskOf(entries)));
  // A mask is any stream a picture names as one, whether it says it's an image or not.
  const masks = new Map<string, Layer[]>();
  if (maskIds.size > 1 || !maskIds.has(null)) {
    for (const stream of pdfStreams(file)) {
      const id = stream.dictionary?.id;
      if (id && maskIds.has(id)) masks.set(id, [...(masks.get(id) ?? []), reader.layer(stream, entriesOf(stream.dictionary!.text))]);
    }
  }
  return read.map(({ stream, entries }): PdfPicture => {
    const layer = reader.layer(stream, entries);
    const places = [entries.get("W") ?? entries.get("Width"), entries.get("H") ?? entries.get("Height")].map(
      (entry) => entry && { at: stream.dictionary!.from + entry.at, length: entry.value.length },
    );
    const mask = (): PdfPicture["mask"] => {
      const id = maskOf(entries);
      const isSoft = referenced(entries.get("SMask")?.value) !== null;
      if (!isSoft && reader.value(entries, "Mask").startsWith("[")) return "colours";
      if (id === null) return "none";
      // A file that was edited may hold two under one number, so the larger counts. pdf.js ignores a hard mask that isn't a stencil.
      const layers = (masks.get(id) ?? []).filter(({ isStencil }) => isSoft || isStencil);
      const sized = layers.map((own) => (own.width === 0 || own.height === 0 ? { ...own, width: own.width || layer.width, height: own.height || layer.height } : own));
      if (sized.some(({ width, height }) => Number.isNaN(width * height))) return "unknown";
      if (!masks.has(id) && hasUnread) return "unknown";
      return sized.sort((a, b) => b.width * b.height * b.bits - a.width * a.height * a.bits)[0] ?? "none";
    };
    const isPlaced = places[0] && places[1] && layer.width * layer.height > 0;
    return { ...layer, mask: mask(), places: isPlaced ? [places[0]!, places[1]!] : null };
  });
}

/** The picture an inline image's dictionary describes, with the data that follows it. */
export function inlinePicture(dictionary: string, data: Buffer): PdfPicture {
  const text = `<<${dictionary}>>`;
  const entries = entriesOf(text);
  const layer = new DictionaryReader(null).layer({ dictionary: { id: "", text, from: 0 }, data }, entries);
  if (entries.has("SMask") || entries.has("Mask")) return { ...layer, mask: "unknown", places: null };
  // pdf.js hands a small one over at 4 bytes a pixel, as one with see-through colours.
  return { ...layer, mask: !layer.isStencil && layer.width + layer.height < 200 ? "colours" : "none", places: null };
}

const pixelsOf = ({ width, height }: { width: number; height: number }) => width * height;
/** pdf.js never decodes one over the cap, nor its mask. */
export const isOversize = (picture: PdfPicture | StrayPicture) => pixelsOf(picture) > MAX_IMAGE_PIXELS;
/** Its size isn't in the file's plain bytes. */
export const isUnsized = (picture: PdfPicture) => !(pixelsOf(picture) > 0);

/** The most pixels and samples a JPEG gives itself, which is what a decoder makes room for whatever the PDF says. */
function jpegFrame(data: Buffer): { pixels: number; samples: number; channels: number } {
  const most = { pixels: 0, samples: 0, channels: 0 };
  // The height can also come after the first part of the picture.
  const later = data.indexOf(Uint8Array.of(0xff, 0xdc, 0, 4));
  const laterLines = later < 0 || later + 6 > data.length ? 0 : data.readUInt16BE(later + 4);
  for (const kind of [0xc0, 0xc1, 0xc2]) {
    for (let at = data.indexOf(Uint8Array.of(0xff, kind)); at >= 0; at = data.indexOf(Uint8Array.of(0xff, kind), at + 2)) {
      const channels = data[at + 9] ?? 0;
      if (at + 10 + 3 * channels > data.length || data.readUInt16BE(at + 2) !== 8 + 3 * channels) continue;
      const pixels = Math.max(data.readUInt16BE(at + 5), laterLines) * data.readUInt16BE(at + 7);
      if (pixels <= most.pixels) continue;
      const rates = Array.from({ length: channels }, (_, index) => data[at + 11 + 3 * index]!);
      const [across, down] = [rates.map((rate) => rate >> 4), rates.map((rate) => rate & 15)];
      const shares = rates.map((_, index) => (across[index]! * down[index]!) / (Math.max(...across) * Math.max(...down) || 1));
      Object.assign(most, { pixels, channels, samples: pixels * shares.reduce((sum, share) => sum + share, 0) });
    }
  }
  return most;
}

/** The size a JPEG 2000 image gives itself, which pdf.js takes over the dictionary's. Null when it gives none. */
function jpxSize(data: Buffer): { width: number; height: number } | null {
  const size = data.indexOf(Uint8Array.of(0xff, 0x51)) + 6;
  if (size < 6 || size + 16 > data.length) return null;
  const [right, bottom, left, top] = [0, 4, 8, 12].map((offset) => data.readUInt32BE(size + offset)) as [number, number, number, number];
  return { width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

/** What a JBIG2 image takes by the sizes in its own segments: its page at 8 pixels a byte, and its largest region at 1. */
function jbig2Take(data: Buffer): Take {
  const take = { kept: 0, extra: 0 };
  for (let at = 0; at + 11 <= data.length; ) {
    const [number, flags] = [data.readUInt32BE(at), data[at + 4]!];
    const many = data[at + 5]! >> 5 === 7;
    const references = many ? data.readUInt32BE(at + 5) & 0x1fffffff : data[at + 5]! >> 5;
    const numberBytes = number <= 256 ? 1 : number <= 65_536 ? 2 : 4;
    const start = at + 5 + (many ? 4 + Math.ceil((references + 1) / 8) : 1) + references * numberBytes + (flags & 0x40 ? 4 : 1);
    if (start + 12 > data.length) break;
    const type = flags & 63;
    const pixels = data.readUInt32BE(start + 4) * data.readUInt32BE(start + 8);
    if (type === 48 && data.readUInt32BE(start + 8) !== 0xffffffff) take.kept += pixels / 8;
    if (type >= 4 && type < 48 && type !== 16) take.extra = Math.max(take.extra, pixels);
    at = start + 4 + data.readUInt32BE(start);
  }
  return take;
}

/** A buffer that doubles until this much fits. */
const doubled = (bytes: number) => 2 ** Math.ceil(Math.log2(Math.max(bytes, 512)));

/** What a layer's own data takes once unpacked, as pdf.js unpacks it. */
async function readData(layer: Layer): Promise<LayerData> {
  const { stream, filters, bits, width, height } = layer;
  const pixels = pixelsOf(layer);
  const packing = filters.filter((name) => !TEXT_FILTERS.has(name));
  const last = packing.at(-1);
  // Only deflated data can be measured, so anything else around another filter can't be known.
  if (last === "BrotliDecode" || packing.slice(0, -1).some((name) => name !== "FlateDecode")) {
    return { ...TOO_MUCH, width, height, channels: 0 };
  }
  const isPacked = packing[0] === "FlateDecode";
  const layers = packing.filter((name) => name === "FlateDecode").length;
  let head: Buffer = Buffer.alloc(0);
  const keepHead = (piece: Buffer) => {
    if (head.length === 0) head = piece;
    else if (head.length < MAX_HEAD_BYTES) head = Buffer.concat([head, piece]);
  };
  const size = isPacked ? await unpackedSize(stream, pixels * MAX_PIXEL_BYTES + IMAGE_SLACK_BYTES, keepHead, layers) : 0;
  if (!isPacked) head = unwrapped(stream);
  const wrapping = filters.length > packing.length ? 2 * stream.data.length : 0;
  const packed = wrapping + (last === "FlateDecode" ? 0 : size);
  if (last === "DCTDecode") {
    const frame = jpegFrame(head);
    const channels = frame.channels || 3;
    if (frame.pixels > MAX_IMAGE_PIXELS) return { ...TOO_MUCH, width, height, channels };
    const samples = pixels * channels;
    return { width, height, channels, samples, kept: packed + samples, extra: 2 * (frame.samples || samples) };
  }
  if (last === "JPXDecode") {
    const own = jpxSize(head) ?? { width, height };
    if (pixelsOf(own) > MAX_IMAGE_PIXELS) return { ...TOO_MUCH, ...own, channels: 4 };
    return { ...own, channels: 4, samples: 4 * pixelsOf(own), kept: packed + 4 * pixelsOf(own), extra: 0 };
  }
  if (last === "JBIG2Decode") {
    const own = jbig2Take(head);
    return { width, height, channels: 1, samples: own.kept, kept: packed + own.kept, extra: own.extra };
  }
  const isFax = last === "CCITTFaxDecode";
  const channels = layer.colours.channels || (isFax ? 1 : size > 0 ? Math.max(1, Math.round((size * 8) / (pixels * bits))) : 4);
  const stated = Math.ceil((width * channels * bits) / 8) * height;
  const isDoubled = last === "LZWDecode" || last === "RunLengthDecode" || (layer.hasPredictor && !isFax);
  const samples = isDoubled ? doubled(stated) : size || stated;
  const taken = { width, height, channels, samples };
  if (layer.hasPredictor && !isFax) {
    // The data before its differences are undone stays beside it, and is copied once more as it grows.
    const before = doubled(size || stated);
    return { ...taken, kept: packed + samples + before, extra: before / 2 + 4 * layer.rowBytes };
  }
  return { ...taken, kept: packed + samples, extra: isFax ? 4 * layer.rowBytes : last === "FlateDecode" ? samples : 0 };
}

/** A mask that many pictures share is measured once. */
const dataOf = (layer: Layer) => (layer.data ??= readData(layer));

/** What pdf.js spreads a layer's samples out to, unless they're bytes already. */
const spread = ({ width, height, channels }: LayerData, bits: number) => (bits === 8 ? 0 : width * height * channels * (bits < 8 ? 1 : bits <= 16 ? 2 : 4));

/** What a picture takes with its mask. `left` is what stays once it's decoded, and `sent` the most pixels the model is sent of it. */
type PictureTake = Take & { left: number; sent: number };

/** From what a picture holds in the end, and the most it takes at any time by itself. */
const taking = (kept: number, most: number, left: number, sent: number): PictureTake => ({ kept, extra: Math.max(0, most - kept), left, sent });

const sentPixels = (width: number, height: number) => (width * height) / Math.ceil(Math.max(width, height) / PAGE_MAX_SIDE) ** 2;

async function pictureTake(picture: PdfPicture): Promise<PictureTake> {
  const { mask, bits, colours, isInverted } = picture;
  // Known without unpacking either.
  if (mask === "unknown" || (typeof mask === "object" && 4 * pixelsOf(mask) > WORKER_BYTES)) return TOO_MUCH;
  const own = await dataOf(picture);
  const pixels = pixelsOf(own);
  const sent = sentPixels(own.width, own.height);
  const unpacking = own.kept + own.extra;
  // Bits are handed over packed, and spread out when they're read.
  if (picture.isStencil || (mask === "none" && bits === 1 && colours.kind === "grey")) return taking(own.kept + pixels, unpacking, own.kept + pixels, sent);
  if (mask === "none" && bits === 8 && colours.kind === "rgb" && !isInverted) return taking(own.samples, unpacking, own.samples, sent);
  const samples = own.kept + spread(own, bits);
  if (mask === "none") {
    // A grey JPEG is made colour while it's still being decoded.
    const beside = picture.filters.at(-1) === "DCTDecode" && own.channels === 1 ? own.extra : 0;
    return taking(Math.max(own.samples, 3 * pixels), Math.max(unpacking, samples + 3 * pixels + beside), 3 * pixels, sent);
  }
  if (mask === "colours") return taking(samples + 4 * pixels, unpacking, 4 * pixels, sent);
  const over = await dataOf(mask);
  const [width, height] = [Math.max(own.width, over.width), Math.max(own.height, over.height)];
  const drawn = 4 * width * height;
  const isResized = width * height > pixels;
  const kept = samples + drawn + over.kept;
  return taking(kept, Math.max(unpacking, kept + Math.max(over.extra, spread(over, mask.bits), isResized ? 3 * pixels : 0)), drawn, sentPixels(width, height));
}

/** One that isn't among the file's own images: drawn inline, or one whose dictionary couldn't be read. */
export type StrayPicture = { width: number; height: number };
const isStray = (picture: PdfPicture | StrayPicture): picture is StrayPicture => !("mask" in picture);

/** What a page's pictures take at once, decoded and then made ready to send, before one is decoded. */
export async function decodeBytes(pictures: (PdfPicture | StrayPicture)[]): Promise<number> {
  let [kept, extra, left, sent] = [0, 0, 0, 0];
  for (const picture of pictures) {
    const pixels = pixelsOf(picture);
    const take = isStray(picture) ? taking(4 * pixels, 8 * pixels, 4 * pixels, sentPixels(picture.width, picture.height)) : await pictureTake(picture);
    kept += take.kept;
    extra = Math.max(extra, take.extra);
    left += take.left;
    sent += take.sent;
    if (kept > WORKER_BYTES) return Infinity;
  }
  // A picture is sent at 3 bytes a pixel, held as pixels, as a copy of them and packed.
  return Math.max(kept + extra, left + 9 * Math.min(sent, PAGE_MAX_SIDE ** 2));
}

/** A size for each picture that no other has, by which pdf.js's list of what a page draws says which picture it is. */
export type PictureTags = Map<PdfPicture, [width: number, height: number]>;

/** `taken` are sizes that inline images have. A size fits where the picture's own is written, so very many tiny pictures may share one. */
export function tagPictures(pictures: PdfPicture[], taken: ReadonlySet<string>): PictureTags {
  const tags: PictureTags = new Map();
  const next = new Map<string, number>();
  for (const picture of pictures) {
    if (!picture.places) continue;
    // One digit alone would make a stencil of a single pixel, which isn't listed.
    const [columns, rows] = picture.places.map(({ length }) => {
      const least = 10 ** (Math.min(length, 3) - 1);
      return { least: Math.max(2, least), count: 10 * least - Math.max(2, least) };
    }) as [{ least: number; count: number }, { least: number; count: number }];
    const group = `${columns.least} ${rows.least}`;
    const all = columns.count * rows.count;
    let index = next.get(group) ?? 0;
    const tagAt = (at: number): [number, number] => [columns.least + (at % columns.count), rows.least + (Math.floor(at / columns.count) % rows.count)];
    for (let tries = 0; tries < all && taken.has(tagAt(index).join(" ")); tries += 1) index += 1;
    tags.set(picture, tagAt(index));
    next.set(group, index + 1);
  }
  return tags;
}
