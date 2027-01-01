import type { UploadErrorCode } from "../contracts/sources";
import { UPLOAD_ERROR_CODES } from "../contracts/sources";

/** Plain-language messages for the closed upload error codes. */
const UPLOAD_ERROR_MESSAGES: Record<UploadErrorCode, string> = {
  UNSUPPORTED_FORMAT:
    "This file type isn't supported. Use PDF, Word (DOCX), Excel (XLSX), CSV, an image (PNG, JPEG or WebP), Markdown or plain text.",
  FILE_TOO_LARGE: "This file is over the 25 MB limit.",
  EMPTY_FILE: "This file is empty.",
  NO_TEXT: "No readable text found in this file.",
  TOO_MANY_PAGES: "This PDF has more than 20 scanned pages. Split it into smaller files.",
  IMAGE_TOO_LARGE: "Images can be up to 10 MB, and a PDF page image up to 12 megapixels. Save a smaller copy and add it again.",
  PAGE_TOO_HEAVY: "A page of this PDF has more picture data than can be read at once. Save it at a lower resolution, or with fewer pictures on a page, and add it again.",
  PAGE_UNREADABLE: "A scanned page in this PDF couldn't be read, or is in too many pieces. Save it as a new PDF with one image per page and add it again.",
  TEXT_TOO_LARGE: "The text in this file is too long to index as one document.",
  ARCHIVE_TOO_LARGE: "This document expands to far more than its size on disk, so it was rejected.",
  CORRUPT_FILE: "This file is damaged or isn't what its extension says.",
  TIMED_OUT: "Reading this file took too long.",
  INDEX_UNAVAILABLE: "The search index couldn't be reached. Try again in a few minutes.",
  MODELS_UNAVAILABLE:
    "The AI service isn't available right now, so this file couldn't be finished. Nothing's wrong with the file. Look in Overview for the reason, then add the file again.",
  DRAFT_CLOSED: "The draft was discarded before this file finished.",
  NOT_RECEIVED: "This file never finished uploading. Add it again.",
  READ_FAILED: "We couldn't read this file. Use another file, or save this one as a new file and add that. If that fails too, try again later.",
  INTERNAL: "Something went wrong while processing this file. Add it again.",
};

/**
 * Thrown for a file problem that retrying cannot fix. Carries a closed code. `reason` is for the log: the error it stands
 * for, or our own words, which are then in the message. They never hold anything of the file.
 */
export class UploadFailure extends Error {
  constructor(readonly code: UploadErrorCode, reason?: unknown) {
    super(typeof reason === "string" ? `${code}: ${reason}` : code, { cause: reason });
    this.name = "UploadFailure";
  }
}

/** An error a retry may fix, with a code. Only the message is sure to outlive a workflow step, so the code and what the log may say are in there. */
class CodedError extends Error {
  constructor(code: UploadErrorCode, error: unknown) {
    super(`${code}: ${errorSummary(error)}`, { cause: error });
    this.name = nameOf(error);
  }
}

/** An error of the search index itself. */
export class IndexFailure extends CodedError {
  constructor(error: unknown) {
    super("INDEX_UNAVAILABLE", error);
  }
}

/** A failed call for the vectors of text that was already read. Whatever went wrong, it isn't the file. */
export class ModelFailure extends CodedError {
  constructor(error: unknown) {
    super("MODELS_UNAVAILABLE", error);
  }
}

/** An error nobody planned for while a file was read. */
export class ReadFailure extends CodedError {
  constructor(error: unknown) {
    super("READ_FAILED", error);
  }
}

/** What `OpenRouterError` says when the models can't be used at all, or their host answers 5xx. A reply that broke or took too long for us may be the file's own doing. */
const MODELS_DOWN = /^openrouter (?:(?:key_refused|credits_used_up|request_refused|no_provider|rate_limited)(?: \(HTTP \d{3}\))?|[a-z_]{1,40} \(HTTP 5\d\d\))$/;

/** The code at the start of an error's message, also when a failed step folded the error's name into it. */
export function codeOf(error: unknown): UploadErrorCode | null {
  const message = messageOf(error);
  if (MODELS_DOWN.test(message)) return "MODELS_UNAVAILABLE";
  const [code] = message.split(":");
  return isUploadErrorCode(code) ? code : null;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^(?:[A-Za-z]*(?:Error|Failure): )+/, "");
const nameOf = (error: unknown) => (error instanceof Error && /^\w{1,64}$/.test(error.name) ? error.name : "Error");

/** What an error may say that's worth logging, in our words. */
const KNOWN_ERRORS = ["no mutation identifier", "vision model returned no text", "memory limit", "timed out", "too many requests", "capacity"];

/**
 * An error for the log: its name, a service's error code, what's known of it and where it was thrown. Its message may hold
 * text of the file, so it's never logged, except one that starts with a code of ours: those are all written here.
 */
export function errorSummary(error: unknown): string {
  const message = messageOf(error);
  if (codeOf(error)) {
    return error instanceof UploadFailure && error.cause instanceof Error ? `${message} (${errorSummary(error.cause)})` : message;
  }
  const service = /^(?:(?:D1|SQLITE|VECTOR|VECTORIZE|AI)_[A-Z_]{1,40}(?=\W)|\d{4,5}(?=: )|openrouter [a-z_]{1,40}(?: \(HTTP \d{3}\))?$)/.exec(message)?.[0];
  const number = /\(code = (\d{4,5})\)/.exec(message)?.[1];
  const known = KNOWN_ERRORS.filter((text) => message.toLowerCase().includes(text));
  return [nameOf(error), service, number, ...known, ...framesOf(error)].filter(Boolean).join(" ");
}

/** The top of an error's stack, once the message in front of it is off. */
function framesOf(error: unknown): string[] {
  if (!(error instanceof Error) || !error.message || !error.stack) return [];
  const end = error.stack.indexOf(error.message);
  if (end < 0) return [];
  const lines = error.stack.slice(end + error.message.length).split("\n");
  return lines.flatMap((line) => /^\s+at (?:async )?([\w$.]{1,80}) \(.*?([\w.-]{1,80}:\d+:\d+)\)$/.exec(line)?.slice(1).join("@") ?? []).slice(0, 3);
}

export function isUploadErrorCode(value: unknown): value is UploadErrorCode {
  return typeof value === "string" && (UPLOAD_ERROR_CODES as readonly string[]).includes(value);
}

export function uploadErrorMessage(code: string | null): string | undefined {
  if (code === null) {
    return undefined;
  }
  return UPLOAD_ERROR_MESSAGES[isUploadErrorCode(code) ? code : "INTERNAL"];
}
