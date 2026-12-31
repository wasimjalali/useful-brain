import { parseBoundedId } from "../cf/bounded-id";
import { WorkerValidationError } from "../cf/worker-errors";
import type { ChatFileReason, ChatFileRequest, ChatFileType } from "../contracts/chat-files";
import type { UploadErrorCode } from "../contracts/sources";
import { chatFileRefusal } from "./chat-file-rules";

export { chatFileMessage, chatFileType } from "./chat-file-rules";

/** What Brain hands to Ingestion: no name, no person and no chat. `body` must hold exactly `size` bytes. */
export type FileToRead = { type: ChatFileType; size: number; body: ReadableStream<Uint8Array> };
export type FileTextAnswer = { ok: true; text: string } | { ok: false; code: UploadErrorCode | "PICTURE_TOO_FULL" | "BUSY" };

/** Reading a chat's file, over Brain's private binding to Ingestion (workers/ingestion/src/file-text.ts). */
export type FileTextPort = { readFile(file: FileToRead): Promise<FileTextAnswer> };

/** Why a file isn't added. The person can act on it, so the route shows it. */
export class ChatFileRefused extends Error {
  constructor(readonly reason: ChatFileReason) {
    super(reason);
    this.name = "ChatFileRefused";
  }
}

const FIELDS = new Set(["requestId", "name", "size", "conversationId"]);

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
  const refusal = chatFileRefusal(request);
  if (refusal) throw new ChatFileRefused(refusal);
  return request;
}
