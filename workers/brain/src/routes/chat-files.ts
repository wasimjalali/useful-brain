import type { DirectoryRecord } from "../../../../src/lib/auth/principal";
import { boundedBody } from "../../../../src/lib/cf/bounded-body";
import { parseBoundedId } from "../../../../src/lib/cf/bounded-id";
import { errorCause, writeOperationalLog } from "../../../../src/lib/cf/operational-log";
import { withRequestId } from "../../../../src/lib/cf/request-id";
import { WorkerNotFoundError, WorkerValidationError } from "../../../../src/lib/cf/worker-errors";
import { isDemoMode } from "../../../../src/lib/demo/demo-mode";
import { CHAT_FILES_ID, type ChatFile, type ChatFileOfChat, type ChatFileReason, type ChatFileRefusal } from "../../../../src/lib/contracts/chat-files";
import {
  chatFileMessage,
  ChatFileRefused,
  chatFileType,
  parseChatFileRequest,
  type FileTextAnswer,
  type FileTextPort,
} from "../../../../src/lib/ingest/chat-file";
import {
  deleteChatFile,
  endChatFileRead,
  failChatFile,
  loadChatFile,
  loadFileOfChat,
  startChatFile,
  storeChatFileText,
  takeChatFile,
  turnChatFileAway,
} from "../../../../src/lib/store/chat-files";
import { connectorStatus } from "../../../../src/lib/store/connector-states";
import type { OperationsDatabase } from "../../../../src/lib/store/conversations";

const MAX_REQUEST_BYTES = 4096;

const STATUS: Partial<Record<ChatFileReason, number>> = { CHAT_HAS_FILE: 409, STILL_READING: 409, DAILY_LIMIT: 429, BUSY: 503 };

type Env = { OPERATIONS_DB: unknown; DRIVE_ACCESS?: unknown; DEMO_MODE?: string };

/** Whether files can be read here at all: never on the public demo, which has no model and no reader. */
export const chatFilesCanRun = (env: Omit<Env, "OPERATIONS_DB">): boolean => Boolean(env.DRIVE_ACCESS) && !isDemoMode(env);

/** Whether this person can add a file to a chat. */
export async function chatFilesOn(env: Env, principal: DirectoryRecord): Promise<boolean> {
  if (principal.kind !== "user" || !chatFilesCanRun(env)) return false;
  return (await connectorStatus(env.OPERATIONS_DB as OperationsDatabase, CHAT_FILES_ID)) === "active";
}

/**
 * A person's own file in one of their chats (decision 0028). `POST /chat-files` makes room for it, `PUT
 * /chat-files/:id/content` takes its bytes and answers once it's read, `GET` and `DELETE /chat-files/:id` show and remove
 * it, and `GET /chat-files?conversationId=` finds a chat's. The name travels in a body only: addresses and headers end up in request logs.
 *
 * Off, on the demo and for a service, every one of these is an unknown address. Whose file it is comes from the session
 * alone, and someone else's id answers like one that doesn't exist, also to an admin.
 */
