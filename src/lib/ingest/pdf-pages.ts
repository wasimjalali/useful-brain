import { MAX_PAGE_PIXELS } from "./pdf-limits";
import type { Pixels } from "./vision";

/** What a PDF page paints, as the pictures worth reading: strips joined, layers and repeats left out. */

/** Smaller embedded images are logos and rules, not scanned pages. */
const MIN_SCAN_PIXELS = 200 * 200;
/** A page scanned at 72 dpi. Small images that add up to this are a scan cut into tiles, not icons. */
const MIN_TILED_PIXELS = 500_000;
/** How far apart, in points, two strips of one picture may be drawn. */
const MAX_STRIP_GAP = 2;
/** The part of both that two pictures share when they're layers of one. */
const MIN_LAYER_OVERLAP = 0.75;

type PdfImage = { data?: Uint8Array | Uint8ClampedArray; width?: number; height?: number };
type PdfPage = {
  getOperatorList(): Promise<{ fnArray: number[]; argsArray: unknown[][] }>;
  objs: { get(key: string, callback: (image: PdfImage | null) => void): void };
  commonObjs: { get(key: string, callback: (image: PdfImage | null) => void): void };
  cleanup(): boolean;
};
export type PdfDocument = { numPages: number; getPage(number: number): Promise<PdfPage>; destroy(): Promise<void> };
export type PageOps = Record<
  "save" | "restore" | "transform" | "paintFormXObjectBegin" | "paintFormXObjectEnd" | "paintImageXObject" | "paintImageMaskXObject" | "paintInlineImageXObject",
  number
>;
type Matrix = [number, number, number, number, number, number];
/** Left, bottom, right and top on the page, in points. */
type Box = [number, number, number, number];
/**
 * One paint of an image. `key` is null for a small inline image, which is only ever part of something: it's counted, not
 * read. `left`, `bottom` and `top` are measured along the image's own rows and columns, so a page scanned sideways, or
 * drawn from the top, has its strips in order too.
 */
export type PaintedImage = { key: string | null; width: number; height: number; mask: boolean; box: Box; left: number; bottom: number; top: number };

const multiply = ([a, b, c, d, e, f]: Matrix, [g, h, i, j, k, l]: Matrix): Matrix => [
  a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f,
];

function placeOf([a, b, c, d, e, f]: Matrix): Pick<PaintedImage, "box" | "left" | "bottom" | "top"> {
  const [across, up] = [Math.hypot(a, b) || 1, Math.hypot(c, d) || 1];
  const bottom = (e * c + f * d) / up;
  const [xs, ys] = [[e, e + a, e + c, e + a + c], [f, f + b, f + d, f + b + d]];
  return {
    box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
    left: (e * a + f * b) / across,
    bottom,
    top: bottom + up,
  };
}

/**
 * Every image a page paints, each time it does, with the size its dictionary gives. pdf.js 5.6 has three operators for
 * them: `paintImageXObject` [key, width, height], `paintImageMaskXObject` [{ data: key, width, height }] (a 1-bit
 * stencil), and `paintInlineImageXObject` [{ width, height }], which only carries inline images under 200 px in width
 * plus height; larger ones come through the first two. The grouped and repeated variants exist only in lists built for
 * rendering, never in `getOperatorList()`.
 */
export async function paintedImages(page: PdfPage, ops: PageOps): Promise<PaintedImage[]> {
  const { fnArray, argsArray } = await page.getOperatorList();
  const images: PaintedImage[] = [];
  const saved: Matrix[] = [];
  let matrix: Matrix = [1, 0, 0, 1, 0, 0];
  fnArray.forEach((fn, index) => {
    const args = argsArray[index]!;
    if (fn === ops.save) {
      saved.push(matrix);
    } else if (fn === ops.restore || fn === ops.paintFormXObjectEnd) {
      matrix = saved.pop() ?? matrix;
    } else if (fn === ops.transform) {
      matrix = multiply(matrix, args as Matrix);
    } else if (fn === ops.paintFormXObjectBegin) {
      saved.push(matrix);
      if (args[0]) matrix = multiply(matrix, args[0] as Matrix);
    } else if (fn === ops.paintImageXObject) {
      const [key, width, height] = args as [string, number, number];
      images.push({ key, width, height, mask: false, ...placeOf(matrix) });
    } else if (fn === ops.paintImageMaskXObject) {
      const [{ data: key, width, height }] = args as [{ data: string; width: number; height: number }];
      images.push({ key, width, height, mask: true, ...placeOf(matrix) });
    } else if (fn === ops.paintInlineImageXObject) {
      const [{ width, height }] = args as [{ width: number; height: number }];
      images.push({ key: null, width, height, mask: false, ...placeOf(matrix) });
    }
  });
  return images;
}

