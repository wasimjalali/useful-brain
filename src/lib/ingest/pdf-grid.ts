import type { PaintedImage } from "./pdf-pages";
import { MAX_PAGE_PIXELS } from "./pdf-pictures";
import type { Picture, Pixels } from "./vision";

/** A page cut into tiles that are drawn with gaps between them, put back together with the gaps left blank. */

/** Fewer pieces than this are photos next to each other. */
const MIN_GRID_TILES = 9;
/** The largest tile software cuts pages into is commonly 512 px square. A larger picture is a photo or a page of its own. */
const MAX_TILE_PIXELS = 512 * 512;
/** How far apart two tiles may be, as a part of a tile's own side. */
const MAX_GAP_SHARE = 0.5;
/** How far from its place in the grid a tile may be drawn, in points and as a part of a tile's side. */
const MAX_SHIFT = 1;
const MAX_SHIFT_SHARE = 0.1;

/** The grid's columns or rows, in order: how many pixels each takes, how many lie between two, and which one a tile is in. */
type Tracks = { sizes: number[]; gap: number; trackOf: Map<PaintedImage, number> };
type Place = { start: number; end: number; pixels: number };

/** Null unless the tiles start at equal distances, all of one size and scale but for the last track, which may be smaller. */
function tracksOf(tiles: PaintedImage[], placeOf: (tile: PaintedImage) => Place): Tracks | null {
  const places = tiles.map((tile) => ({ tile, ...placeOf(tile) })).sort((a, b) => a.start - b.start);
  const side = places.reduce((most, { start, end }) => Math.max(most, end - start), 0);
  const shift = Math.min(MAX_SHIFT, side * MAX_SHIFT_SHARE);
  const isNear = (a: number, b: number) => Math.abs(a - b) <= shift;
  const tracks: (typeof places)[] = [];
  for (const place of places) {
    const track = tracks.at(-1);
    if (track && isNear(track[0]!.start, place.start)) track.push(place);
    else tracks.push([place]);
  }
  const last = tracks.length - 1;
  const { start: first, pixels } = tracks[0]![0]!;
  const pitch = last > 0 ? (tracks[last]![0]!.start - first) / last : side;
  const gap = pitch - side;
  const isInPlace = (index: number) => ({ start, end, pixels: own }: Place) =>
    own === tracks[index]![0]!.pixels && (index === last ? own <= pixels : own === pixels) && isNear(start, first + index * pitch) && isNear(end - start, (own / pixels) * side);
  if (gap < -shift || gap > side * MAX_GAP_SHARE || !tracks.every((track, index) => track.every(isInPlace(index)))) {
    return null;
  }
  return {
    sizes: tracks.map((track) => track[0]!.pixels),
    gap: Math.max(0, Math.round((gap / side) * pixels)),
    trackOf: new Map(tracks.flatMap((track, index) => track.map(({ tile }) => [tile, index] as const))),
  };
}

/** `cells` is the tiles by row and column, null where the page draws none. `width` and `height` are the whole picture's, gaps included. */
export type Grid = { cells: (PaintedImage | null)[][]; widths: number[]; heights: number[]; across: number; down: number; width: number; height: number };

/**
 * The page as one grid of tiles, or null when it isn't one. Everything the page paints has to be a tile in its own place:
 * one that's out of line, of another size or drawn inline means that this isn't a page cut up, or that a piece would be lost.
 * At least half the places are filled, since software leaves out blank tiles, but separate pictures only look aligned.
 */
export function gridOf(images: PaintedImage[]): Grid | null {
  const isTile = ({ key, direction, width, height }: PaintedImage) => key !== null && direction === images[0]!.direction && width * height <= MAX_TILE_PIXELS;
  if (images.length < MIN_GRID_TILES || !images.every(isTile)) {
    return null;
  }
  const columns = tracksOf(images, ({ left, right, width }) => ({ start: left, end: right, pixels: width }));
  const rows = tracksOf(images, ({ top, bottom, height }) => ({ start: -top, end: -bottom, pixels: height }));
  if (!columns || !rows || columns.sizes.length * rows.sizes.length > 2 * images.length) {
    return null;
  }
  const lengthOf = ({ sizes, gap }: Tracks) => sizes.reduce((total, size) => total + size, gap * (sizes.length - 1));
  const [width, height] = [lengthOf(columns), lengthOf(rows)];
  if (width * height > MAX_PAGE_PIXELS) {
    return null;
  }
  const cells = rows.sizes.map(() => columns.sizes.map((): PaintedImage | null => null));
  for (const image of images) {
    const [row, column] = [cells[rows.trackOf.get(image)!]!, columns.trackOf.get(image)!];
    if (row[column]) return null;
    row[column] = image;
  }
  return { cells, widths: columns.sizes, heights: rows.sizes, across: columns.gap, down: rows.gap, width, height };
}

/** The grid as one picture, its gaps and empty places white. Null when a tile can't be decoded or isn't the size its dictionary says. */
export async function gridPicture({ cells, widths, heights, across, down, width: total }: Grid, decode: (key: string) => Promise<Pixels | null>): Promise<Picture<Pixels> | null> {
  // Every blank is a view of the same bytes: a grid may be mostly blanks, and a page's pixels already fill most of a Worker.
  const white = new Uint8Array(Math.max(widths[0]! * heights[0]!, total * down)).fill(255);
  const blank = (width: number, height: number): Pixels => ({ data: white.subarray(0, width * height), width, height, channels: 1 });
  const picture: Picture<Pixels> = [];
  for (const [y, row] of cells.entries()) {
    const height = heights[y]!;
    if (y > 0 && down > 0) picture.push([blank(total, down)]);
    const strip: Pixels[] = [];
    for (const [x, cell] of row.entries()) {
      if (x > 0 && across > 0) strip.push(blank(across, height));
      const tile = cell ? await decode(cell.key!) : blank(widths[x]!, height);
      if (tile?.width !== widths[x] || tile.height !== height) return null;
      strip.push(tile);
    }
    picture.push(strip);
  }
  return picture;
}
