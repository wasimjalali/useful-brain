import type { UploadErrorCode } from "./sources";

/** The `connector_states` row that lets people add a file to a chat. Off until its own eval passes (decision 0028). */
export const CHAT_FILES_ID = "chat-files";

export const CHAT_FILE_TYPES = ["pdf", "docx", "png", "jpg", "jpeg", "webp"] as const;
export type ChatFileType = (typeof CHAT_FILE_TYPES)[number];
export const CHAT_FILE_MAX_BYTES = 10 * 1024 * 1024;
export const CHAT_FILE_MAX_CHARS = 100_000;
export const CHAT_FILE_MAX_SCANNED_PAGES = 5;
export const CHAT_FILES_PER_DAY = 20;
/** From when it was added, not when it was last used. */
export const CHAT_FILE_LIFETIME_MS = 24 * 60 * 60 * 1000;

/** The body of `POST /api/chat-files`. The same `requestId` again is the same file. */
export type ChatFileRequest = { requestId: string; name: string; size: number; conversationId: string | null };

/** A person's own file, as they see it. Never its text. */
export type ChatFile = {
  id: string;
  /** Null for a chat that has no question yet. */
  conversationId: string | null;
  name: string;
  size: number;
  /** `waiting` for its bytes, being read, or ready. */
  state: "waiting" | "reading" | "ready";
  addedAt: number;
  /** When its text is deleted. Null until it's ready. */
  expiresAt: number | null;
};

export type ChatFileReason =
  | UploadErrorCode
  | "BAD_NAME"
  | "CHAT_HAS_FILE"
  | "STILL_READING"
  | "DAILY_LIMIT"
  | "BUSY";

/** Why a file wasn't added, in words the screen shows as they are. */
export type ChatFileRefusal = { code: "FILE_REFUSED"; reason: ChatFileReason; message: string };
