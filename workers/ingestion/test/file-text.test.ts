import { exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { WorkersAiRunner } from "../../../src/lib/embeddings/workers-ai-embed";
import type { ChatFileType } from "../../../src/lib/contracts/chat-files";
import type { FileTextPort } from "../../../src/lib/ingest/chat-file";
import { OpenRouterError } from "../../../src/lib/models/openrouter";
import { imagePdf } from "../../../src/test/pdf-fixtures";
import { seededRandom } from "../../../src/test/seeded-random";
import { readFileText } from "../src/file-text";
import { holdForUpload } from "../src/memory";
import { buildZip, docxBytes } from "./helpers";

const SECRET = "Zanzibarquartz";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
let printed: string[];
let asked: number;
const vision: WorkersAiRunner = {
  async run() {
    asked += 1;
    return { choices: [{ finish_reason: "stop", message: { content: `Scan ${SECRET}` } }] };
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

  it.each([
    ["a page number", "Page 1"],
    ["a stamp longer than a line", "Signed electronically by both sides, reference 3F2A-88C1-90D4, Brightwell copy"],
  ])("never passes off scanned pages as read for the few words on them: %s", async (_what, caption) => {
    // Nothing but the stamps would be kept, and an answer would go by those.
    expect(await read("pdf", imagePdf(6, { caption }))).toEqual({ ok: false, code: "TOO_MANY_PAGES" });
    expect(asked).toBe(0);
    const answer = await read("pdf", imagePdf(5, { caption }));
    expect(asked).toBe(5);
    expect(answer.ok && answer.text.split(SECRET)).toHaveLength(6);
    // A page with nothing on it isn't a scan.
    expect(await read("pdf", imagePdf(9, { caption, blankPages: 5 }))).toMatchObject({ ok: true });
  });

  it("refuses a stamped page whose picture is too large to read, instead of leaving it out", async () => {
    expect(await read("pdf", imagePdf(1, { side: 3_484, caption: "Page 1" }))).toEqual({ ok: false, code: "PAGE_TOO_HEAVY" });
    expect(await read("pdf", imagePdf(1, { side: 3_600, caption: "Page 1" }))).toEqual({ ok: false, code: "IMAGE_TOO_LARGE" });
    expect(asked).toBe(0);
  });

  it("gives a page's pictures half of what an upload's may take", async () => {
    expect(await read("pdf", imagePdf(1, { side: 3_484 }))).toEqual({ ok: false, code: "PAGE_TOO_HEAVY" });
    expect(await read("pdf", imagePdf(1, { side: 2_950 }))).toMatchObject({ ok: true });
  });

  it("says a picture is too full when the model's reply was cut off", async () => {
    const cut: WorkersAiRunner = { run: async () => ({ choices: [{ finish_reason: "length", message: { content: "partial" } }] }) };
    expect(await read("png", PNG, { ai: cut })).toEqual({ ok: false, code: "PICTURE_TOO_FULL" });
    expect(await read("pdf", imagePdf(1), { ai: cut })).toEqual({ ok: false, code: "PICTURE_TOO_FULL" });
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
    const broken: WorkersAiRunner = { run: async () => Promise.reject(new Error(`3030: ${SECRET}`)) };
    expect(await read("png", PNG, { ai: broken })).toEqual({ ok: false, code: "READ_FAILED" });
    const unpaid: WorkersAiRunner = { run: async () => Promise.reject(new OpenRouterError("credits_used_up", 402)) };
    expect(await read("png", PNG, { ai: unpaid })).toEqual({ ok: false, code: "MODELS_UNAVAILABLE" });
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
    const slow = read("png", PNG, { ai: { run: () => (isAsked(), new Promise(() => {})) } });
    await waiting;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await slow).toEqual({ ok: false, code: "TIMED_OUT" });
    vi.useRealTimers();
    expect(await read("docx", await docxBytes(["Next."]))).toEqual({ ok: true, text: "Next." });
  });

  /** A model that answers when it's told to. */
  function heldVision() {
    let finish = () => {};
    let begin = () => {};
    const begun = new Promise<void>((resolve) => (begin = resolve));
    const ai: WorkersAiRunner = {
      run: () => (begin(), new Promise((resolve) => (finish = () => resolve({ choices: [{ finish_reason: "stop", message: { content: "First" } }] })))),
    };
    return { ai, begun, finish: () => finish() };
  }

  it("reads one file at a time: the next waits, and is told it's busy when that takes too long", async () => {
    const held = heldVision();
    const first = read("png", PNG, { ai: held.ai });
    await held.begun;
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    const late = read("png", PNG);
    await scheduler.wait(50);
    clock.mockReturnValue(now + 20_000);
    expect(await late).toEqual({ ok: false, code: "BUSY" });
    clock.mockRestore();
    const next = read("png", PNG);
    held.finish();
    expect(await first).toEqual({ ok: true, text: "First" });
    expect(await next).toMatchObject({ ok: true });
  });

  it("isn't held up by someone who never sends their file, and takes no more in than there's memory for", async () => {
    const controllers: ReadableStreamDefaultController<Uint8Array>[] = [];
    const stalled = Array.from({ length: 4 }, (_, index) =>
      readFileText(vision, { type: "png", size: index ? 10 * 1024 * 1024 : 9, body: new ReadableStream({ start: (controller) => void controllers.push(controller) }) }),
    );
    expect(await read("docx", await docxBytes(["Quick."]))).toEqual({ ok: true, text: "Quick." });
    // 30 MB is on its way. This one would make it more than 40, so not a byte of it is taken.
    const pull = vi.fn();
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    const late = readFileText(vision, { type: "png", size: 10 * 1024 * 1024, body: new ReadableStream({ pull }, { highWaterMark: 0 }) });
    await scheduler.wait(50);
    clock.mockReturnValue(now + 20_000);
    expect(await late).toEqual({ ok: false, code: "BUSY" });
    expect(pull).not.toHaveBeenCalled();
    clock.mockRestore();
    controllers.forEach((controller) => controller.error(new Error("gone")));
    expect(await Promise.all(stalled)).toEqual(Array(4).fill({ ok: false, code: "NOT_RECEIVED" }));
  });

  it("is never in memory beside an upload: the upload waits for it, and then goes first", async () => {
    const held = heldVision();
    const first = read("png", PNG, { ai: held.ai });
    await held.begun;
    let isUploading = false;
    const upload = holdForUpload().then((release) => ((isUploading = true), release));
    await scheduler.wait(300);
    expect(isUploading).toBe(false);
    const next = read("png", PNG);
    held.finish();
    expect(await first).toMatchObject({ ok: true });
    const release = await upload;
    asked = 0;
    await scheduler.wait(300);
    expect(asked).toBe(0);
    release();
    expect(await next).toMatchObject({ ok: true });
  });

  it("lets uploads read beside each other, at once, as before", async () => {
    const wait = vi.spyOn(scheduler, "wait");
    const releases = [await holdForUpload(), await holdForUpload()];
    expect(wait).not.toHaveBeenCalled();
    releases.forEach((release) => release());
  });
});
