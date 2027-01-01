// What a file for a chat may be, for Brain and for the page, which refuses one before it's sent. It goes to the browser:
// nothing of the server is imported here.
import {
  CHAT_FILE_MAX_BYTES,
  CHAT_FILE_MAX_CHARS,
  CHAT_FILE_MAX_SCANNED_PAGES,
  CHAT_FILE_TYPES,
  CHAT_FILES_PER_DAY,
  type ChatFileReason,
  type ChatFileType,
} from "../contracts/chat-files";
import { uploadErrorMessage } from "./error-codes";

const KINDS = "PDF, Word (DOCX) or an image (PNG, JPEG or WebP)";
const CHAT_FILE_MAX_MB = CHAT_FILE_MAX_BYTES / 1024 / 1024;
/** What may be added, before anything is. */
export const CHAT_FILE_LIMITS = `PDF, Word or a picture, up to ${CHAT_FILE_MAX_MB} MB.`;

/** Where a chat's file differs from an upload to the library: here each one also says what to do next. Every other code says what it says there. */
const MESSAGES: Partial<Record<ChatFileReason, string>> = {
  UNSUPPORTED_FORMAT: `This file type isn't supported. Use ${KINDS}.`,
  FILE_TOO_LARGE: `This file is over the ${CHAT_FILE_MAX_MB} MB limit. Add a smaller copy, or only the pages you need.`,
  EMPTY_FILE: "This file is empty. Check it, or add another one.",
  NO_TEXT: "No readable text found in this file. Add one with text in it, or a sharper picture.",
  ARCHIVE_TOO_LARGE: "This file unpacks to far more than its size, so it wasn't read. Save it as a PDF and add that one.",
  READ_FAILED: "We couldn't read this file. Add it again in a few minutes. If that doesn't work, save it as a new file and add that one.",
  MODELS_UNAVAILABLE: "The AI service isn't available right now, so this file couldn't be read. Nothing's wrong with the file. Try again later, and tell an admin if it stays this way.",
  CORRUPT_FILE: "This file is damaged or isn't what its extension says. Open it, save it as a new file and add that one.",
  TIMED_OUT: "Reading this file took too long. Try again, or add only the pages you need.",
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

/** Slashes, control characters, halves of a character, and the marks that turn the text around them ("fdp.exe"). */
const UNSAFE_IN_NAME = /[/\\\p{Cc}\p{Cs}\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]/u;
const MAX_NAME = 200;

export function chatFileType(name: string): ChatFileType | null {
  const dot = name.lastIndexOf(".");
  const type = name.slice(dot + 1).toLowerCase();
  return dot > 0 ? (CHAT_FILE_TYPES.find((known) => known === type) ?? null) : null;
}

/** Why a file can't be added, as far as its name and size say. Null when they're fine. */
export function chatFileRefusal({ name, size }: { name: string; size: number }): ChatFileReason | null {
  if (name.length === 0 || name.length > MAX_NAME || UNSAFE_IN_NAME.test(name)) return "BAD_NAME";
  if (!chatFileType(name)) return "UNSUPPORTED_FORMAT";
  if (size === 0) return "EMPTY_FILE";
  return size > CHAT_FILE_MAX_BYTES ? "FILE_TOO_LARGE" : null;
}
