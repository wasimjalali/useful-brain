import { exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { WorkersAiRunner } from "../../../src/lib/embeddings/workers-ai-embed";
import type { ChatFileType } from "../../../src/lib/contracts/chat-files";
import type { FileTextPort } from "../../../src/lib/ingest/chat-file";
import { imagePdf } from "../../../src/test/pdf-fixtures";
import { seededRandom } from "../../../src/test/seeded-random";
import { readFileText } from "../src/file-text";
import { buildZip, docxBytes } from "./helpers";

const SECRET = "Zanzibarquartz";
let printed: string[];
let asked: number;
const vision: WorkersAiRunner = {
  async run() {
    asked += 1;
    return { response: `Scan ${SECRET}`, usage: { completion_tokens: 3 } };
  },
};

const streamOf = (...pieces: Uint8Array[]) =>
  new ReadableStream<Uint8Array>({
    type: "bytes",
    start(controller) {
      // A copy: a byte stream takes the buffer it is given.
      for (const piece of pieces) controller.enqueue(piece.slice());
      controller.close();
    },
  } as UnderlyingByteSource);
const read = (type: ChatFileType, bytes: Uint8Array, { ai = vision, size = bytes.byteLength } = {}) =>
  readFileText(ai, { type, size, body: streamOf(bytes) });

beforeEach(() => {
  asked = 0;
  printed = [];
  for (const method of ["log", "error"] as const) {
    vi.spyOn(console, method).mockImplementation((...line) => void printed.push(line.map(String).join(" ")));
  }
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("reading a chat's file", () => {
  it("answers Brain's call over the binding with the text of a streamed file", async () => {
    const bytes = await docxBytes(["Payment is due in 30 days.", "Either side may end this with 60 days' notice."]);
    const access = (exports as unknown as { DriveAccess: FileTextPort }).DriveAccess;
    const half = bytes.byteLength >> 1;
    expect(await access.readFile({ type: "docx", size: bytes.byteLength, body: streamOf(bytes.slice(0, half), bytes.slice(half)) })).toEqual({
      ok: true,
      text: "Payment is due in 30 days.\n\nEither side may end this with 60 days' notice.",
    });
  });

  it("reads 5 scanned pages and refuses a sixth before any model call", async () => {
    expect(await read("pdf", imagePdf(5))).toMatchObject({ ok: true });
    expect(asked).toBe(5);
    expect(await read("pdf", imagePdf(6))).toEqual({ ok: false, code: "TOO_MANY_PAGES" });
    expect(asked).toBe(5);
  });

  it("takes 100,000 characters and not one more", async () => {
    // Different letters, or it packs so small that it's refused as a zip bomb.
    const random = seededRandom(29);
    const text = Array.from({ length: 100_000 }, () => String.fromCharCode(random.int(0xe0, 0xf6))).join("");
    expect(await read("docx", await docxBytes([text]))).toEqual({ ok: true, text });
    expect(await read("docx", await docxBytes([`${text}é`]))).toEqual({ ok: false, code: "TEXT_TOO_LARGE" });
  });

  it("says what's wrong with a hostile or broken file, and never logs a word of it", async () => {
    const bomb = await buildZip([{ name: "word/document.xml", data: new Uint8Array(30 * 1024 * 1024) }]);
    const junk = new TextEncoder().encode(`${SECRET} is not a real file`);
    expect(await read("docx", bomb)).toEqual({ ok: false, code: "ARCHIVE_TOO_LARGE" });
    for (const type of ["docx", "pdf", "png", "jpg", "webp"] as const) {
      expect([type, await read(type, junk)]).toEqual([type, { ok: false, code: "CORRUPT_FILE" }]);
    }
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const broken: WorkersAiRunner = { run: async () => Promise.reject(new Error(`3030: ${SECRET}`)) };
    expect(await read("png", png, { ai: broken })).toEqual({ ok: false, code: "READ_FAILED" });
    expect(printed.join("\n")).toContain("chat file failed");
    expect(printed.join("\n")).not.toContain(SECRET);
  });

  it("refuses a body that's shorter or longer than it was declared, or that breaks off", async () => {
    const bytes = await docxBytes(["Short."]);
    for (const size of [bytes.byteLength - 1, bytes.byteLength + 1]) {
      expect(await read("docx", bytes, { size })).toEqual({ ok: false, code: "NOT_RECEIVED" });
    }
    const body = new ReadableStream<Uint8Array>({ pull: (controller) => controller.error(new Error("gone")) });
    expect(await readFileText(vision, { type: "docx", size: 9, body })).toEqual({ ok: false, code: "NOT_RECEIVED" });
  });

  it("gives up on a file that never arrives or takes too long, and then reads the next one", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const stalled = readFileText(vision, { type: "pdf", size: 9, body: new ReadableStream() });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await stalled).toEqual({ ok: false, code: "NOT_RECEIVED" });

    let isAsked = () => {};
    const waiting = new Promise<void>((resolve) => (isAsked = resolve));
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const slow = read("png", png, { ai: { run: () => (isAsked(), new Promise(() => {})) } });
    await waiting;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await slow).toEqual({ ok: false, code: "TIMED_OUT" });
    vi.useRealTimers();
    expect(await read("docx", await docxBytes(["Next."]))).toEqual({ ok: true, text: "Next." });
  });

  it("holds one file at a time: the next waits, and is told it's busy when that takes too long", async () => {
    let finish = () => {};
    let isAsked = () => {};
    const started = new Promise<void>((resolve) => (isAsked = resolve));
    const held: WorkersAiRunner = {
      run: () => (isAsked(), new Promise((resolve) => (finish = () => resolve({ response: "First", usage: { completion_tokens: 1 } })))),
    };
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const first = read("png", png, { ai: held });
    await started;
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    // Its body isn't touched while it waits.
    const pull = vi.fn();
    const late = readFileText(vision, { type: "png", size: 8, body: new ReadableStream({ pull }, { highWaterMark: 0 }) });
    clock.mockReturnValue(now + 20_000);
    expect(await late).toEqual({ ok: false, code: "BUSY" });
    expect(pull).not.toHaveBeenCalled();
    clock.mockRestore();
    const next = read("png", png);
    finish();
    expect(await first).toEqual({ ok: true, text: "First" });
    expect(await next).toMatchObject({ ok: true });
  });
});
