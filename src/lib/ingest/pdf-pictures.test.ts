// @vitest-environment node
import { deflateSync, inflateSync } from "node:zlib";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { seededRandom } from "../../test/seeded-random";
import type { WorkersAiRunner } from "../embeddings/workers-ai-embed";
import { UploadFailure } from "./error-codes";
import { extractUploadText } from "./extract";
import { fitsBudget, imageBudget } from "./pdf-limits";

/** What was going on each time a page of the file itself was about to be decoded: bytes pdf.js still held for later pages, and calls to the model. */
const opened: { heldBytes: number; calls: number }[] = [];
let callsNow = 0;

vi.mock("unpdf", async (load) => {
  const unpdf = await load<typeof import("unpdf")>();
  return {
    ...unpdf,
    getDocumentProxy: async (...args: Parameters<typeof unpdf.getDocumentProxy>) => {
      // The reader also opens copies whose pictures can't be decoded, with their filters renamed.
      const isFile = !Buffer.from((args[0] as Uint8Array).buffer).includes("/Xilter");
      const document = await unpdf.getDocumentProxy(...args);
      const getPage = document.getPage.bind(document);
      const seen = new Set<unknown>();
      document.getPage = async (number) => {
        const page = await getPage(number);
        if (seen.has(page)) return page;
        seen.add(page);
        const read = page.getOperatorList.bind(page);
        let isListed = false;
        page.getOperatorList = (...options) => {
          const held = [...(page.commonObjs as unknown as Iterable<[string, { data?: Uint8Array } | null]>)];
          if (isFile && !isListed) opened.push({ heldBytes: held.reduce((sum, [, object]) => sum + (object?.data?.byteLength ?? 0), 0), calls: callsNow });
          isListed = true;
          return read(...options);
        };
        return page;
      };
      return document;
    },
  };
});

/** Takes room away from a page's pictures, so a small file can fill it. */
let taken = 0;
vi.mock("./pdf-limits", async (load) => {
  const limits = await load<typeof import("./pdf-limits")>();
  return { ...limits, imageBudget: (fileBytes: number) => limits.imageBudget(fileBytes) - taken };
});
const leaveRoom = (bytes: number) => {
  taken = imageBudget(0) - bytes;
};

beforeEach(() => {
  opened.length = 0;
  taken = 0;
});

type Part = string | [head: string, data: Buffer];
type Page = { content: string; resources: string };

