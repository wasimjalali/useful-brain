import { CHAT_FILE_MAX_CHARS, CHAT_FILE_MAX_SCANNED_PAGES } from "../../../src/lib/contracts/chat-files";
import type { WorkersAiRunner } from "../../../src/lib/embeddings/workers-ai-embed";
import type { FileTextAnswer, FileToRead } from "../../../src/lib/ingest/chat-file";
import { errorSummary, UploadFailure } from "../../../src/lib/ingest/error-codes";
import { extractUploadText, type ReadLimits } from "../../../src/lib/ingest/extract";
import { PictureCutOff } from "../../../src/lib/ingest/vision";
import { holdForArrival, holdForReading } from "./memory";

/** Its pictures get half of what an upload's page may take, so other chats' files can arrive meanwhile (memory.ts). */
const LIMITS: ReadLimits = {
  scannedPages: CHAT_FILE_MAX_SCANNED_PAGES,
  pictureBytes: 53 * 1024 * 1024,
  textChars: CHAT_FILE_MAX_CHARS,
  // A stamp or a page number on every page of a scan is less than this. A page with this much says something itself.
  sparsePageChars: 200,
  everyPicture: true,
};
/** How long a file may take to arrive, and then to be read: someone is waiting for it. */
const ARRIVE_MS = 60_000;
const READ_MS = 60_000;
/** How long a file waits for room, and then for its turn. */
const WAIT_MS = 20_000;

/**
 * The text of a file someone added to a chat (decision 0028). The file is held in memory only and nothing is stored here.
 * Every failure is a fixed code, and the log never holds a word of the file.
 */
export async function readFileText(ai: WorkersAiRunner, file: FileToRead): Promise<FileTextAnswer> {
  const leave = await holdForArrival(file.size, { waitMs: WAIT_MS, holdMs: ARRIVE_MS + WAIT_MS + READ_MS });
  if (!leave) return { ok: false, code: "BUSY" };
  let endTurn: (() => void) | null = null;
  try {
    const bytes = await within(ARRIVE_MS, "NOT_RECEIVED", wholeBody(file));
    endTurn = await holdForReading({ waitMs: WAIT_MS, holdMs: READ_MS });
    if (!endTurn) return { ok: false, code: "BUSY" };
    const { text } = await within(READ_MS, "TIMED_OUT", extractUploadText(`file.${file.type}`, bytes, ai, LIMITS));
    return { ok: true, text };
  } catch (error) {
    if (error instanceof PictureCutOff) return { ok: false, code: "PICTURE_TOO_FULL" };
    if (error instanceof UploadFailure) {
      if (error.cause) console.error("chat file refused", errorSummary(error));
      return { ok: false, code: error.code };
    }
    console.error("chat file failed", errorSummary(error));
    return { ok: false, code: "READ_FAILED" };
  } finally {
    endTurn?.();
    leave();
  }
}

/** The file's bytes: exactly as many as were declared, or it didn't arrive. */
async function wholeBody({ size, body }: FileToRead): Promise<Uint8Array> {
  const bytes = new Uint8Array(size);
  const reader = body.getReader();
  let at = 0;
  for (;;) {
    let piece: Awaited<ReturnType<typeof reader.read>>;
    try {
      piece = await reader.read();
    } catch (error) {
      throw new UploadFailure("NOT_RECEIVED", error);
    }
    if (piece.done) break;
    if (at + piece.value.byteLength > size) {
      await reader.cancel();
      throw new UploadFailure("NOT_RECEIVED");
    }
    bytes.set(piece.value, at);
    at += piece.value.byteLength;
  }
  if (at !== size) throw new UploadFailure("NOT_RECEIVED");
  return bytes;
}

async function within<T>(ms: number, code: "NOT_RECEIVED" | "TIMED_OUT", work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new UploadFailure(code)), ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}
