import {
  CHAT_FILE_LIFETIME_MS,
  CHAT_FILES_ID,
  CHAT_FILES_PER_DAY,
  type ChatFile,
  type ChatFileRequest,
} from "../contracts/chat-files";
import { CONNECTOR_ACTIVE, connectorStatus } from "./connector-states";
import type { OperationsDatabase } from "./conversations";

/**
 * The one file a person adds to their own chat, as text (decision 0028). Every read and write names the owner, and only
 * the owner: there is no way in for an admin, for View as or for another chat.
 */

/** How long an add may take, from its first request and again from its first byte: longer than arriving and reading may. */
export const ADDING_MS = 3 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

type ChatFileRow = {
  id: string;
  conversation_id: string | null;
  file_name: string;
  byte_size: number;
  state: ChatFile["state"];
  created_at: number;
  expires_at: number;
};

/** Everything but the text, so it can't reach a response by accident. */
const COLUMNS = "id, conversation_id, file_name, byte_size, state, created_at, expires_at";

const toFile = (row: ChatFileRow): ChatFile => ({
  id: row.id,
  conversationId: row.conversation_id,
  name: row.file_name,
  size: row.byte_size,
  state: row.state,
  addedAt: row.created_at,
  expiresAt: row.state === "ready" ? row.expires_at : null,
});

const expiredStatement = (db: OperationsDatabase, now: number) =>
  db.prepare(`DELETE FROM chat_files WHERE expires_at <= ?`).bind(now);

export type StartChatFile =
  | { status: "started" | "repeated"; file: ChatFile }
  | { status: "off" | "no_chat" | "mismatch" | "chat_has_file" | "still_reading" | "daily_limit" };

/**
 * Makes room for a file and counts it against the owner's day, both or neither. D1 runs a batch as one transaction, so of
 * two at once only one gets in.
 */
export async function startChatFile(
  db: OperationsDatabase,
  { ownerId, request, now }: { ownerId: string; request: ChatFileRequest; now: number },
): Promise<StartChatFile> {
  const id = `cf-${crypto.randomUUID()}`;
  const day = Math.floor(now / DAY_MS);
  await db.batch([
    expiredStatement(db, now),
    db
      .prepare(
        `INSERT INTO chat_files (id, owner_principal_id, conversation_id, request_id, file_name, byte_size, state, created_at, expires_at)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6, 'waiting', ?7, ?8
         WHERE EXISTS (SELECT 1 FROM connector_states WHERE connector_id = ?9 AND status = 'active')
           AND (?3 IS NULL OR EXISTS (SELECT 1 FROM conversations WHERE id = ?3 AND owner_principal_id = ?2))
           AND NOT EXISTS (SELECT 1 FROM chat_files WHERE conversation_id = ?3)
           AND NOT EXISTS (SELECT 1 FROM chat_files WHERE owner_principal_id = ?2 AND (state <> 'ready' OR request_id = ?4))
           AND NOT EXISTS (SELECT 1 FROM chat_file_days WHERE principal_id = ?2 AND day = ?10 AND files >= ?11)`,
      )
      .bind(
        id, ownerId, request.conversationId, request.requestId, request.name, request.size, now, now + ADDING_MS,
        CHAT_FILES_ID, day, CHAT_FILES_PER_DAY,
      ),
    db
      .prepare(
        `INSERT INTO chat_file_days (principal_id, day, files)
         SELECT ?1, ?2, 1 WHERE EXISTS (SELECT 1 FROM chat_files WHERE id = ?3)
         ON CONFLICT (principal_id, day) DO UPDATE SET files = files + 1`,
      )
      .bind(ownerId, day, id),
  ]);
  const file = await loadChatFile(db, { id, ownerId, now });
  return file ? { status: "started", file } : whyNotStarted(db, ownerId, request);
}

