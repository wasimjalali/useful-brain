import { CHAT_FILE_MAX_CHARS, CHAT_FILE_MAX_SCANNED_PAGES } from "../../../src/lib/contracts/chat-files";
import type { WorkersAiRunner } from "../../../src/lib/embeddings/workers-ai-embed";
import type { FileTextAnswer, FileToRead } from "../../../src/lib/ingest/chat-file";
import { errorSummary, UploadFailure } from "../../../src/lib/ingest/error-codes";
import { extractUploadText, type ReadLimits } from "../../../src/lib/ingest/extract";

/** Half of what an upload's page may take: this Worker may be reading an upload at the same time. */
const LIMITS: ReadLimits = {
  scannedPages: CHAT_FILE_MAX_SCANNED_PAGES,
  pictureBytes: 53 * 1024 * 1024,
  textChars: CHAT_FILE_MAX_CHARS,
};
/** How long a file may take to arrive, and then to be read: someone is waiting for it. */
const ARRIVE_MS = 60_000;
const READ_MS = 60_000;
/** How long a file waits for the one before it. */
const TURN_MS = 20_000;

/**
 * Until when this Worker is taken by a chat's file. One at a time, or a few people's files together would run it out of
 * memory, with the uploads it's reading. A time, not a flag: a reader that's cut off never says it's done.
 */
let takenUntil = 0;

/**
 * The text of a file someone added to a chat (decision 0028). The file is held in memory only and nothing is stored here.
 * Every failure is a fixed code, and the log never holds a word of the file.
 */
export async function readFileText(ai: WorkersAiRunner, file: FileToRead): Promise<FileTextAnswer> {
  const giveUpAt = Date.now() + TURN_MS;
  while (Date.now() < takenUntil) {
    if (Date.now() >= giveUpAt) return { ok: false, code: "BUSY" };
    await scheduler.wait(250);
  }
  const until = Date.now() + ARRIVE_MS + READ_MS;
  takenUntil = until;
  try {
    const bytes = await within(ARRIVE_MS, "NOT_RECEIVED", wholeBody(file));
    const { text } = await within(READ_MS, "TIMED_OUT", extractUploadText(`file.${file.type}`, bytes, ai, LIMITS));
    return { ok: true, text };
  } catch (error) {
    if (error instanceof UploadFailure) {
      if (error.cause) console.error("chat file refused", errorSummary(error));
      return { ok: false, code: error.code };
    }
    console.error("chat file failed", errorSummary(error));
    return { ok: false, code: "READ_FAILED" };
  } finally {
    if (takenUntil === until) takenUntil = 0;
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