/** Each image once, however often the page paints it. */
export function distinctImages(painted: PaintedImage[]): PaintedImage[] {
  const seen = new Set<string>();
  return painted.filter(({ key }) => key === null || (!seen.has(key) && seen.add(key)));
}

type Sized = { width: number; height: number };
const area = ({ width, height }: Sized) => width * height;
const totalArea = (images: Sized[]) => images.reduce((total, image) => total + area(image), 0);
const isTiled = (painted: PaintedImage[]) => totalArea(distinctImages(painted)) >= MIN_TILED_PIXELS;
/** The pictures worth reading: not the logos and rules, nor what's small next to the page's largest one. */
function worthReading<T extends Sized>(pictures: T[][]): T[][] {
  const areas = pictures.map(totalArea);
  const least = areas.reduce((most, one) => Math.max(most, one / 4), MIN_SCAN_PIXELS);
  return pictures.filter((_, index) => areas[index]! >= least);
}

/** Sorts what to read first: the most pixels, and on a tie the 1-bit mask, which is a compact scan's text. */
const bySharpness = (a: PaintedImage[], b: PaintedImage[]) => totalArea(b) - totalArea(a) || Number(b[0]!.mask) - Number(a[0]!.mask);

/** Of the images painted in exactly the same place, the sharpest, so each layer's strips don't mix. */
function topLayer(painted: PaintedImage[]): PaintedImage[] {
  const places = new Map<string, PaintedImage>();
  for (const image of painted) {
    const place = image.box.map((side) => Math.round(side * 10)).join(" ");
    const other = places.get(place);
    if (!other || bySharpness([image], [other]) < 0) places.set(place, image);
  }
  return [...places.values()];
}

/** Images as pictures, top to bottom: images of one width, each drawn right under the last, are one picture cut into strips. */
function joinStrips(images: PaintedImage[]): PaintedImage[][] {
  const pictures: PaintedImage[][] = [];
  // Each picture under where it ends, on a grid of cells twice the gap wide: one that's near is in one of four cells.
  const ending = new Map<string, PaintedImage[]>();
  const cell = (value: number) => Math.floor(value / (2 * MAX_STRIP_GAP));
  const cellsNear = (value: number) => new Set([cell(value - MAX_STRIP_GAP), cell(value + MAX_STRIP_GAP)]);
  const isNear = (a: number, b: number) => Math.abs(a - b) <= MAX_STRIP_GAP;
  const pictureAbove = ({ width, left, top }: PaintedImage) => {
    for (const x of cellsNear(left)) {
      for (const y of cellsNear(top)) {
        const picture = ending.get(`${width} ${x} ${y}`);
        const last = picture?.at(-1);
        if (last && isNear(last.left, left) && isNear(last.bottom, top)) return picture;
      }
    }
  };
  for (const image of [...images].sort((a, b) => b.top - a.top)) {
    let picture = pictureAbove(image);
    if (!picture) pictures.push((picture = []));
    picture.push(image);
    ending.set(`${image.width} ${cell(image.left)} ${cell(image.bottom)}`, picture);
  }
  return pictures;
}

const boxOf = (picture: PaintedImage[]) =>
  picture.reduce<Box>(
    ([left, bottom, right, top], { box }) => [Math.min(left, box[0]), Math.min(bottom, box[1]), Math.max(right, box[2]), Math.max(top, box[3])],
    [Infinity, Infinity, -Infinity, -Infinity],
  );

function isSamePlace(a: Box, b: Box): boolean {
  const size = ([left, bottom, right, top]: Box) => Math.max(0, right - left) * Math.max(0, top - bottom);
  const shared = size([Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])]);
  return shared > 0 && shared >= MIN_LAYER_OVERLAP * Math.max(size(a), size(b));
}

/**
 * The pictures to read, top to bottom: the page's largest and any at least a quarter of its size. Pictures drawn over
 * the same place are layers of one (a compact scan's text over its colours), and only the sharpest counts. One the page
 * repeats elsewhere counts once. Null when they're more pixels than a page may decode.
 */