async function whyNotStarted(db: OperationsDatabase, ownerId: string, request: ChatFileRequest): Promise<StartChatFile> {
  if ((await connectorStatus(db, CHAT_FILES_ID)) !== "active") return { status: "off" };
  const same = await db
    .prepare(`SELECT ${COLUMNS} FROM chat_files WHERE owner_principal_id = ? AND request_id = ?`)
    .bind(ownerId, request.requestId)
    .first<ChatFileRow>();
  if (same) {
    const isSame =
      same.file_name === request.name && same.byte_size === request.size && same.conversation_id === request.conversationId;
    return isSame ? { status: "repeated", file: toFile(same) } : { status: "mismatch" };
  }
  const found = await db
    .prepare(
      `SELECT ?1 IS NULL OR EXISTS (SELECT 1 FROM conversations WHERE id = ?1 AND owner_principal_id = ?2) AS chat,
              EXISTS (SELECT 1 FROM chat_files WHERE conversation_id = ?1) AS file,
              EXISTS (SELECT 1 FROM chat_files WHERE owner_principal_id = ?2 AND state <> 'ready') AS reading`,
    )
    .bind(request.conversationId, ownerId)
    .first<{ chat: number; file: number; reading: number }>();
  if (!found?.chat) return { status: "no_chat" };
  if (found.file) return { status: "chat_has_file" };
  return { status: found.reading ? "still_reading" : "daily_limit" };
}

/** The owner's file. Someone else's, an unknown one and an expired one are all null. */
export async function loadChatFile(
  db: OperationsDatabase,
  { id, ownerId, now }: { id: string; ownerId: string; now: number },
): Promise<ChatFile | null> {
  const row = await db
    .prepare(`SELECT ${COLUMNS} FROM chat_files WHERE id = ? AND owner_principal_id = ? AND expires_at > ?`)
    .bind(id, ownerId, now)
    .first<ChatFileRow>();
  return row && toFile(row);
}

/** Takes a waiting file for reading. True for one caller only, so a file is never read twice. */
export async function takeChatFile(
  db: OperationsDatabase,
  { id, ownerId, now }: { id: string; ownerId: string; now: number },
): Promise<boolean> {
  const row = await db
    .prepare(
      `UPDATE chat_files SET state = 'reading', expires_at = ?
       WHERE id = ? AND owner_principal_id = ? AND state = 'waiting' AND expires_at > ? AND ${CONNECTOR_ACTIVE}
       RETURNING id`,
    )
    .bind(now + ADDING_MS, id, ownerId, now, CHAT_FILES_ID)
    .first<{ id: string }>();
  return row !== null;
}

/**
 * Stores what was read. Null when there's nothing to store it on any more: the file was removed, its chat was deleted, it
 * took too long or an admin turned files off.
 */
export async function storeChatFileText(
  db: OperationsDatabase,
  { id, ownerId, text, now }: { id: string; ownerId: string; text: string; now: number },
): Promise<ChatFile | null> {
  const row = await db
    .prepare(
      `UPDATE chat_files SET state = 'ready', text = ?, expires_at = created_at + ?
       WHERE id = ? AND owner_principal_id = ? AND state = 'reading' AND expires_at > ? AND ${CONNECTOR_ACTIVE}
       RETURNING ${COLUMNS}`,
    )
    .bind(text, CHAT_FILE_LIFETIME_MS, id, ownerId, now, CHAT_FILES_ID)
    .first<ChatFileRow>();
  return row && toFile(row);
}

/** Deletes the owner's file and its text. False when they have no such file. */
export async function deleteChatFile(db: OperationsDatabase, { id, ownerId }: { id: string; ownerId: string }): Promise<boolean> {
  const row = await db
    .prepare(`DELETE FROM chat_files WHERE id = ? AND owner_principal_id = ? RETURNING id`)
    .bind(id, ownerId)
    .first<{ id: string }>();
  return row !== null;
}

/** Deletes every file whose time is up and the counts of past days, whether files are on or off. */
export async function sweepChatFiles(db: OperationsDatabase, now: number): Promise<void> {
  await db.batch([
    expiredStatement(db, now),
    db.prepare(`DELETE FROM chat_file_days WHERE day < ?`).bind(Math.floor(now / DAY_MS)),
  ]);
}
