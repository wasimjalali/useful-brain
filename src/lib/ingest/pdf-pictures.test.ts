// @vitest-environment node
import { deflateSync } from "node:zlib";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { seededRandom } from "../../test/seeded-random";
import type { WorkersAiRunner } from "../embeddings/workers-ai-embed";
import { UploadFailure } from "./error-codes";
import { extractUploadText } from "./extract";

/** What was going on each time a page of the file itself was about to be decoded: bytes pdf.js still held for later pages, and calls to the model. */
const opened: { heldBytes: number; calls: number }[] = [];
let callsNow = 0;
/** The reader opens the file itself first, and copies whose pictures can't be decoded after it. */
let documents = 0;

vi.mock("unpdf", async (load) => {
  const unpdf = await load<typeof import("unpdf")>();
  return {
    ...unpdf,
    getDocumentProxy: async (...args: Parameters<typeof unpdf.getDocumentProxy>) => {
      const document = await unpdf.getDocumentProxy(...args);
      const isFirst = documents === 0;
      documents += 1;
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
          if (isFirst && !isListed) opened.push({ heldBytes: held.reduce((sum, [, object]) => sum + (object?.data?.byteLength ?? 0), 0), calls: callsNow });
          isListed = true;
          return read(...options);
        };
        return page;
      };
      return document;
    },
  };
});