function picturesToRead(painted: PaintedImage[]): PaintedImage[][] | null {
  const pictures = worthReading(joinStrips(topLayer(painted.filter(({ key }) => key !== null))));
  const kept = new Map<PaintedImage[], Box>();
  const seen = new Set<string>();
  let pixels = 0;
  for (const picture of [...pictures].sort(bySharpness)) {
    const keys = picture.map(({ key }) => key).join(" ");
    const box = boxOf(picture);
    if (seen.has(keys) || [...kept.values()].some((other) => isSamePlace(box, other))) {
      continue;
    }
    seen.add(keys);
    kept.set(picture, box);
    pixels += totalArea(picture);
    if (pixels > MAX_PAGE_PIXELS) {
      return null;
    }
  }
  return pictures.filter((picture) => kept.has(picture));
}

/**
 * A page's pictures as pixels, each as its strips. "unreadable" when one can't be decoded, its strips don't fit together
 * and are too small to read alone, or the page is a mosaic of images too small to read; "too large" when together
 * they're more than a page may decode. Empty for a page that paints nothing to read.
 * The page's other images are freed before returning: a 300 dpi page is about 26 MB.
 */
export async function pageScans(pdf: PdfDocument, number: number, ops: PageOps): Promise<Pixels[][] | "unreadable" | "too large"> {
  const page = await pdf.getPage(number);
  try {
    const painted = await paintedImages(page, ops);
    const pictures = picturesToRead(painted);
    if (pictures === null) {
      return "too large";
    }
    if (pictures.length === 0) {
      return isTiled(painted) ? "unreadable" : [];
    }
    const decoded = new Map<string, Pixels | null>();
    const read: Pixels[][] = [];
    for (const picture of pictures) {
      const strips: Pixels[] = [];
      for (const { key } of picture) {
        if (!decoded.has(key!)) decoded.set(key!, await decodedImage(page, key!));
        const strip = decoded.get(key!);
        if (!strip) return "unreadable";
        strips.push(strip);
      }
      // A JPEG may turn out another width than its dictionary says.
      const parts = strips.every(({ width }) => width === strips[0]!.width) ? [strips] : worthReading(strips.map((strip) => [strip]));
      if (parts.length === 0) return "unreadable";
      read.push(...parts);
    }
    return read;
  } finally {
    page.cleanup();
  }
}

/**
 * An image of the page as pixels, or null when pdf.js couldn't decode it.
 * pdf.js hands 1-bit scans (an office scanner's black-and-white mode) over bit-packed, so those are unpacked to one grey
 * channel. An ImageMask is packed the same way, with its `/Decode` applied: 0 is painted and 1 is left bare, so it
 * unpacks to black ink on white paper whatever colour the page paints it in.
 */
async function decodedImage(page: PdfPage, key: string): Promise<Pixels | null> {
  const image = await new Promise<PdfImage | null>((resolve) => (key.startsWith("g_") ? page.commonObjs : page.objs).get(key, resolve));
  const { data, width = 0, height = 0 } = image ?? {};
  if (!data) {
    return null;
  }
  const channels = data.length / (width * height);
  if ([1, 3, 4].includes(channels)) {
    return { data, width, height, channels };
  }
  return data.length === Math.ceil(width / 8) * height ? { data: unpackBits(data, width, height), width, height, channels: 1 } : null;
}

function unpackBits(packed: Uint8Array | Uint8ClampedArray, width: number, height: number): Uint8Array {
  const rowBytes = Math.ceil(width / 8);
  const grey = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      grey[y * width + x] = packed[y * rowBytes + (x >> 3)]! & (0x80 >> (x & 7)) ? 255 : 0;
    }
  }
  return grey;
}

/** Whether a page paints an image, or a mask or a mosaic large enough to be a scan (small ones are icons and bullets). */
export async function paintsImage(pdf: PdfDocument, number: number, ops: PageOps): Promise<boolean> {
  const page = await pdf.getPage(number);
  try {
    const painted = await paintedImages(page, ops);
    return isTiled(painted) || painted.some((image) => image.key !== null && (!image.mask || area(image) >= MIN_SCAN_PIXELS));
  } finally {
    page.cleanup();
  }
}
