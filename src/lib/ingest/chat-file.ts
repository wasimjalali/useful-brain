import { parseBoundedId } from "../cf/bounded-id";
import { WorkerValidationError } from "../cf/worker-errors";
import {
  CHAT_FILE_MAX_BYTES,
  CHAT_FILE_MAX_CHARS,
  CHAT_FILE_MAX_SCANNED_PAGES,
  CHAT_FILE_TYPES,
  CHAT_FILES_PER_DAY,
  type ChatFileReason,
  type ChatFileRequest,
  type ChatFileType,
} from "../contracts/chat-files";
import type { UploadErrorCode } from "../contracts/sources";
import { uploadErrorMessage } from "./error-codes";

/** What Brain hands to Ingestion: no name, no person and no chat. `body` must hold exactly `size` bytes. */
export type FileToRead = { type: ChatFileType; size: number; body: ReadableStream<Uint8Array> };
export type FileTextAnswer = { ok: true; text: string } | { ok: false; code: UploadErrorCode | "PICTURE_TOO_FULL" | "BUSY" };

/** Reading a chat's file, over Brain's private binding to Ingestion (workers/ingestion/src/file-text.ts). */
export type FileTextPort = { readFile(file: FileToRead): Promise<FileTextAnswer> };

/** Where a chat's file differs from an upload to the library. Every other code says what it says there. */
const MESSAGES: Partial<Record<ChatFileReason, string>> = {
  UNSUPPORTED_FORMAT: "This file type isn't supported. Use PDF, Word (DOCX) or an image (PNG, JPEG or WebP).",
  FILE_TOO_LARGE: `This file is over the ${CHAT_FILE_MAX_BYTES / 1024 / 1024} MB limit.`,
  TOO_MANY_PAGES: `This PDF has more than ${CHAT_FILE_MAX_SCANNED_PAGES} scanned pages. Add only the pages you need.`,
  TEXT_TOO_LARGE: `This file has more text than can be read here (${CHAT_FILE_MAX_CHARS.toLocaleString("en-US")} characters). Add only the pages you need.`,
  PICTURE_TOO_FULL: "A picture or scanned page in this file holds more text than can be read at once. Cut it into smaller pictures, or add only the part you need.",
  BAD_NAME: "This file's name is too long or has characters that can't be used. Rename it and add it again.",
  CHAT_HAS_FILE: "This chat already has a file. Remove it first, or start a new chat.",
  STILL_READING: "A file of yours is still being added. Try again when it's done.",
  DAILY_LIMIT: `You can add ${CHAT_FILES_PER_DAY} files a day. Try again tomorrow.`,
  BUSY: "Too many files are being read right now. Try again in a minute.",
};

export function chatFileMessage(reason: ChatFileReason): string {
  return MESSAGES[reason] ?? uploadErrorMessage(reason)!;
}

/** Why a file isn't added. The person can act on it, so the route shows it. */
export class ChatFileRefused extends Error {
  constructor(readonly reason: ChatFileReason) {
    super(reason);
    this.name = "ChatFileRefused";
  }
}

/** Slashes, control characters, halves of a character, and the marks that turn the text around them ("fdp.exe"). */
const UNSAFE_IN_NAME = /[/\\\p{Cc}\p{Cs}\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]/u;
const MAX_NAME = 200;
const FIELDS = new Set(["requestId", "name", "size", "conversationId"]);

export function chatFileType(name: string): ChatFileType | null {
  const dot = name.lastIndexOf(".");
  const type = name.slice(dot + 1).toLowerCase();
  return dot > 0 ? (CHAT_FILE_TYPES.find((known) => known === type) ?? null) : null;
}

/**
 * The file someone wants to add. A field that isn't ours is refused, not ignored: whose file it is comes from the
 * session alone, so a request that names someone else must fail.
 */
export function parseChatFileRequest(body: unknown): ChatFileRequest {
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some((key) => !FIELDS.has(key))) {
    throw new WorkerValidationError();
  }
  const { requestId, name, size, conversationId } = body as Record<string, unknown>;
  if (typeof name !== "string" || typeof size !== "number" || !Number.isInteger(size) || size < 0) {
    throw new WorkerValidationError();
  }
  const request = {
    requestId: parseBoundedId(requestId, "request id"),
    name: name.trim(),
    size,
    conversationId: conversationId === undefined || conversationId === null ? null : parseBoundedId(conversationId, "conversation id"),
  };
  if (request.name.length === 0 || request.name.length > MAX_NAME || UNSAFE_IN_NAME.test(request.name)) {
    throw new ChatFileRefused("BAD_NAME");
  }
  if (!chatFileType(request.name)) throw new ChatFileRefused("UNSUPPORTED_FORMAT");
  if (size === 0) throw new ChatFileRefused("EMPTY_FILE");
  if (size > CHAT_FILE_MAX_BYTES) throw new ChatFileRefused("FILE_TOO_LARGE");
  return request;
}
