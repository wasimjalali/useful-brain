// @vitest-environment node
import { describe, expect, it } from "vitest";

import { seededRandom, type SeededRandom } from "../../test/seeded-random";
import { pageScans, pictureCount, type GridJoin, type PageOps, type PdfDocument } from "./pdf-pages";
import type { Picture, Pixels } from "./vision";

const OPS: PageOps = { save: 1, restore: 2, transform: 3, paintFormXObjectBegin: 4, paintFormXObjectEnd: 5, paintImageXObject: 6, paintImageMaskXObject: 7, paintInlineImageXObject: 8, setFont: 9 };
type Matrix = [number, number, number, number, number, number];
/** An image as the page paints it: its place in points from the top left of the picture, before `turn` places that on the page. */
type Tile = { key: string; width: number; height: number; left: number; top: number; across: number; down: number; shade: number; inline?: boolean; turned?: boolean; decoded?: "twice the size" | "not at all" };

const UPRIGHT = ({ left, top, across, down }: Tile): Matrix => [across, 0, 0, down, left, 800 - top - down];
const SIDEWAYS = ({ left, top, across, down }: Tile): Matrix => [0, across, -down, 0, top + down, left];

/** A document of one page that paints these tiles, as pdf.js hands it over. */
function pageOf(tiles: Tile[], turn = UPRIGHT): PdfDocument {
  const operators = tiles.flatMap((tile) => [
    [OPS.save, []],
    [OPS.transform, (tile.turned ? SIDEWAYS : turn)(tile)],
    tile.inline ? [OPS.paintInlineImageXObject, [{ width: tile.width, height: tile.height }]] : [OPS.paintImageXObject, [tile.key, tile.width, tile.height]],
    [OPS.restore, []],
  ] as [number, unknown[]][]);
  const objs = {
    get(key: string, callback: (image: { data: Uint8Array; width: number; height: number } | null) => void) {
      const { shade, decoded, ...stated } = tiles.find((tile) => tile.key === key)!;
      const [width, height] = [stated.width, stated.height].map((side) => (decoded ? side * 2 : side)) as [number, number];
      callback(decoded === "not at all" ? null : { data: new Uint8Array(width * height).fill(shade), width, height });
    },
  };
  return {
    numPages: 1,
    getPage: async () => ({ view: [0, 0, 612, 792] as [number, number, number, number],
    getOperatorList: async () => ({ fnArray: operators.map(([fn]) => fn), argsArray: operators.map(([, args]) => args) }), objs, commonObjs: objs, cleanup: () => true }),
    cleanup: async () => {},
    destroy: async () => {},
  };
}

const scansOf = (tiles: Tile[], join: GridJoin, turn = UPRIGHT) => pageScans(pageOf(tiles, turn), 1, OPS, join);
const sizeOf = (picture: Picture<Pixels>) => [picture[0]!.reduce((sum, { width }) => sum + width, 0), picture.reduce((sum, [tile]) => sum + tile!.height, 0)];

/** What came of a page: the reason it can't be read, or each picture's size. */
const outcomeOf = async (tiles: Tile[], join: GridJoin) => {
  const scans = await scansOf(tiles, join);
  return typeof scans === "string" ? scans : scans.map((picture) => sizeOf(picture).join(" x "));
};

/** The shade at a pixel of the picture, whatever pieces it's in. */
function shadeAt(picture: Picture<Pixels>, x: number, y: number): number {
  const strip = picture.find((tiles) => (y -= tiles[0]!.height) < 0)!;
  const tile = strip.find(({ width }) => (x -= width) < 0)!;
  return tile.data[(y + tile.height) * tile.width + x + tile.width]!;
}

