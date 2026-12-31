import type { UploadErrorCode } from "./sources";

/** The `connector_states` row that lets people add a file to a chat. Off until its own eval passes (decision 0028). */
export const CHAT_FILES_ID = "chat-files";
/** Its name in Settings and Activity. */
export const CHAT_FILES_NAME = "Files in chats";

export const CHAT_FILE_TYPES = ["pdf", "docx", "png", "jpg", "jpeg", "webp"] as const;
export type ChatFileType = (typeof CHAT_FILE_TYPES)[number];
export const CHAT_FILE_MAX_BYTES = 10 * 1024 * 1024;
export const CHAT_FILE_MAX_CHARS = 100_000;
export const CHAT_FILE_MAX_SCANNED_PAGES = 5;
export const CHAT_FILES_PER_DAY = 20;
/** From when it was added, not when it was last used. */
export const CHAT_FILE_LIFETIME_MS = 24 * 60 * 60 * 1000;

/** The body of `POST /api/chat-files`. The same `requestId` again is the same file, also one that failed. */
export type ChatFileRequest = { requestId: string; name: string; size: number; conversationId: string | null };

/** A person's own file, as they see it. Never its text. */
export type ChatFile = {
  id: string;
  /** Null for a chat that has no question yet. */
  conversationId: string | null;
  name: string;
  size: number;
  /** `waiting` for its bytes, being read, ready, or failed: then `failure` says why, and another file can take its place. */
  state: "waiting" | "reading" | "ready" | "failed";
  failure: { reason: ChatFileReason; message: string } | null;
  addedAt: number;
  /** When it's deleted. Null until it's read, or couldn't be. */
  expiresAt: number | null;
};

/** `GET /api/chat-files?conversationId=<id>`: the file of one of the person's own chats, null when it has none. */
export type ChatFileOfChat = { file: ChatFile | null };

export type ChatFileReason =
  | UploadErrorCode
  | "BAD_NAME"
  | "PICTURE_TOO_FULL"
  | "CHAT_HAS_FILE"
  | "STILL_READING"
  | "DAILY_LIMIT"
  | "BUSY";

/** Why a file wasn't added, in words the screen shows as they are. */
export type ChatFileRefusal = { code: "FILE_REFUSED"; reason: ChatFileReason; message: string };

/**
 * What a person's own file said about one of their questions. Shown to them alone, beside the company's answer and marked
 * as their file's words. It's plain text, never Markdown. `quoted`: the file's exact words, in its order. `nothing`: no
 * words in it could be quoted for this. `deleted`: the file was removed or its 24 hours are over, and its words with it.
 */
export type ChatFileAnswer =
  | { state: "quoted"; name: string; quotes: string[] }
  | { state: "nothing"; name: string }
  | { state: "deleted" };

/** Why a question with a file isn't asked: the same words whether it was removed, ran out, isn't read yet or was never theirs. */
export const CHAT_FILE_GONE_MESSAGE =
  "The file for this question can't be used any more. Files are deleted after 24 hours. Add it again, or ask without it.";
