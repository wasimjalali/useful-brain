import { gridOf, gridPicture, type Grid } from "./pdf-grid";
import { MAX_PAGE_PIXELS } from "./pdf-limits";
import { isNearlyWhole, PAGE_MAX_SIDE, type Picture, type Pixels } from "./vision";

/** What a PDF page paints, as the pictures worth reading: strips and tiles joined, layers and repeats left out. */

/** Smaller embedded images are logos and rules, not scanned pages. */
const MIN_SCAN_PIXELS = 200 * 200;
/** A page scanned at 72 dpi. Small images that add up to this are a scan cut into tiles, not icons. */
const MIN_TILED_PIXELS = 500_000;
/** How far apart, in points, two strips or tiles of one picture may be drawn. */
const MAX_STRIP_GAP = 2;
/** A column narrower than this next to its height is a slice of a page. A wider one is read alone: a page, or a phone's screen. */
const MAX_SLICE_SHAPE = 0.4;
/** The part of both that two pictures share when they're layers of one. */
const MIN_LAYER_OVERLAP = 0.75;

type PdfImage = { data?: Uint8Array | Uint8ClampedArray; width?: number; height?: number; kind?: number };
type PdfPage = {
  /** The page's left, bottom, right and top, in points. */
  view: [number, number, number, number];
  getOperatorList(): Promise<{ fnArray: number[]; argsArray: unknown[][] }>;
  objs: { get(key: string, callback: (image: PdfImage | null) => void): void };
  commonObjs: { get(key: string, callback: (image: PdfImage | null) => void): void };
  cleanup(): boolean;
};
export type PdfDocument = { numPages: number; getPage(number: number): Promise<PdfPage>; cleanup(): Promise<void>; destroy(): Promise<void> };
export type PageOps = Record<
  "save" | "restore" | "transform" | "setFont" | "paintFormXObjectBegin" | "paintFormXObjectEnd" | "paintImageXObject" | "paintImageMaskXObject" | "paintInlineImageXObject",
  number
>;
type Matrix = [number, number, number, number, number, number];
/** Left, bottom, right and top on the page, in points. */
type Box = [number, number, number, number];
/**
 * One paint of an image. `key` is null for a small inline image, which is only ever part of something: it's counted, not
 * read. `left`, `right`, `bottom` and `top` are measured along the image's own rows and columns, so a page scanned
 * sideways, or drawn from the top, has its strips in order too. `direction` is which way those run on the page.
 */
export type PaintedImage = { key: string | null; width: number; height: number; mask: boolean; box: Box; direction: string; left: number; right: number; bottom: number; top: number };

const multiply = ([a, b, c, d, e, f]: Matrix, [g, h, i, j, k, l]: Matrix): Matrix => [
  a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f,
];