/** A file whose objects from 10 on are `parts`: each a text, or a stream's dictionary and data. */
function pdf(pages: Page[], parts: Part[]): Uint8Array {
  const objects = new Map<number, Part>();
  const first = 10 + parts.length;
  objects.set(1, "<</Type/Catalog/Pages 2 0 R>>");
  objects.set(2, `<</Type/Pages/Kids[${pages.map((_, index) => `${first + 2 * index} 0 R`).join(" ")}]/Count ${pages.length}>>`);
  objects.set(3, "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>");
  parts.forEach((part, index) => objects.set(10 + index, part));
  pages.forEach(({ content, resources }, index) => {
    objects.set(first + 2 * index, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents ${first + 2 * index + 1} 0 R/Resources<</Font<</F1 3 0 R>>${resources}>>>>`);
    objects.set(first + 2 * index + 1, ["", Buffer.from(content, "latin1")]);
  });
  const written = [...objects].flatMap(([id, part]) => {
    const [head, data] = typeof part === "string" ? [part, null] : part;
    return [Buffer.from(`${id} 0 obj\n${data ? `<<${head}/Length ${data.length}>>stream\n` : head}`, "latin1"), ...(data ? [data, Buffer.from("\nendstream")] : []), Buffer.from("\nendobj\n")];
  });
  return new Uint8Array(Buffer.concat([Buffer.from("%PDF-1.4\n"), ...written, Buffer.from(`trailer<</Root 1 0 R/Size ${first + 2 * pages.length}>>\n%%EOF`)]));
}

const packed = new Map<string, Buffer>();
const pack = (bytes: number, value: number) => {
  const key = `${bytes} ${value}`;
  if (!packed.has(key)) packed.set(key, deflateSync(Buffer.alloc(bytes, value), { level: 1 }));
  return packed.get(key)!;
};
const GREY = "/ColorSpace/DeviceGray/BitsPerComponent 8";
const rgb = "/ColorSpace/DeviceRGB/BitsPerComponent 8";
/** A deflated grey picture or mask, 8 bits a pixel unless `kind` says otherwise. */
const image = (side: number, more = "", kind = GREY, bytes = side * side, value = 0x80): Part => [`/Subtype/Image/Width ${side}/Height ${side}${kind}/Filter/FlateDecode${more}`, pack(bytes, value)];
const place = (index: number) => `q 180 0 0 180 ${20 + (index % 3) * 190} ${600 - Math.floor(index / 3) * 190} cm`;
const draws = (ids: number[]): Page => ({
  content: ids.map((id, index) => `${place(index)} /Im${id} Do Q`).join("\n"),
  resources: `/XObject<<${ids.map((id) => `/Im${id} ${id} 0 R`).join("")}>>`,
});
const TYPED: Page = { content: "BT /F1 10 Tf 20 20 Td (Quarterly report with typed text on this page) Tj ET", resources: "" };
const TEXT = "Quarterly report with typed text on this page";

/** The text a file is read as, or why it isn't, and the size of each picture the model was sent. */
async function read(bytes: Uint8Array, wait = async () => {}): Promise<{ answer: string; sent: string[]; pictures: Buffer[] }> {
  const sent: string[] = [];
  const pictures: Buffer[] = [];
  const ai: WorkersAiRunner = {
    async run(_, input) {
      const [{ content }] = input.messages as [{ content: { image_url?: { url: string } }[] }];
      const png = Buffer.from(content[1]!.image_url!.url.split(",")[1]!, "base64");
      sent.push(`${png.readUInt32BE(16)} x ${png.readUInt32BE(20)}`);
      pictures.push(png);
      callsNow += 1;
      await wait();
      callsNow -= 1;
      return { choices: [{ finish_reason: "stop", message: { content: "READ" } }] };
    },
  };
  const answer = await extractUploadText("scan.pdf", bytes, ai).then(({ text }) => text, (error: unknown) => {
    if (error instanceof UploadFailure) return error.code;
    throw error;
  });
  return { answer, sent, pictures };
}

/** 12.18 million pixels, under the cap for one picture. */
const LARGE = 3_490;
const PICTURES = [11, 12, 13];
/** Three small pictures with the mask at object 10. */
const masked = (mask: Part, key = "/SMask 10 0 R", write = (text: string) => text) =>
  new Uint8Array(Buffer.from(write(Buffer.from(pdf([draws(PICTURES)], [mask, ...PICTURES.map(() => image(220, key))])).toString("latin1")), "latin1"));

describe("a page's picture limit", () => {
  it.each<[string, () => Uint8Array]>([
    ["a large soft mask", () => masked(image(LARGE))],
    ["a large hard mask", () => masked(image(LARGE, "", "/ImageMask true/BitsPerComponent 1", Math.ceil(LARGE / 8) * LARGE), "/Mask 10 0 R")],
    ["a mask past the pixel cap", () => masked([`/Subtype/Image/Width 9000/Height 9000${GREY}`, Buffer.alloc(9)])],
    ["a mask that doesn't say it's an image", () => masked([`/Width ${LARGE}/Height ${LARGE}${GREY}/Filter/FlateDecode`, pack(LARGE * LARGE, 0x80)])],
    ["a mask of a size that isn't found", () => masked(["/Subtype/Image/Width 90 0 R/Height 90 0 R/ColorSpace/DeviceGray/BitsPerComponent 8", Buffer.alloc(9)])],
    ["a key with letters written as numbers", () => masked(image(LARGE), "/#53M#61sk 10 0 R")],
    ["a comment behind the key", () => masked(image(LARGE), "/SMask%large\n10 0 R")],
    ["two masks", () => masked(image(LARGE), "/SMask 10 0 R/Mask 10 0 R/SMask 10 0 R")],
    ["a mask of a picture with an empty byte for a space", () => masked(image(LARGE), "/SMask 10 0 R", (text) => text.replaceAll("/Subtype/Image/Width 220", "/Subtype\0/Image/Width 220"))],
    ["a mask of a picture with a comment before its data", () => masked(image(LARGE), "/SMask 10 0 R", (text) => text.replaceAll(">>stream", ">>%data\nstream"))],
    ["see-through colours", () => masked(image(300), "/Mask[0 9]")],
    // pdf.js can't read a page with one of these, or reads less of it than without.
    ["a mask that doesn't state its size plainly", () => pdf([draws([11])], [[`/Subtype/Image/Width 12 0 R/Height 220${GREY}/Filter/FlateDecode`, pack(220 * 220, 0)], image(220, "/SMask 10 0 R"), "220"])],
    ["a hard mask with a depth it can't have", () => masked(image(220, "", "/ImageMask true/BitsPerComponent 8"), "/Mask 10 0 R")],
    ["a mask with half its rows missing", () => masked(image(220, "", GREY, 220 * 110))],
    ["a mask in colour", () => masked(image(220, "", rgb, 3 * 220 * 220))],
    ["a mask that gives its depth only for how it's packed", () => masked(image(220, "/DecodeParms<</Predictor 15/Colors 1/BitsPerComponent 8/Columns 220>>", "/ColorSpace/DeviceGray", 221 * 220, 0))],
  ])("leaves out %s, and reads the picture at its own size", async (_, build) => {
    const { sent, pictures } = await read(build());
    expect(sent).toEqual(Array(sent.length).fill("220 x 220"));
    // The picture's own grey, all over.
    for (const png of pictures) expect(new Set(inflateSync(png.subarray(41, 41 + png.readUInt32BE(33))).subarray(1, 100))).toEqual(new Set([0x80]));
    expect(sent.length).toBeGreaterThan(0);
  });

  /** Black on see-through, blended with black, so every sample is 0. Only the mask, `side` wide, tells the writing (its left half) from the page. */
  const blended = (matte: string, side = 220, more: Part[] = [], colour = 0) => {
    const alpha = deflateSync(Buffer.from(Array.from({ length: side * side }, (_, index) => (index % side < side / 2 ? 255 : 0))));
    return pdf([draws([11])], [[`/Subtype/Image/Width ${side}/Height ${side}${GREY}${matte}/Filter/FlateDecode`, alpha], image(220, "/SMask 10 0 R", GREY, 220 * 220, colour), ...more]);
  };
  /** A picture's size, and the first and last grey of its first row. */
  const seen = async (file: Uint8Array) => {
    const { sent, pictures } = await read(file);
    const raw = inflateSync(pictures[0]!.subarray(41, 41 + pictures[0]!.readUInt32BE(33)));
    return [...sent, raw[1], raw[3 * pictures[0]!.readUInt32BE(16)]];
  };
  const again = (file: Uint8Array) => {
    const text = Buffer.from(file);
    const [from, to] = [text.indexOf("10 0 obj"), text.indexOf("11 0 obj")];
    return new Uint8Array(Buffer.concat([text, Buffer.from("\n"), text.subarray(from, to), Buffer.from("trailer<</Root 1 0 R/Size 99>>\n%%EOF")]));
  };
  it.each<[string, () => Uint8Array, (string | number)[]]>([
    ["keeps the mask of a picture blended with a matte", () => blended("/Matte[0]"), ["220 x 220", 0, 255]],
    ["keeps one larger than its picture, at its size", () => blended("/Matte[0]", 440), ["440 x 440", 0, 255]],
    ["keeps one whose matte is written elsewhere", () => blended("/Matte 12 0 R", 220, ["[0]"]), ["220 x 220", 0, 255]],
    ["keeps one that was saved twice", () => again(blended("/Matte[0]")), ["220 x 220", 0, 255]],
    ["keeps one without a matte", () => blended(""), ["220 x 220", 0, 255]],
    ["keeps one smaller than its picture", () => blended("", 110), ["220 x 220", 0, 255]],
    ["leaves out one larger than its picture without a matte", () => blended("", 440), ["220 x 220", 0, 0]],
    ["leaves out one that was saved twice without a matte", () => again(blended("")), ["220 x 220", 0, 0]],
    ["reads white on see-through on black", () => blended("", 220, [], 255), ["220 x 220", 255, 0]],
  ])("%s: without it, what's see-through would be as dark as the colour under it", async (_, build, expected) => {
    expect(await seen(build())).toEqual(expected);
  });

  /** Letters as rows of dots, on a picture that's black all over: only its mask holds the word. */
  const WORD = ["###..##..###.##.", "#.#.#..#..#..#.#", "###.####..#..#.#", "#...#..#..#..#.#", "#...#..#.###.##."];
  const DOT = 20;
  const word = (key: string, kind: string, bits: number) => {
    const [width, height] = [DOT * WORD[0]!.length, DOT * WORD.length * 2];
    const isInk = (x: number, y: number) => WORD[Math.floor(y / DOT)]?.[Math.floor(x / DOT)] === "#";
    const row = (y: number) => Array.from({ length: (width * bits) / 8 }, (_, at) =>
      bits === 8 ? (isInk(at, y) ? 255 : 0) : Array.from({ length: 8 }, (_, bit) => (isInk(8 * at + bit, y) ? 0 : 0x80 >> bit)).reduce((sum, value) => sum + value, 0));
    const mask = deflateSync(Buffer.from(Array.from({ length: height }, (_, y) => row(y)).flat()));
    const size = `/Subtype/Image/Width ${width}/Height ${height}`;
    return pdf([draws([11])], [[`${size}${kind}/Filter/FlateDecode`, mask], [`${size}${rgb}/Filter/FlateDecode/${key} 10 0 R`, pack(3 * width * height, 0)]]);
  };
  /** Reads the word only if the picture shows it, dark on light. */
  const reader: WorkersAiRunner = {
    async run(_, input) {
      const [{ content }] = input.messages as [{ content: { image_url?: { url: string } }[] }];
      const png = Buffer.from(content[1]!.image_url!.url.split(",")[1]!, "base64");
      const raw = inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)));
      const stride = raw.length / png.readUInt32BE(20);
      const rows = WORD.map((dots, y) => [...dots].map((_, x) => (raw[(y * DOT + DOT / 2) * stride + 1 + 3 * (x * DOT + DOT / 2)]! < 128 ? "#" : ".")).join(""));
      return { choices: [{ finish_reason: "stop", message: { content: rows.join() === WORD.join() ? "PAID" : "" } }] };
    },
  };
  it.each([
    ["soft mask", "SMask", GREY, 8],
    ["hard mask", "Mask", "/ImageMask true/BitsPerComponent 1", 1],
  ])("reads a word that's black on see-through, over black: its %s is kept", async (_, key, kind, bits) => {
    expect((await extractUploadText("signed.pdf", word(key, kind, bits), reader)).text).toBe("PAID");
  });

  it("leaves out the masks of a page they'd take over the limit, and keeps those of the others", async () => {
    // Under its mask, one of the first page's two takes 8 bytes a pixel, and 3 without it.
    const half = (side: number): Part => [`/Subtype/Image/Width ${side}/Height ${side}${GREY}/Filter/FlateDecode`, deflateSync(Buffer.concat([Buffer.alloc((side * side) / 2, 255), Buffer.alloc((side * side) / 2)]), { level: 1 })];
    const black = (side: number, mask: number) => image(side, `/SMask ${mask} 0 R`, rgb, 3 * side * side, 0);
    const { answer, sent, pictures } = await read(pdf([draws([11, 12]), draws([14])], [half(2_700), black(2_700, 10), black(2_700, 10), half(220), black(220, 13)]));
    expect([answer, sent]).toEqual(["READ\n\nREAD\n\nREAD", ["1350 x 1350", "1350 x 1350", "220 x 220"]]);
    // The last grey, which is see-through.
    expect(pictures.map((png) => inflateSync(png.subarray(41, 41 + png.readUInt32BE(33))).at(-1))).toEqual([0, 0, 255]);
  });

  /** The file with an object saved once more, which is then the one that counts. */
  const plus = (file: Uint8Array, object: string) => new Uint8Array(Buffer.concat([file, Buffer.from(`\n${object}\nendobj\ntrailer<</Root 1 0 R/Size 99>>\n%%EOF`, "latin1")]));

  /** The file with a table of its objects, where the last of each number counts and `id` is the first one packed in `within`. */
  const withTable = (file: Uint8Array, id: number, within: number) => {
    const text = Buffer.from(file).toString("latin1");
    const table = Buffer.alloc(100 * 7);
    for (const { 1: number, index } of text.matchAll(/(?<!\d)(\d+) 0 obj\n/g)) {
      table[7 * Number(number)] = 1;
      table.writeUInt32BE(index, 7 * Number(number) + 1);
    }
    table.fill(0, 7 * id, 7 * id + 7);
    table[7 * id] = 2;
    table.writeUInt32BE(within, 7 * id + 1);
    const start = text.lastIndexOf("trailer");
    return new Uint8Array(Buffer.concat([file.subarray(0, start), Buffer.from(`99 0 obj\n<</Type/XRef/Size 100/W[1 4 2]/Root 1 0 R/Length ${table.length}>>stream\n`), table, Buffer.from(`\nendstream\nendobj\nstartxref\n${start}\n%%EOF`)]));
  };
  const packedNumber = (id: number, value: number) => `<</Type/ObjStm/N 1/First 5/Length ${5 + String(value).length}>>stream\n${id} 0 ${value}\nendstream`;

  it("leaves out a mask that was saved twice, also with a comment in its object's first line", async () => {
    const [head, data] = image(220, "", GREY, 220 * 220, 0) as [string, Buffer];
    const file = plus(masked(image(220)), `10 %saved again\n0 obj\n<<${head}/Length ${data.length}>>stream\n${data.toString("latin1")}\nendstream`);
    const { pictures } = await read(file);
    expect(pictures.map((png) => inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)))[1])).toEqual([0x80, 0x80, 0x80]);
  });

  it("reads a matte's mask at the size that was saved last", async () => {
    const mask: Part = [`/Subtype/Image/Width 12 0 R/Height 12 0 R${GREY}/Matte[0]/Filter/FlateDecode`, pack(220 * 220, 255)];
    const file = pdf([draws([11])], [mask, image(220, "/SMask 10 0 R"), "440"]);
    expect((await read(plus(file, "12 0 obj\n220"))).sent).toEqual(["220 x 220"]);
  });

  /** Eight pictures, each `size` in its dictionary. */
  const eight = (size: string, ...more: Part[]) =>
    pdf([draws([10, 11, 12, 13, 14, 15, 16, 17])], [...Array.from({ length: 8 }, (): Part => [`/Subtype/Image${size}${GREY}/Filter/FlateDecode`, pack(220 * 220, 0x80)]), ...more]);
  it("reads a picture whose size is written elsewhere at the size that was saved last", async () => {
    const file = eight("/Width 18 0 R/Height 220", "440");
    expect((await read(plus(file, "18 0 obj\n220"))).sent).toEqual(Array(8).fill("220 x 220"));
  });

  it.each<[string, (file: Uint8Array) => Uint8Array]>([
    ["with a point", (file) => plus(file, "18 0 obj\n220.0")],
    ["with a comment", (file) => plus(file, "18 0 obj\n220 % wide")],
    ["with a comment in front", (file) => plus(file, "18 0 obj % wide\n220")],
    ["in a packed object", (file) => withTable(plus(file, `50 0 obj\n${packedNumber(18, 220)}`), 18, 50)],
  ])("reads a picture at its new size when that was saved %s", async (_, save) => {
    expect((await read(save(eight("/Width 18 0 R/Height 220", "440")))).sent).toEqual(Array(8).fill("220 x 220"));
  });

  it("reads a matte's mask whose size is a number of its own in a file that also has packed objects", async () => {
    const mask: Part = [`/Subtype/Image/Width 12 0 R/Height 12 0 R${GREY}/Matte[0]/Filter/FlateDecode`, pack(220 * 220, 255)];
    const file = pdf([draws([11])], [mask, image(220, "/SMask 10 0 R"), "220", ["/Type/ObjStm/N 1/First 5", Buffer.from("40 0 7")]]);
    expect((await read(withTable(file, 40, 13))).sent).toEqual(["220 x 220"]);
  });

  it("counts a picture at the size it gives itself, not at one given for how it's packed", async () => {
    const file = eight(`/Width +${LARGE}/Height +${LARGE}/DecodeParms<</Width 220/Height 220>>`);
    expect(await read(file)).toMatchObject({ answer: "PAGE_TOO_HEAVY", sent: [] });
    expect(opened).toEqual([]);
  });

  it("counts a picture whose size isn't found by its own kind, not as another of that size", async () => {
    // Its size is in a packed object, as newer files have it.
    const numbers = Buffer.from(`20 0 ${LARGE}`);
    const colour: Part = [`/Subtype/Image/Width 20 0 R/Height 20 0 R${rgb}/Filter/FlateDecode`, pack(3 * LARGE * LARGE, 0)];
    const parts: Part[] = [image(LARGE, "", "/ColorSpace/DeviceGray/BitsPerComponent 1", Math.ceil(LARGE / 8) * LARGE), ...Array.from({ length: 4 }, () => colour), ["/Type/ObjStm/N 1/First 5", numbers]];
    const packedFile = withTable(pdf([draws([10, 11, 12, 13, 14])], parts), 20, 15);
    expect(await read(packedFile)).toMatchObject({ answer: "PAGE_TOO_HEAVY", sent: [] });
    expect(opened).toEqual([]);
  });

  it("reads pictures without their masks in a file with a part that can't be identified", async () => {
    const file = plus(masked(image(220, "", GREY, 220 * 220, 0x40)), "x 0 obj\n<</Width 1>>stream\n\nendstream");
    const { pictures } = await read(file);
    expect(pictures.map((png) => inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)))[1])).toEqual([0x80, 0x80, 0x80]);
  });

  it.each([[NaN, false], [-1, false], [Infinity, false], [101, false], [100, true], [0, true]])("a count of %d bytes fits 100: %s", (bytes, fits) => {
    expect(fitsBudget(bytes, 100)).toBe(fits);
  });

  it("counts a matte's mask, also when another page's picture of that size has none", async () => {
    const [matte, own] = [image(2_950, "/Matte[0]"), image(2_950, "/SMask 10 0 R")];
    expect((await read(pdf([draws([11])], [matte, own]))).sent).toEqual(["1475 x 1475"]);
    expect(await read(pdf([draws([11, 12])], [matte, own, own]))).toMatchObject({ answer: "PAGE_TOO_HEAVY", sent: [] });
    expect(await read(masked(image(LARGE, "/Matte[0]")))).toMatchObject({ answer: "PAGE_TOO_HEAVY", sent: [] });
    // Its size can't be known, so neither can what it takes.
    expect(await read(masked(["/Subtype/Image/Width 90 0 R/Height 90 0 R/Matte[0]/ColorSpace/DeviceGray/BitsPerComponent 8", Buffer.alloc(9)]))).toMatchObject({ answer: "PAGE_TOO_HEAVY", sent: [] });
    expect(opened).toHaveLength(1);
  });

  it.each<[string, () => Uint8Array, string]>([
    ["reads a picture whose data ends a byte early", () => pdf([draws([10])], [image(220, "", rgb, 3 * 220 * 220 - 1)]), "READ"],
    ["reads one under a mask whose last row is missing", () => pdf([draws([11])], [image(220), image(220, "/SMask 10 0 R", rgb, 3 * 220 * 219)]), "READ"],
    ["reads a black and white one whose last row is missing", () => pdf([draws([11])], [image(224), image(224, "/SMask 10 0 R", "/ColorSpace/DeviceGray/BitsPerComponent 1", 28 * 223)]), "READ"],
    ["doesn't take a third of one for a page", () => pdf([draws([10])], [image(220, "", rgb, 220 * 220)]), "PAGE_UNREADABLE"],
    ["doesn't take a third of one under a mask for a page either", () => pdf([draws([11])], [image(220), image(220, "/SMask 10 0 R", rgb, 220 * 220)]), "PAGE_UNREADABLE"],
  ])("%s", async (_, build, answer) => {
    expect((await read(build())).answer).toBe(answer);
  });

  it.each([
    ["twice", `/Width 220/Height 220/Width ${LARGE}/Height ${LARGE}`],
    ["also under its short name", `/Width 220/Height 220/W ${LARGE}/H ${LARGE}`],
    ["also with letters written as numbers", `/Width 220/Height 220/#57idth ${LARGE}/#48eight ${LARGE}`],
  ])("counts the largest size when a picture gives it %s", async (_, size) => {
    const picture: Part = [`/Subtype/Image${size}${GREY}/Filter/RunLengthDecode`, Buffer.from([129, 9, 128])];
    expect(await read(pdf([draws([10, 11])], [picture, picture]))).toMatchObject({ answer: "PAGE_TOO_HEAVY", sent: [] });
    expect(opened).toEqual([]);
  });

  it("reads small pictures under a large mask one by one, and joins them when a file has too many", async () => {
    const page = (count: number) => {
      const ids = Array.from({ length: count }, (_, index) => 11 + index);
      return pdf([draws(ids)], [image(LARGE), ...ids.map(() => image(220, "/SMask 10 0 R"))]);
    };
    expect((await read(page(12))).sent).toHaveLength(12);
    expect((await read(page(60))).sent).toHaveLength(60);
    expect((await read(page(61))).sent).toHaveLength(1);
  });

  const square = (kind: string, bytesPerPixel: number, ...more: Part[]) => () => pdf([draws([10])], [image(LARGE, "", kind, LARGE * LARGE * bytesPerPixel), ...more]);
  /** Turns eight inks into the four of print. */
  const INKS: Part = [`/FunctionType 4/Domain[${"0 1 ".repeat(8)}]/Range[${"0 1 ".repeat(4)}]`, Buffer.from("{pop pop pop pop}")];
  it.each<[string, () => Uint8Array]>([
    ["at 16 bits a colour", square("/ColorSpace/DeviceRGB/BitsPerComponent 16", 6)],
    ["at 16 bits a colour, in a colour profile given by reference", () => pdf([draws([10])], [image(LARGE, "", "/ColorSpace 11 0 R/BitsPerComponent 16", 6 * LARGE * LARGE), "[/ICCBased 12 0 R]", ["/N 3", Buffer.from("profile")]])],
    ["in many inks", square("/ColorSpace[/DeviceN[/A/B/C/D/E/F/G/H]/DeviceCMYK 11 0 R]/BitsPerComponent 8", 8, INKS)],
    ["packed as differences between rows", () => pdf([draws([10])], [image(LARGE, `/DecodeParms<</Predictor 12/Colors 3/Columns ${LARGE}>>`, "/ColorSpace/DeviceRGB/BitsPerComponent 8", (3 * LARGE + 1) * LARGE, 0)])],
  ])("counts bytes, not only pixels: one picture under 12 megapixels is refused %s", async (_, build) => {
    expect(await read(build())).toMatchObject({ answer: "PAGE_TOO_HEAVY", sent: [] });
  });

  it("keeps the words of a captioned page whose picture is over the limit, and fails a file that would lose a page", async () => {
    const heavy = image(LARGE, "", "/ColorSpace/DeviceRGB/BitsPerComponent 16", 6 * LARGE * LARGE);
    const { content, resources } = draws([10]);
    const captioned: Page = { content: `${content} BT /F1 10 Tf 20 20 Td (The old mill) Tj ET`, resources };
    expect(await read(pdf([TYPED, captioned], [heavy]))).toMatchObject({ answer: `${TEXT}\n\nThe old mill`, sent: [] });
    expect(await read(pdf([TYPED, { content, resources }], [heavy]))).toMatchObject({ answer: "PAGE_TOO_HEAVY", sent: [] });
  });

  it.each<[string, () => Uint8Array]>([
    ["in greys", square(GREY, 1)],
    ["in colour", square("/ColorSpace/DeviceRGB/BitsPerComponent 8", 3)],
    ["in inks", square("/ColorSpace/DeviceCMYK/BitsPerComponent 8", 4)],
    ["in black and white", () => pdf([draws([10])], [image(LARGE, "", "/ColorSpace/DeviceGray/BitsPerComponent 1", Math.ceil(LARGE / 8) * LARGE)])],
    ["with a palette", square(`/ColorSpace[/Indexed/DeviceRGB 255<${"a0b0c0".repeat(256)}>]/BitsPerComponent 8`, 1)],
  ])("reads one picture just under 12 megapixels %s", async (_, build) => {
    expect(await read(build())).toMatchObject({ answer: "READ", sent: ["1745 x 1745"] });
  });

  it("reads a page of twelve colour pictures that fit together", async () => {
    const ids = Array.from({ length: 12 }, (_, index) => 10 + index);
    const { sent } = await read(pdf([draws(ids)], ids.map(() => image(1_400, "", "/ColorSpace/DeviceRGB/BitsPerComponent 8", 3 * 1_400 * 1_400))));
    expect(sent).toEqual(Array(12).fill("1400 x 1400"));
  });

  const inside: Record<string, (ids: number[]) => { page: Page; parts: Part[] }> = {
    form: (ids) => ({ page: draws([20]), parts: [[`/Subtype/Form/BBox[0 0 612 792]/Resources<<${draws(ids).resources}>>`, Buffer.from(draws(ids).content)]] }),
    pattern: (ids) => ({
      page: { content: "/Pattern cs /P1 scn 0 0 612 792 re f", resources: "/Pattern<</P1 20 0 R>>" },
      parts: [[`/Type/Pattern/PatternType 1/PaintType 1/TilingType 1/BBox[0 0 612 792]/XStep 612/YStep 792/Resources<<${draws(ids).resources}>>`, Buffer.from(draws(ids).content)]],
    }),
    "font's character": (ids) => ({
      page: { content: "BT /T3 10 Tf 20 20 Td (a) Tj ET", resources: "/Font<</T3 20 0 R>>" },
      parts: [
        `<</Type/Font/Subtype/Type3/FontBBox[0 0 612 792]/FontMatrix[0.001 0 0 0.001 0 0]/CharProcs<</a 21 0 R>>/Encoding<</Type/Encoding/Differences[97/a]>>/FirstChar 97/LastChar 97/Widths[1000]/Resources<<${draws(ids).resources}>>>>`,
        ["", Buffer.from(`1000 0 d0 ${draws(ids).content}`)],
      ],
    }),
  };
  it.each(Object.keys(inside))("counts pictures inside a %s", async (kind) => {
    const { page, parts } = inside[kind]!(PICTURES);
    const filler = Array.from({ length: 6 }, () => "null");
    const file = pdf([page], [image(300), ...PICTURES.map(() => image(LARGE)), ...filler, ...parts]);
    // One letter is text, so that page keeps it.
    expect(await read(file)).toMatchObject({ answer: kind === "font's character" ? "a" : "PAGE_TOO_HEAVY", sent: [] });
    expect(opened).toEqual([]);
  });

  it("refuses data that is packed twice and unpacks to more than its size can hold", async () => {
    const twice = deflateSync(pack(100_000_000, 0));
    const file = pdf([draws([10])], [[`/Subtype/Image/Width 220/Height 220${GREY}/Filter[/FlateDecode/FlateDecode]`, twice]]);
    expect(file.byteLength).toBeLessThan(10_000);
    expect(await read(file)).toMatchObject({ answer: "ARCHIVE_TOO_LARGE", sent: [] });
  });

  it.each([" ", "", "%c\n"])("counts what inline pictures take, not only their pixels (BI, then %j)", async (space) => {
    const inline = (kind: string) => Array(3).fill(`q 612 0 0 792 0 0 cm BI${space}/W 2400 /H 2400 ${kind} ID xx EI Q`).join(" ");
    expect(await read(pdf([{ content: inline("/CS /CMYK /BPC 16"), resources: "" }], []))).toMatchObject({ answer: "PAGE_TOO_HEAVY", sent: [] });
  });

  it("refuses inline data that unpacks to more than its size can hold", async () => {
    const data = pack(100_000_000, 0).toString("latin1");
    const page = { content: `q 612 0 0 792 0 0 cm BI /W 220 /H 220 /CS /G /BPC 8 /F /Fl ID ${data} EI Q`, resources: "" };
    expect(await read(pdf([page], []))).toMatchObject({ answer: "ARCHIVE_TOO_LARGE", sent: [] });
  });
});