export async function handleChatFilesRoute(input: {
  request: Request;
  path: string;
  env: Env;
  principal: DirectoryRecord;
  requestId: string;
  started: number;
}): Promise<Response | null> {
  const { request, path, env, principal, requestId, started } = input;
  const match = /^\/chat-files(?:\/([^/]+?)(\/content)?)?$/.exec(path);
  const [, rawId, content] = match ?? [];
  const route = `${request.method} ${rawId === undefined ? "all" : content ? "content" : "one"}`;
  if (!match || !["POST all", "GET all", "PUT content", "GET one", "DELETE one"].includes(route)) {
    return null;
  }
  const db = env.OPERATIONS_DB as OperationsDatabase;
  const reader = env.DRIVE_ACCESS as FileTextPort | undefined;
  if (!reader || !(await chatFilesOn(env, principal))) {
    return null;
  }
  const reply = (operation: string, body: ChatFile | ChatFileOfChat | ChatFileRefusal | { ok: true }, status = 200) => {
    writeOperationalLog({
      requestId,
      principalKind: principal.kind,
      operation,
      status: "code" in body ? "error" : "ok",
      durationMs: Date.now() - started,
      ...("code" in body ? { errorCode: body.reason } : {}),
    });
    const response = Response.json(body, { status, headers: withRequestId(new Headers(), requestId) });
    response.headers.set("cache-control", "no-store");
    return response;
  };
  const refuse = (operation: string, reason: ChatFileReason) =>
    reply(operation, { code: "FILE_REFUSED", reason, message: chatFileMessage(reason) }, STATUS[reason] ?? 422);

  if (route === "POST all") {
    try {
      return reply("chat-file-add", await addFile(db, principal.id, await readJson(request)));
    } catch (error) {
      if (error instanceof ChatFileRefused) return refuse("chat-file-add", error.reason);
      throw error;
    }
  }

  if (route === "GET all") {
    const conversationId = parseBoundedId(new URL(request.url).searchParams.get("conversationId"), "conversation id");
    const file = await loadFileOfChat(db, { conversationId, ownerId: principal.id, now: Date.now() });
    if (file === undefined) throw new WorkerNotFoundError();
    return reply("chat-file-of-chat", { file });
  }

  const own = { id: parseBoundedId(rawId, "file id"), ownerId: principal.id };
  if (route === "DELETE one") {
    if (!(await deleteChatFile(db, own))) throw new WorkerNotFoundError();
    return reply("chat-file-delete", { ok: true });
  }
  const file = await loadChatFile(db, { ...own, now: Date.now() });
  if (!file) throw new WorkerNotFoundError();
  if (route === "GET one") return reply("chat-file-get", file);

  // The answer to an earlier try was lost: it's read already, or it couldn't be.
  if (file.state === "ready") return reply("chat-file-read", file);
  if (file.failure) return refuse("chat-file-read", file.failure.reason);
  if (!request.body || Number(request.headers.get("content-length") ?? "") !== file.size) {
    throw new WorkerValidationError();
  }
  const taken = await takeChatFile(db, { ...own, now: Date.now() });
  if (taken === "daily_limit") return refuse("chat-file-read", "DAILY_LIMIT");
  if (taken === "still_reading") return refuse("chat-file-read", "STILL_READING");
  // From here on the row gets its text or why there's none. One that's cut off in between expires within minutes.
  try {
    const answer = await readBytes(reader, file, request.body, requestId);
    if (answer.ok) {
      const ready = await storeText(db, { ...own, text: answer.text });
      if (ready) return reply("chat-file-read", ready);
    } else if (answer.code === "BUSY") {
      await turnChatFileAway(db, { ...own, ...taken, now: Date.now() });
      return refuse("chat-file-read", "BUSY");
    } else if (await failChatFile(db, { ...own, reason: answer.code })) {
      return refuse("chat-file-read", answer.code);
    }
  } finally {
    await endChatFileRead(db, { ownerId: principal.id, ...taken });
  }
  // Removed, or its chat deleted, or files turned off, while it was being read.
  await deleteChatFile(db, own);
  throw new WorkerNotFoundError();
}

/** The file with its text, or null when it's gone. One that can't be stored has failed, and the error goes on. */
async function storeText(db: OperationsDatabase, input: { id: string; ownerId: string; text: string }): Promise<ChatFile | null> {
  try {
    return await storeChatFileText(db, { ...input, now: Date.now() });
  } catch (error) {
    await failChatFile(db, { id: input.id, ownerId: input.ownerId, reason: "INTERNAL" });
    throw error;
  }
}

async function readJson(request: Request): Promise<unknown> {
  const bytes = await boundedBody(request, MAX_REQUEST_BYTES);
  try {
    return bytes && JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new WorkerValidationError();
  }
}

async function addFile(db: OperationsDatabase, ownerId: string, body: unknown): Promise<ChatFile> {
  const started = await startChatFile(db, { ownerId, request: parseChatFileRequest(body), now: Date.now() });
  switch (started.status) {
    case "started":
    case "repeated":
      return started.file;
    case "off":
    case "no_chat":
      throw new WorkerNotFoundError();
    case "mismatch":
      throw new WorkerValidationError();
    case "chat_has_file":
      throw new ChatFileRefused("CHAT_HAS_FILE");
    case "still_reading":
      throw new ChatFileRefused("STILL_READING");
    case "daily_limit":
      throw new ChatFileRefused("DAILY_LIMIT");
  }
}

/** Ingestion's answer. It fails with a code of its own, so what's thrown here is a Worker that was cut off. */
async function readBytes(
  reader: FileTextPort,
  file: ChatFile,
  body: ReadableStream<Uint8Array>,
  requestId: string,
): Promise<FileTextAnswer> {
  try {
    return await reader.readFile({ type: chatFileType(file.name)!, size: file.size, body });
  } catch (error) {
    console.error(JSON.stringify({ event: "chat_file_reader_failed", requestId, cause: errorCause(error) }));
    return { ok: false, code: "READ_FAILED" };
  }
}