function placeOf([a, b, c, d, e, f]: Matrix): Pick<PaintedImage, "box" | "direction" | "left" | "right" | "bottom" | "top"> {
  const [across, up] = [Math.hypot(a, b) || 1, Math.hypot(c, d) || 1];
  const left = (e * a + f * b) / across;
  const bottom = (e * c + f * d) / up;
  const [xs, ys] = [[e, e + a, e + c, e + a + c], [f, f + b, f + d, f + b + d]];
  return {
    box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
    direction: [a / across, b / across, c / up, d / up].map((part) => Math.round(part * 100)).join(" "),
    left,
    right: left + across,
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

type Sized = { width: number; height: number };
type Operators = { fnArray: number[]; argsArray: unknown[][] };
const isOperators = (value: unknown): value is Operators => typeof value === "object" && value !== null && "fnArray" in value;

/** Each image pdf.js decodes for a page, once, by its key: also those a pattern or a font's characters draw, which aren't pictures on it. A small inline one is its own key. */
export async function decodedImages(page: PdfPage, ops: PageOps): Promise<Map<unknown, Sized>> {
  const images = new Map<unknown, Sized>();
  const fonts = new Set<unknown>();
  const unread: Operators[] = [await page.getOperatorList()];
  for (let list = unread.pop(); list; list = unread.pop()) {
    for (const [index, fn] of list.fnArray.entries()) {
      const args = list.argsArray[index] ?? [];
      if (fn === ops.paintImageXObject) {
        const [key, width, height] = args as [string, number, number];
        images.set(key, { width, height });
      } else if (fn === ops.paintImageMaskXObject || fn === ops.paintInlineImageXObject) {
        const [image] = args as [{ data?: unknown; width: number; height: number }];
        images.set(typeof image.data === "string" ? image.data : image, image);
      } else if (fn === ops.setFont && !fonts.has(args[0])) {
        fonts.add(args[0]);
        const font = await new Promise<{ charProcOperatorList?: Record<string, unknown> } | null>((resolve) => page.commonObjs.get(args[0] as string, resolve as (image: PdfImage | null) => void));
        unread.push(...Object.values(font?.charProcOperatorList ?? {}).filter(isOperators));
      } else if (Array.isArray(args)) {
        unread.push(...args.filter(isOperators));
      }
    }
  }
  return images;
}

/** pdf.js decodes on after it has handed over what a page draws, also what isn't read. Resolves once nothing of the page is. */
async function decodingEnds(page: PdfPage, ops: PageOps): Promise<void> {
  for (const key of (await decodedImages(page, ops)).keys()) {
    if (typeof key === "string") await objectOf(page, key);
  }
}

/** Each image once, however often the page paints it. */
export function distinctImages(painted: PaintedImage[]): PaintedImage[] {
  const seen = new Set<string>();
  return painted.filter(({ key }) => key === null || (!seen.has(key) && seen.add(key)));
}

const area = ({ width, height }: Sized) => width * height;
const totalArea = (images: Sized[]) => images.reduce((total, image) => total + area(image), 0);
const isTiled = (painted: PaintedImage[]) => totalArea(distinctImages(painted)) >= MIN_TILED_PIXELS;
/** The fewest pixels worth reading: not the logos and rules, nor what's small next to the page's largest picture. */
const leastToRead = (pictures: Sized[][]) => pictures.reduce((most, picture) => Math.max(most, totalArea(picture) / 4), MIN_SCAN_PIXELS);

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

/** Where a piece of a picture is along the way it's joined: `size` in pixels and `side` in points are what its neighbours share. */
type Span = { size: string; side: number; start: number; end: number };

/** Pieces, given in the order they're drawn in, as rows: each that begins where another ended, in line with it and of its size, follows it. */
function joinPieces<T>(pieces: T[], spanOf: (piece: T) => Span): T[][] {
  const joined: { pieces: T[]; last: Span }[] = [];
  // Each row under where it ends, on a grid of cells twice the gap wide: one that's near is in one of four cells.
  const ending = new Map<string, (typeof joined)[number]>();
  const cell = (value: number) => Math.floor(value / (2 * MAX_STRIP_GAP));
  const cellsNear = (value: number) => new Set([cell(value - MAX_STRIP_GAP), cell(value + MAX_STRIP_GAP)]);
  const isNear = (a: number, b: number) => Math.abs(a - b) <= MAX_STRIP_GAP;
  const rowBefore = ({ size, side, start }: Span) => {
    for (const x of cellsNear(side)) {
      for (const y of cellsNear(start)) {
        const row = ending.get(`${size} ${x} ${y}`);
        if (row && isNear(row.last.side, side) && isNear(row.last.end, start)) return row;
      }
    }
  };
  for (const piece of pieces) {
    const span = spanOf(piece);
    let row = rowBefore(span);
    if (!row) joined.push((row = { pieces: [], last: span }));
    row.pieces.push(piece);
    row.last = span;
    ending.set(`${span.size} ${cell(span.side)} ${cell(span.end)}`, row);
  }
  return joined.map((row) => row.pieces);
}

/** A picture as its columns, left to right, each as its images, top to bottom. One that isn't cut into slices is one column. */
type Columns<T> = T[][];

const isSlice = (column: Sized[]) => column[0]!.width < MAX_SLICE_SHAPE * column.reduce((total, { height }) => total + height, 0);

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

/** Whether nothing of `a` sticks out of `b`, but for the gap two pieces may have. */
const isInside = (a: Box, b: Box) =>
  a[0] >= b[0] - MAX_STRIP_GAP && a[1] >= b[1] - MAX_STRIP_GAP && a[2] <= b[2] + MAX_STRIP_GAP && a[3] <= b[3] + MAX_STRIP_GAP;

/** The joined pictures that lie inside a sharper one of the same place: layers of one scan, each cut in its own places. */
function joinedCopies(pictures: Columns<PaintedImage>[]): Set<Columns<PaintedImage>> {
  const copies = new Set<Columns<PaintedImage>>();
  const kept: Box[] = [];
  const joined = pictures.filter((picture) => picture.length > 1).sort((a, b) => bySharpness(a.flat(), b.flat()));
  for (const picture of joined) {
    const box = boxOf(picture.flat());
    if (kept.some((place) => isSamePlace(box, place) && isInside(box, place))) copies.add(picture);
    else kept.push(box);
  }
  return copies;
}

/** Narrow columns side by side, cut at the same heights, as one picture: a page cut into vertical slices or tiles. */
function joinSlices(columns: PaintedImage[][]): Columns<PaintedImage>[] {
  const slices = joinPieces(columns.filter(isSlice).sort((a, b) => a[0]!.left - b[0]!.left), (column) => ({
    size: column.map(({ height }) => height).join(" "),
    side: column[0]!.top,
    start: column[0]!.left,
    end: column[0]!.right,
  }));
  // One image drawn over and over is little to decode, but not to join.
  return slices.filter((picture) => picture.length > 1 && totalArea(picture.flat()) <= MAX_PAGE_PIXELS);
}

/**
 * The pictures to read, top to bottom. Images of one width drawn under each other are one column, and a column is a picture:
 * the page's largest and any at least a quarter of its size. Columns drawn over the same place are layers of one (a compact
 * scan's text over its colours), and only the sharpest counts. One the page repeats elsewhere counts once.
 * Slices are joined after that, so joining only ever adds to what's read: a slice that was picked is read as part of its
 * whole, and slices too small to pick are read when they're a picture together, if that fits what a page may decode. Only a
 * joined picture that copies a sharper joined one, and is drawn nowhere else, is left out again. Null when the picked
 * columns alone are more than a page may decode.
 */
function picturesToRead(painted: PaintedImage[]): Columns<PaintedImage>[] | null {
  const images = topLayer(painted.filter(({ key }) => key !== null)).sort((a, b) => b.top - a.top);
  const columns = joinPieces(images, ({ width, left, top, bottom }) => ({ size: String(width), side: left, start: top, end: bottom }));
  const least = leastToRead(columns);
  const isWorthReading = (picture: PaintedImage[]) => totalArea(picture) >= least;
  const keysOf = (column: PaintedImage[]) => column.map(({ key }) => key).join(" ");
  const seen = new Set<string>();
  const isNew = (column: PaintedImage[]) => !seen.has(keysOf(column));
  let pixels = 0;
  const count = (column: PaintedImage[]) => {
    if (isNew(column)) pixels += totalArea(column);
    seen.add(keysOf(column));
  };
  const picked = new Map<PaintedImage[], Box>();
  for (const column of columns.filter(isWorthReading).sort(bySharpness)) {
    const box = boxOf(column);
    if (!isNew(column) || [...picked.values()].some((other) => isSamePlace(box, other))) continue;
    count(column);
    if (pixels > MAX_PAGE_PIXELS) return null;
    picked.set(column, box);
  }
  const wholes = new Map<PaintedImage[], Columns<PaintedImage>>();
  for (const picture of joinSlices(columns)) {
    const box = boxOf(picture.flat());
    const isUnder = ([other, place]: [PaintedImage[], Box]) => isSamePlace(box, place) && totalArea(other) >= totalArea(picture.flat());
    const isPicture = isWorthReading(picture.flat()) && picture.some(isNew) && ![...picked].some(isUnder);
    const fits = pixels + totalArea(picture.filter(isNew).flat()) <= MAX_PAGE_PIXELS;
    if (!fits || !(isPicture || picture.some((column) => picked.has(column)))) continue;
    for (const column of picture) {
      count(column);
      wholes.set(column, picture);
    }
  }
  const read = columns.filter((column) => wholes.has(column) || picked.has(column));
  const pictures = [...new Set(read.map((column) => wholes.get(column) ?? [column]))];
  const copies = joinedCopies(pictures);
  // One the page also draws elsewhere was counted once, at this place, so leaving it out would lose the other. A column in
  // `read` is no such place: it's sent, or it's under a sharper picture that is.
  const isDrawnElsewhere = (picture: Columns<PaintedImage>) => {
    const keys = new Set(picture.flat().map(({ key }) => key));
    return columns.some((column) => !read.includes(column) && column.some(({ key }) => keys.has(key)));
  };
  return pictures.filter((picture) => !copies.has(picture) || isDrawnElsewhere(picture));
}

/** When a page's tiles, drawn with gaps between them, are joined: never, if a tile would be left out otherwise, or also whenever that saves a picture. */
export type GridJoin = "never" | "if incomplete" | "always";

/** The page as one grid of tiles, when it's to be read that way. `pictures` is what's read of it otherwise. */
function gridToRead(painted: PaintedImage[], pictures: Columns<PaintedImage>[], join: GridJoin): Grid | null {
  // Small images that don't add up to a scan are icons, and a page of nothing else has nothing to read.
  if (join === "never" || (pictures.length === 0 && !isTiled(painted))) return null;
  const images = topLayer(painted);
  const read = new Set(pictures.flat(2).map(({ key }) => key));
  const isRefused = pictures.length === 0 || (join === "always" && pictures.length > 1);
  if (!isRefused && images.every(({ key }) => read.has(key))) return null;
  const grid = gridOf(images);
  // What's read already may be a picture with a small one beside it, so there only a grid without empty places counts, and
  // only one that's sent at full size, as its tiles are.
  const isAsGood = ({ cells, width, height }: Grid) => Math.max(width, height) <= PAGE_MAX_SIDE && cells.every((row) => row.every(Boolean));
  return grid && (isRefused || isAsGood(grid)) ? grid : null;
}

/** How many pictures a page has to read, from what it paints alone. 0 for a page that's more than it may decode. */
export async function pictureCount(pdf: PdfDocument, number: number, ops: PageOps, join: GridJoin): Promise<number> {
  const page = await pdf.getPage(number);
  try {
    const painted = await paintedImages(page, ops);
    const pictures = picturesToRead(painted);
    if (pictures === null) return 0;
    return gridToRead(painted, pictures, join) ? 1 : pictures.length;
  } finally {
    page.cleanup();
  }
}

/**
 * A page's pictures as pixels, each as its strips. "unreadable" when one can't be decoded, its pieces don't fit together
 * and are too small to read alone, or the page is a mosaic of images too small to read that isn't
 * one regular grid; "too large" when together they're more than a page may decode. Empty for a page that paints nothing to read.
 * The page's other images are freed before returning: a 300 dpi page is about 26 MB.
 */
export async function pageScans(pdf: PdfDocument, number: number, ops: PageOps, join: GridJoin): Promise<Picture<Pixels>[] | "unreadable" | "too large"> {
  const page = await pdf.getPage(number);
  let ending: Promise<void> | undefined;
  try {
    const painted = await paintedImages(page, ops);
    ending = decodingEnds(page, ops);
    const pictures = picturesToRead(painted);
    if (pictures === null) {
      return "too large";
    }
    const decoded = new Map<string, Pixels | null>();
    const decode = async (key: string) => {
      if (!decoded.has(key)) decoded.set(key, await decodedImage(page, key));
      return decoded.get(key)!;
    };
    const grid = gridToRead(painted, pictures, join);
    if (grid) {
      const whole = await gridPicture(grid, decode);
      if (whole) return [whole];
      // A tile that can't be decoded, or not at its stated size, has no place in the grid. The page is then read one by one.
    }
    if (pictures.length === 0) {
      return isTiled(painted) ? "unreadable" : [];
    }
    const read: Picture<Pixels>[] = [];
    for (const picture of pictures) {
      const columns: Columns<Pixels> = [];
      for (const images of picture) {
        const column: Pixels[] = [];
        for (const { key } of images) {
          const image = await decode(key!);
          if (!image) return "unreadable";
          column.push(image);
        }
        columns.push(column);
      }
      // A JPEG may turn out another size than its dictionary says.
      const isWhole = (column: Pixels[]) => column.every(({ width }) => width === column[0]!.width);
      const isEven = columns.every((column) => isWhole(column) && column.every(({ height }, index) => height === columns[0]![index]!.height));
      const alone = (column: Pixels[]) => {
        const least = leastToRead(column.map((image) => [image]));
        return isWhole(column) ? [column.map((image) => [image])] : column.filter((image) => area(image) >= least).map((image) => [[image]]);
      };
      const parts: Picture<Pixels>[] = isEven ? [columns[0]!.map((_, index) => columns.map((column) => column[index]!))] : columns.flatMap(alone);
      if (parts.length === 0) return "unreadable";
      read.push(...parts);
    }
    return read;
  } finally {
    // The next page needs the room.
    await ending;
    page.cleanup();
  }
}

const objectOf = (page: PdfPage, key: string) =>
  new Promise<PdfImage | null>((resolve) => (key.startsWith("g_") ? page.commonObjs : page.objs).get(key, resolve));

/**
 * An image of the page as pixels, or null when pdf.js couldn't decode it.
 * pdf.js hands 1-bit scans (an office scanner's black-and-white mode) over bit-packed, so those are unpacked to one grey
 * channel. An ImageMask is packed the same way, with its `/Decode` applied: 0 is painted and 1 is left bare, so it
 * unpacks to black ink on white paper whatever colour the page paints it in.
 * `kind` says which it is: 1 for bits, 2 for RGB and 3 for RGBA. Data that's a little short is black where it ends.
 */
async function decodedImage(page: PdfPage, key: string): Promise<Pixels | null> {
  const image = await objectOf(page, key);
  const { data, width = 0, height = 0, kind } = image ?? {};
  if (!data) {
    return null;
  }
  const channels = kind === 2 || kind === 3 ? kind + 1 : data.length / (width * height);
  if (kind !== 1 && [1, 3, 4].includes(channels)) {
    return isNearlyWhole(data, width * height * channels) ? { data, width, height, channels } : null;
  }
  return isNearlyWhole(data, Math.ceil(width / 8) * height) ? { data: unpackBits(data, width, height), width, height, channels: 1 } : null;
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

/**
 * Whether a page paints an image, or a mask or a mosaic large enough to be a scan (small ones are icons and bullets).
 * `isLarge` asks that of every image, for pages that may hold a logo.
 */
export async function paintsImage(pdf: PdfDocument, number: number, ops: PageOps, isLarge = false): Promise<boolean> {
  const page = await pdf.getPage(number);
  try {
    const painted = await paintedImages(page, ops);
    return isTiled(painted) || painted.some((image) => image.key !== null && ((!image.mask && !isLarge) || area(image) >= MIN_SCAN_PIXELS));
  } finally {
    page.cleanup();
  }
}

/**
 * The part of a page that its pictures cover, counting layers twice. 0 when they're only icons and rules by their pixels,
 * and null when the page paints none. `isLarge` names an image whose size here isn't its own.
 */
export async function pictureShare(pdf: PdfDocument, number: number, ops: PageOps, isLarge: (image: Sized) => boolean): Promise<number | null> {
  const page = await pdf.getPage(number);
  try {
    const painted = await paintedImages(page, ops);
    if (painted.length === 0) return null;
    const isPicture = (image: PaintedImage) => isLarge(image) || (image.key !== null && area(image) >= MIN_SCAN_PIXELS);
    if (!isTiled(painted) && !painted.some(isPicture)) return 0;
    const [left, bottom, right, top] = page.view;
    const covered = painted.reduce(
      (total, { box }) => total + Math.max(0, Math.min(box[2], right) - Math.max(box[0], left)) * Math.max(0, Math.min(box[3], top) - Math.max(box[1], bottom)),
      0,
    );
    return covered / ((right - left) * (top - bottom));
  } finally {
    page.cleanup();
  }
}