/** A plain grey JPEG with every colour at full resolution: each block of 8 x 8 is two bits, both 0. */
function jpeg(width: number, height: number, colours: number): Part {
  const segment = (marker: number, ...body: number[]) => Buffer.from([0xff, marker, 0, body.length + 2, ...body]);
  const each = (of: (colour: number) => number[]) => Array.from({ length: colours }, (_, colour) => of(colour + 1)).flat();
  /** One code, a single bit long, for the value 0. */
  const codes = (table: number) => segment(0xc4, table, 1, ...Array<number>(15).fill(0), 0);
  const data = Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    segment(0xdb, 0, ...Array<number>(64).fill(1)),
    segment(0xc0, 8, height >> 8, height & 255, width >> 8, width & 255, colours, ...each((colour) => [colour, 0x11, 0])),
    codes(0x00),
    codes(0x10),
    segment(0xda, colours, ...each((colour) => [colour, 0]), 0, 63, 0),
    Buffer.alloc(Math.ceil((Math.ceil(width / 8) * Math.ceil(height / 8) * colours) / 4)),
    Buffer.from([0xff, 0xd9]),
  ]);
  return [`/Subtype/Image/Width ${width}/Height ${height}/ColorSpace/${colours === 4 ? "DeviceCMYK" : "DeviceRGB"}/BitsPerComponent 8/Filter/DCTDecode`, data];
}