/** A page cut into tiles too small to read alone, drawn more than 2 points apart. The last column and row may be smaller. */
function cutPage(random: SeededRandom) {
  const [width, height] = [random.int(130, 195), random.int(130, 195)];
  const [columns, rows] = [random.int(5, 8), random.int(10, 12)];
  const scale = random.pick([1, 150 / 72, 300 / 72]);
  // In pixels: over 2 points, and up to half a tile.
  const [across, down] = [width, height].map((side) => random.int(Math.floor(2 * scale) + 1, Math.floor(side / 2) - 1)) as [number, number];
  const [lastWidth, lastHeight] = [random.int(20, width), random.int(20, height)];
  const tiles: Tile[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const own = { width: column === columns - 1 ? lastWidth : width, height: row === rows - 1 ? lastHeight : height };
      // As PDF writers round them, to hundredths of a point.
      const points = (pixels: number) => Math.round((pixels / scale) * 100) / 100;
      const place = { left: 30 + points(column * (width + across)), top: 40 + points(row * (height + down)), across: points(own.width), down: points(own.height) };
      tiles.push({ key: `t${row}_${column}`, shade: 1 + ((row * columns + column) % 250), ...own, ...place });
    }
  }
  const size = [(columns - 1) * (width + across) + lastWidth, (rows - 1) * (height + down) + lastHeight];
  return { tiles, size, scale, columns, rows, pitch: [width + across, height + down] as [number, number] };
}

const shuffled = <T,>(random: SeededRandom, items: T[]) => {
  const left = [...items];
  return items.map(() => left.splice(random.int(0, left.length - 1), 1)[0]!);
};

describe("a page of tiles drawn apart", () => {
  it("becomes one picture with each tile in its place and white between, whatever the order, the turn or the blank tiles left out", async () => {
    const random = seededRandom(471);
    for (let run = 0; run < 200; run += 1) {
      const { tiles, size, columns, pitch } = cutPage(random);
      // The first row and column keep theirs, or the page itself would be smaller.
      const drawn = tiles.filter((_, index) => index < columns || index % columns === 0 || !random.chance(0.15));
      const scans = await scansOf(shuffled(random, drawn), "if incomplete", random.pick([UPRIGHT, SIDEWAYS]));
      expect(scans, `run ${run}`).toHaveLength(1);
      const [picture] = scans as Picture<Pixels>[];
      expect(sizeOf(picture!), `run ${run}`).toEqual(size);
      const isDrawn = new Set(drawn);
      const seen = tiles.map((tile, index) => {
        const [x, y] = [(index % columns) * pitch[0], Math.floor(index / columns) * pitch[1]];
        const corners = [shadeAt(picture!, x, y), shadeAt(picture!, x + tile.width - 1, y + tile.height - 1)];
        const beyond = [x + tile.width < size[0]! ? shadeAt(picture!, x + tile.width, y) : 255, y + tile.height < size[1]! ? shadeAt(picture!, x, y + tile.height) : 255];
        return [...corners, ...beyond];
      });
      expect(seen, `run ${run}`).toEqual(tiles.map((tile) => (isDrawn.has(tile) ? [tile.shade, tile.shade, 255, 255] : [255, 255, 255, 255])));
    }
  });

  it("is read, or refused, as if nothing were joined when one piece isn't a tile of the grid", async () => {
    const random = seededRandom(472);
    const spoilers: Record<string, (tile: Tile) => Tile[]> = {
      "out of line": (tile) => [{ ...tile, left: tile.left + 3 }],
      "too low": (tile) => [{ ...tile, top: tile.top + 3 }],
      "of another size": (tile) => [{ ...tile, width: tile.width - 7 }],
      "at another scale": (tile) => [{ ...tile, across: tile.across * 0.8 }],
      "drawn inline": (tile) => [{ ...tile, inline: true }],
      turned: (tile) => [{ ...tile, turned: true }],
      "with another beside it": (tile) => [tile, { ...tile, key: "extra", left: tile.left + 0.5 }],
    };
    for (const [name, spoil] of Object.entries(spoilers)) {
      for (let run = 0; run < 30; run += 1) {
        const { tiles, columns, rows } = cutPage(random);
        const at = random.int(1, rows - 2) * columns + random.int(1, columns - 2);
        const spoiled = tiles.flatMap((tile, index) => (index === at ? spoil(tile) : [tile]));
        const page = shuffled(random, spoiled);
        expect(await outcomeOf(page, "always"), `${name}, run ${run}`).toEqual(await outcomeOf(page, "never"));
      }
    }
  });

  it.each<[string, (tiles: Tile[]) => Tile[]]>([
    ["gaps over half a tile", (tiles) => tiles.map((tile) => ({ ...tile, left: tile.left * 1.6 }))],
    ["most tiles missing", (tiles) => tiles.filter((_, index) => index < 12 || index % 12 === 0)],
  ])("stays unreadable with %s", async (_, change) => {
    const page = Array.from({ length: 144 }, (_, index): Tile => ({ key: `t${index}`, shade: 1, width: 180, height: 180, left: (index % 12) * 95, top: Math.floor(index / 12) * 95, across: 90, down: 90 }));
    expect(await outcomeOf(page, "if incomplete")).toEqual(["2270 x 2270"]);
    expect(await outcomeOf(change(page), "if incomplete")).toBe("unreadable");
  });

  /** Tiles large enough to read alone, but for the last column. */
  const narrowLast = (rows: number): Tile[] =>
    Array.from({ length: rows * 5 }, (_, index) => {
      const width = index % 5 === 4 ? 100 : 256;
      return { key: `t${index}`, shade: 1, width, height: 256, left: (index % 5) * 133, top: Math.floor(index / 5) * 133, across: width / 2, down: 128 };
    });

  it.each<[string, Tile[]]>([
    ["a tile's soft mask makes it larger than its dictionary says", narrowLast(7).map((tile) => ({ ...tile, decoded: "twice the size" }))],
    ["a narrow tile can't be decoded", narrowLast(7).map((tile, index) => (index === 4 ? { ...tile, decoded: "not at all" } : tile))],
    ["the whole would be shrunk to be sent", narrowLast(8)],
  ])("is read one by one, as if nothing were joined, when %s", async (_, page) => {
    const alone = await outcomeOf(page, "never");
    expect(alone).toHaveLength((page.length / 5) * 4);
    expect(await outcomeOf(page, "if incomplete")).toEqual(alone);
  });

  it("keeps a last column too narrow to be read alone", async () => {
    const page = narrowLast(7);
    expect(await outcomeOf(page, "never")).toEqual(Array(28).fill("256 x 256"));
    expect(await outcomeOf(page, "if incomplete")).toEqual(["1164 x 1852"]);
    // With one missing, the small ones may as well be pictures beside the others.
    expect(await outcomeOf(page.slice(0, -1), "if incomplete")).toEqual(Array(28).fill("256 x 256"));
  });

  it("stays unreadable when the tiles and their gaps are more than a page may decode", async () => {
    const tiles = (rows: number) => Array.from({ length: rows * 30 }, (_, index): Tile => ({ key: `t${index % 40}`, shade: 1, width: 190, height: 190, left: (index % 30) * 27, top: Math.floor(index / 30) * 27, across: 19, down: 19 }));
    expect(await outcomeOf(tiles(11), "if incomplete")).toHaveLength(1);
    expect(await outcomeOf(tiles(12), "if incomplete")).toBe("unreadable");
  });
});