beforeEach(() => {
  opened.length = 0;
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
async function read(bytes: Uint8Array, wait = async () => {}): Promise<{ answer: string; sent: string[] }> {
  const sent: string[] = [];
  documents = 0;
  const ai: WorkersAiRunner = {
    async run(_, input) {
      const [{ content }] = input.messages as [{ content: { image_url?: { url: string } }[] }];
      const png = Buffer.from(content[1]!.image_url!.url.split(",")[1]!, "base64");
      sent.push(`${png.readUInt32BE(16)} x ${png.readUInt32BE(20)}`);
      callsNow += 1;
      await wait();
      callsNow -= 1;
      return { response: "READ" };
    },
  };
  const answer = await extractUploadText("scan.pdf", bytes, ai).then(({ text }) => text, (error: unknown) => {
    if (error instanceof UploadFailure) return error.code;
    throw error;
  });
  return { answer, sent };
}

/** 12.18 million pixels, under the cap for one picture. */
const LARGE = 3_490;
const PICTURES = [11, 12, 13];
/** Three small pictures with the mask at object 10. */
const masked = (mask: Part, key = "/SMask 10 0 R", ...more: Part[]) => pdf([draws(PICTURES)], [mask, ...PICTURES.map(() => image(220, key)), ...more]);

describe("a page's picture limit", () => {
  it.each<[string, () => Uint8Array]>([
    ["share a large soft mask", () => masked(image(LARGE))],
    ["share a large soft mask with a matte colour", () => masked(image(LARGE, "/Matte[0]"))],
    ["share a large soft mask of 1 bit a pixel", () => masked(image(LARGE, "", "/ColorSpace/DeviceGray/BitsPerComponent 1", Math.ceil(LARGE / 8) * LARGE))],
    ["share a large hard mask", () => masked(image(LARGE, "", "/ImageMask true/BitsPerComponent 1", Math.ceil(LARGE / 8) * LARGE), "/Mask 10 0 R")],
    ["have a mask that doesn't say it's an image", () => masked([`/Width ${LARGE}/Height ${LARGE}${GREY}/Filter/FlateDecode`, pack(LARGE * LARGE, 0x80)])],
    ["have a mask under short names", () => masked([`/Subtype/Image/W ${LARGE}/H ${LARGE}/CS/G/BPC 8/F/Fl`, pack(LARGE * LARGE, 0x80)])],
    ["have a mask that gives its size by reference", () => masked(["/Subtype/Image/Width 14 0 R/Height 14 0 R/ColorSpace/DeviceGray/BitsPerComponent 8/Filter/FlateDecode", pack(LARGE * LARGE, 0x80)], undefined, String(LARGE))],
    ["have a mask with another size inside one of its settings", () => masked([`/Subtype/Image/DecodeParms<</Width 9/Height 9>>/Width ${LARGE}/Height ${LARGE}${GREY}/Filter/FlateDecode`, pack(LARGE * LARGE, 0x80)])],
  ])("counts masks: a page is refused when its small pictures %s", async (_, build) => {
    const file = build();
    expect(file.byteLength).toBeLessThan(100_000);
    expect(await read(file)).toEqual({ answer: "IMAGE_TOO_LARGE", sent: [] });
  });

  it("refuses a page whose picture has a mask of a size that can't be found", async () => {
    // Its width is in object 90, which isn't in the file's plain bytes.
    const file = pdf([draws([11])], [image(300), ["/Subtype/Image/Width 220/Height 220/ColorSpace/DeviceGray/BitsPerComponent 8/SMask 12 0 R", Buffer.alloc(48_400)], ["/Subtype/Image/Width 90 0 R/Height 220/ColorSpace/DeviceGray/BitsPerComponent 8", Buffer.alloc(48_400)]]);
    expect(await read(file)).toEqual({ answer: "IMAGE_TOO_LARGE", sent: [] });
  });

  it("counts a mask for each picture that uses it, and reads the page when they fit", async () => {
    const page = (pictures: number[]) => pdf([draws(pictures)], [image(2_000), ...pictures.map(() => image(220, "/SMask 10 0 R"))]);
    expect((await read(page([11, 12, 13]))).sent).toEqual(Array(3).fill("2000 x 2000"));
    expect(await read(page([11, 12, 13, 14, 15, 16]))).toEqual({ answer: "IMAGE_TOO_LARGE", sent: [] });
  });

  it("keeps the text of a page whose masks are too large, and reads the file's other pages", async () => {
    const captioned = draws([11, 12, 13]);
    captioned.content += " BT /F1 10 Tf 20 20 Td (Office) Tj ET";
    const file = pdf([captioned, draws([14])], [image(LARGE), ...PICTURES.map(() => image(220, "/SMask 10 0 R")), image(220)]);
    expect(await read(file)).toEqual({ answer: "Office\n\nREAD", sent: ["220 x 220"] });
  });

  it("knows a page's own pictures from others of the same size", async () => {
    const plain = [14, 15, 16];
    const typed = draws([11, 12, 13]);
    typed.content += ` ${TYPED.content}`;
    const file = pdf([typed, draws(plain)], [image(LARGE), ...PICTURES.map(() => image(220, "/SMask 10 0 R")), ...plain.map(() => image(220))]);
    expect(await read(file)).toEqual({ answer: `${TEXT}\n\nREAD\n\nREAD\n\nREAD`, sent: Array(3).fill("220 x 220") });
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
    expect(await read(build())).toEqual({ answer: "IMAGE_TOO_LARGE", sent: [] });
  });

  it.each<[string, () => Uint8Array]>([
    ["in greys", square(GREY, 1)],
    ["in colour", square("/ColorSpace/DeviceRGB/BitsPerComponent 8", 3)],
    ["in inks", square("/ColorSpace/DeviceCMYK/BitsPerComponent 8", 4)],
    ["in black and white", () => pdf([draws([10])], [image(LARGE, "", "/ColorSpace/DeviceGray/BitsPerComponent 1", Math.ceil(LARGE / 8) * LARGE)])],
    ["with a palette", square(`/ColorSpace[/Indexed/DeviceRGB 255<${"a0b0c0".repeat(256)}>]/BitsPerComponent 8`, 1)],
  ])("reads one picture just under 12 megapixels %s", async (_, build) => {
    expect(await read(build())).toEqual({ answer: "READ", sent: ["1745 x 1745"] });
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
    const { page, parts } = inside[kind]!([11, 12, 13]);
    const filler = Array.from({ length: 6 }, () => "null");
    const file = pdf([page], [image(LARGE), ...PICTURES.map(() => image(220, "/SMask 10 0 R")), ...filler, ...parts]);
    // One letter is text, so that page keeps it.
    expect(await read(file)).toEqual({ answer: kind === "font's character" ? "a" : "IMAGE_TOO_LARGE", sent: [] });
    expect(opened).toEqual([]);
  });

  it("refuses data that is packed twice and unpacks to more than its size can hold", async () => {
    const twice = deflateSync(pack(100_000_000, 0));
    const file = pdf([draws([10])], [[`/Subtype/Image/Width 220/Height 220${GREY}/Filter[/FlateDecode/FlateDecode]`, twice]]);
    expect(file.byteLength).toBeLessThan(10_000);
    expect(await read(file)).toEqual({ answer: "ARCHIVE_TOO_LARGE", sent: [] });
  });

  it("goes by the size a JBIG2 picture gives itself", async () => {
    const page = Buffer.alloc(30);
    // Segment 0, page information, of page 1, 19 bytes long: 40,000 pixels wide and high.
    page.writeUInt8(48, 4);
    page.writeUInt8(1, 6);
    page.writeUInt32BE(19, 7);
    page.writeUInt32BE(40_000, 11);
    page.writeUInt32BE(40_000, 15);
    const file = pdf([draws([10])], [["/Subtype/Image/Width 220/Height 220/ColorSpace/DeviceGray/BitsPerComponent 1/Filter/JBIG2Decode", page]]);
    expect(await read(file)).toEqual({ answer: "IMAGE_TOO_LARGE", sent: [] });
  });

  it("counts what inline pictures take, not only their pixels", async () => {
    const inline = (kind: string) => Array(3).fill(`q 612 0 0 792 0 0 cm BI /W 2400 /H 2400 ${kind} ID xx EI Q`).join(" ");
    expect(await read(pdf([{ content: inline("/CS /CMYK /BPC 16"), resources: "" }], []))).toEqual({ answer: "IMAGE_TOO_LARGE", sent: [] });
  });

  it("refuses inline data that unpacks to more than its size can hold", async () => {
    const data = pack(100_000_000, 0).toString("latin1");
    const page = { content: `q 612 0 0 792 0 0 cm BI /W 220 /H 220 /CS /G /BPC 8 /F /Fl ID ${data} EI Q`, resources: "" };
    expect(await read(pdf([page], []))).toEqual({ answer: "ARCHIVE_TOO_LARGE", sent: [] });
  });
});

describe("what's held from one page to the next", () => {
  it("keeps no picture that several pages draw", async () => {
    // Each is on two pages in a row, which is when pdf.js keeps one for the rest of the file.
    const ids = Array.from({ length: 5 }, (_, index) => 10 + index);
    const { answer } = await read(pdf(ids.flatMap((id) => [draws([id]), draws([id])]), ids.map((_, index) => image(1_000 + index))));
    expect(answer.split("\n\n")).toHaveLength(10);
    expect(opened.map(({ heldBytes }) => heldBytes)).toEqual(Array(10).fill(0));
  });

  it("waits for the last page's pictures to be sent before it opens one that needs their room", async () => {
    const random = seededRandom(5);
    // Noise doesn't pack, so it's sent at its full size.
    const noise = Buffer.from(Uint8Array.from({ length: 3 * 1_800 * 1_800 }, () => random.int(0, 255)));
    const rgb = "/ColorSpace/DeviceRGB/BitsPerComponent 8";
    const second = (side: number) => pdf([draws([10]), draws([11])], [[`/Subtype/Image/Width 1800/Height 1800${rgb}`, noise], image(side, "", rgb, 3 * side * side)]);
    const slowly = () => new Promise<void>((resolve) => setImmediate(() => setImmediate(resolve)));
    await read(second(300), slowly);
    const fitting = opened.at(-1)!.calls;
    await read(second(LARGE), slowly);
    expect([fitting, opened.at(-1)!.calls]).toEqual([1, 0]);
  });
});