describe("the room for one page's pictures", () => {
  it.each<[string, () => Uint8Array, object]>([
    ["reads a 12 megapixel phone photo at full colour resolution, as the Worker can", () => pdf([draws([10])], [jpeg(4_032, 3_024, 3)]), { answer: "READ", sent: ["2016 x 1512"] }],
    ["refuses it in a file 2 MB larger", () => pdf([draws([10])], [jpeg(4_032, 3_024, 3), ["", Buffer.alloc(2_000_000, 32)]]), { answer: "PAGE_TOO_HEAVY", sent: [] }],
    ["refuses it in four colours", () => pdf([draws([10])], [jpeg(4_032, 3_024, 4)]), { answer: "PAGE_TOO_HEAVY", sent: [] }],
  ])("%s", async (_, build, expected) => {
    expect(await read(build())).toMatchObject(expected);
  });
});

describe("what's held from one page to the next", () => {
  it("holds the file once while its pictures are decoded", async () => {
    // Packed as differences between rows, this page takes 3.3 MB. Beside it there's room for the file once.
    const page: Part = ["/Subtype/Image/Width 500/Height 500/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/FlateDecode/DecodeParms<</Predictor 15/Colors 3/Columns 500>>", pack((3 * 500 + 1) * 500, 0)];
    leaveRoom(6_600_000);
    const file = pdf([draws([10])], [page, ["", Buffer.alloc(3_000_000, 32)]]);
    expect((await read(file)).answer).toBe("READ");
    expect(file.byteLength).toBe(0);
  });

  it("keeps no picture that several pages draw", async () => {
    // Each is on two pages in a row, which is when pdf.js keeps one for the rest of the file.
    const ids = Array.from({ length: 5 }, (_, index) => 10 + index);
    const { answer } = await read(pdf(ids.flatMap((id) => [draws([id]), draws([id])]), ids.map((_, index) => image(1_000 + index))));
    expect(answer.split("\n\n")).toHaveLength(10);
    expect(opened.map(({ heldBytes }) => heldBytes)).toEqual(Array(10).fill(0));
  });

  it.each([
    ["opens the next page while the last one's picture is being sent, when both fit", 210, 1],
    ["waits until it's sent when the next page needs its room", 400, 0],
  ])("%s", async (_, side, calls) => {
    // The first page's picture is noise, which doesn't pack: 0.6 MB while it's sent. The next one takes 0.5 or 1.9 MB.
    const random = seededRandom(5);
    const noise = Buffer.from(Uint8Array.from({ length: 3 * 220 * 220 }, () => random.int(0, 255)));
    leaveRoom(2_200_000);
    const file = pdf([draws([10]), draws([11])], [[`/Subtype/Image/Width 220/Height 220${rgb}`, noise], image(side, "", rgb, 3 * side * side)]);
    // The model answers once the next page is open, or after far more turns than opening it takes.
    const { answer } = await read(file, async () => {
      for (let turn = 0; opened.length < 2 && turn < 2_000; turn += 1) await new Promise((resolve) => setImmediate(resolve));
    });
    expect([answer, opened.map((page) => page.calls)]).toEqual(["READ\n\nREAD", [0, calls]]);
  });
});