describe("separate photos on a page", () => {
  it("are never joined, wherever they are", async () => {
    const random = seededRandom(473);
    for (let run = 0; run < 400; run += 1) {
      const isEven = random.chance(0.5);
      const [width, height] = [random.int(300, 900), random.int(300, 700)];
      const gap = random.int(3, 40);
      // Up to 8 in a neat grid of one size, or any number that aren't all of one size.
      const count = isEven ? random.int(2, 8) : random.int(2, 12);
      const columns = random.int(1, 3);
      const photos = Array.from({ length: count }, (_, index): Tile => {
        const own = isEven ? { width, height } : { width: width + index * 9, height: height + index * 5 };
        return { key: `p${index}`, shade: index + 1, ...own, left: (index % columns) * (260 + gap), top: Math.floor(index / columns) * (260 + gap), across: 260, down: (260 * own.height) / Math.max(own.height, own.width) };
      });
      const page = pageOf(shuffled(random, photos));
      const scans = await pageScans(page, 1, OPS, "always");
      if (typeof scans === "string") throw new Error(`run ${run}: ${scans}`);
      const total = scans.map((picture) => new Set(picture.flat().map(({ data }) => data[0])).size);
      expect(total, `run ${run}`).toEqual(scans.map(() => 1));
      expect(await pictureCount(page, 1, OPS, "always")).toBe(scans.length);
    }
  });

  it("in a neat grid of nine are joined only in a file that has too many pictures otherwise", async () => {
    const photos = Array.from({ length: 9 }, (_, index): Tile => ({ key: `p${index}`, shade: index + 1, width: 300, height: 300, left: (index % 3) * 160, top: Math.floor(index / 3) * 160, across: 150, down: 150 }));
    const counts = await Promise.all((["never", "if incomplete", "always"] as const).map((join) => pictureCount(pageOf(photos), 1, OPS, join)));
    expect(counts).toEqual([9, 9, 1]);
  });
});
