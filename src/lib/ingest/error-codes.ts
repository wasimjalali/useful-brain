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
  DRAFT_CLOSED: "The draft was discarded before this file finished.",
  NOT_RECEIVED: "This file never finished uploading. Add it again.",
  INTERNAL: "Something went wrong while processing this file.",
};

/** Thrown for a file problem that retrying cannot fix. Carries a closed code. */
export class UploadFailure extends Error {
  constructor(readonly code: UploadErrorCode) {
    super(code);
    this.name = "UploadFailure";
  }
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
