import {
  CHAT_FILE_LIFETIME_MS,
  CHAT_FILES_ID,
  CHAT_FILES_PER_DAY,
  type ChatFile,
  type ChatFileAnswer,
  type ChatFileReason,
  type ChatFileRequest,
} from "../contracts/chat-files";
import { chatFileMessage } from "../ingest/chat-file";
import { CONNECTOR_ACTIVE, connectorStatus } from "./connector-states";
import type { OperationsDatabase } from "./conversations";

/**
 * The one file a person adds to their own chat, as text (decision 0028). Every read and write names the owner, and only
 * the owner: there is no way in for an admin, for View as or for another chat.
 */

/** How long an add may take, from its first request and again from its first byte: longer than Ingestion may take in all. */
export const ADDING_MS = 4 * 60 * 1000;
/** How often a day a file that others were read before costs nothing. Without an end, sending it over and over would be a free way to keep the reader busy. */
const FREE_TURNS_AWAY = CHAT_FILES_PER_DAY;
const DAY_MS = 24 * 60 * 60 * 1000;

type ChatFileRow = {
  id: string;
  conversation_id: string | null;
  file_name: string;
  byte_size: number;
  state: ChatFile["state"];
  reason: ChatFileReason | null;
  created_at: number;
  expires_at: number;
};

/** Everything but the text, so it can't reach a response by accident. */
const COLUMNS = "id, conversation_id, file_name, byte_size, state, reason, created_at, expires_at";

const toFile = (row: ChatFileRow): ChatFile => ({
  id: row.id,
  conversationId: row.conversation_id,
  name: row.file_name,
  size: row.byte_size,
  state: row.state,
  failure: row.reason === null ? null : { reason: row.reason, message: chatFileMessage(row.reason) },
  addedAt: row.created_at,
  expiresAt: row.state === "ready" || row.state === "failed" ? row.expires_at : null,
});

const dayOf = (now: number) => Math.floor(now / DAY_MS);

const expiredStatement = (db: OperationsDatabase, now: number) =>
  db.prepare(`DELETE FROM chat_files WHERE expires_at <= ?`).bind(now);

export type StartChatFile =
  | { status: "started" | "repeated"; file: ChatFile }
  | { status: "off" | "no_chat" | "mismatch" | "chat_has_file" | "still_reading" | "daily_limit" };

/**
 * Makes room for a file. D1 runs a batch as one transaction, so of two at once only one gets in. It isn't counted yet:
 * that's done when it's taken for reading.
 */
export async function startChatFile(
  db: OperationsDatabase,
  { ownerId, request, now }: { ownerId: string; request: ChatFileRequest; now: number },
): Promise<StartChatFile> {
  const id = `cf-${crypto.randomUUID()}`;
  await db.batch([
    expiredStatement(db, now),
    db
      .prepare(
        `INSERT INTO chat_files (id, owner_principal_id, conversation_id, request_id, file_name, byte_size, state, created_at, expires_at)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6, 'waiting', ?7, ?8
         WHERE EXISTS (SELECT 1 FROM connector_states WHERE connector_id = ?9 AND status = 'active')
           AND (?3 IS NULL OR EXISTS (SELECT 1 FROM conversations WHERE id = ?3 AND owner_principal_id = ?2))
           AND NOT EXISTS (SELECT 1 FROM chat_files WHERE conversation_id = ?3 AND state <> 'failed')
           AND NOT EXISTS (SELECT 1 FROM chat_files WHERE owner_principal_id = ?2 AND (state IN ('waiting', 'reading') OR request_id = ?4))
           AND NOT EXISTS (SELECT 1 FROM chat_file_people WHERE principal_id = ?2 AND (read_until > ?7 OR (day = ?10 AND files >= ?11)))`,
      )
      .bind(
        id, ownerId, request.conversationId, request.requestId, request.name, request.size, now, now + ADDING_MS,
        CHAT_FILES_ID, dayOf(now), CHAT_FILES_PER_DAY,
      ),
    // The one that failed in this chat has made way.
    db
      .prepare(
        `DELETE FROM chat_files WHERE conversation_id = ?1 AND state = 'failed' AND EXISTS (SELECT 1 FROM chat_files WHERE id = ?2)`,
      )
      .bind(request.conversationId, id),
  ]);
  const file = await loadChatFile(db, { id, ownerId, now });
  return file ? { status: "started", file } : whyNotStarted(db, ownerId, request, now);
}

async function whyNotStarted(
  db: OperationsDatabase,
  ownerId: string,
  request: ChatFileRequest,
  now: number,
): Promise<StartChatFile> {
  if ((await connectorStatus(db, CHAT_FILES_ID)) !== "active") return { status: "off" };
  const same = await db
    .prepare(`SELECT ${COLUMNS} FROM chat_files WHERE owner_principal_id = ? AND request_id = ?`)
    .bind(ownerId, request.requestId)
    .first<ChatFileRow>();
  if (same) {
    // A file added before its chat's first question is tied to the chat since.
    const isSameChat = request.conversationId === null || same.conversation_id === request.conversationId;
    const isSame = isSameChat && same.file_name === request.name && same.byte_size === request.size;
    return isSame ? { status: "repeated", file: toFile(same) } : { status: "mismatch" };
  }
  const found = await db
    .prepare(
      `SELECT ?1 IS NULL OR EXISTS (SELECT 1 FROM conversations WHERE id = ?1 AND owner_principal_id = ?2) AS chat,
              EXISTS (SELECT 1 FROM chat_files WHERE conversation_id = ?1 AND state <> 'failed') AS file`,
    )
    .bind(request.conversationId, ownerId)
    .first<{ chat: number; file: number }>();
  if (!found?.chat) return { status: "no_chat" };
  if (found.file) return { status: "chat_has_file" };
  // Another of theirs was in the way, even if it has just ended: only a full day is over until tomorrow.
  return { status: (await isDayFull(db, ownerId, now)) ? "daily_limit" : "still_reading" };
}

async function isDayFull(db: OperationsDatabase, ownerId: string, now: number): Promise<boolean> {
  const row = await db
    .prepare(`SELECT 1 AS full FROM chat_file_people WHERE principal_id = ? AND day = ? AND files >= ?`)
    .bind(ownerId, dayOf(now), CHAT_FILES_PER_DAY)
    .first<{ full: number }>();
  return row !== null;
}

/** The file of the owner's own chat, or null when it has none. Undefined for a chat that isn't theirs or doesn't exist. */
export async function loadFileOfChat(
  db: OperationsDatabase,
  { conversationId, ownerId, now }: { conversationId: string; ownerId: string; now: number },
): Promise<ChatFile | null | undefined> {
  const chat = await db
    .prepare(`SELECT id FROM conversations WHERE id = ? AND owner_principal_id = ?`)
    .bind(conversationId, ownerId)
    .first<{ id: string }>();
  if (!chat) return undefined;
  const row = await db
    .prepare(
      `SELECT ${COLUMNS} FROM chat_files WHERE conversation_id = ? AND owner_principal_id = ? AND expires_at > ?
       ORDER BY created_at DESC LIMIT 1`,
    )
    .bind(conversationId, ownerId, now)
    .first<ChatFileRow>();
  return row && toFile(row);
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

/**
 * Takes a waiting file for reading and counts it against the owner's day, both or neither. Only one caller gets it, and
 * only while no other read of theirs is under way, also of a file they removed since.
 */
export async function takeChatFile(
  db: OperationsDatabase,
  { id, ownerId, now }: { id: string; ownerId: string; now: number },
): Promise<{ readId: string } | "daily_limit" | "still_reading"> {
  const readId = crypto.randomUUID();
  await db.batch([
    db
      .prepare(
        `INSERT INTO chat_file_people (principal_id, day, files, turned_away, read_id, read_until)
         SELECT ?1, ?2, 1, 0, ?3, ?4
         WHERE EXISTS (SELECT 1 FROM connector_states WHERE connector_id = ?5 AND status = 'active')
           AND EXISTS (SELECT 1 FROM chat_files WHERE id = ?6 AND owner_principal_id = ?1 AND state = 'waiting' AND expires_at > ?7)
         ON CONFLICT (principal_id) DO UPDATE SET
           files = CASE WHEN day = excluded.day THEN files + 1 ELSE 1 END,
           turned_away = CASE WHEN day = excluded.day THEN turned_away ELSE 0 END,
           day = excluded.day, read_id = excluded.read_id, read_until = excluded.read_until
         WHERE COALESCE(read_until, 0) <= ?7 AND NOT (day = excluded.day AND files >= ?8)`,
      )
      .bind(ownerId, dayOf(now), readId, now + ADDING_MS, CHAT_FILES_ID, id, now, CHAT_FILES_PER_DAY),
    db
      .prepare(
        `UPDATE chat_files SET state = 'reading', expires_at = ?1
         WHERE id = ?2 AND EXISTS (SELECT 1 FROM chat_file_people WHERE principal_id = ?3 AND read_id = ?4)`,
      )
      .bind(now + ADDING_MS, id, ownerId, readId),
  ]);
  const taken = await db
    .prepare(`SELECT 1 AS mine FROM chat_file_people WHERE principal_id = ? AND read_id = ?`)
    .bind(ownerId, readId)
    .first<{ mine: number }>();
  if (taken) return { readId };
  return (await isDayFull(db, ownerId, now)) ? "daily_limit" : "still_reading";
}

/** Ends a read, however it went: the owner's next file may be read. */
export async function endChatFileRead(db: OperationsDatabase, { ownerId, readId }: { ownerId: string; readId: string }): Promise<void> {
  await db
    .prepare(`UPDATE chat_file_people SET read_id = NULL, read_until = NULL WHERE principal_id = ? AND read_id = ?`)
    .bind(ownerId, readId)
    .run();
}

/** Puts a file nobody read back to waiting, to be sent again, and takes it off the day's count. */
export async function turnChatFileAway(
  db: OperationsDatabase,
  { id, ownerId, readId, now }: { id: string; ownerId: string; readId: string; now: number },
): Promise<void> {
  await db.batch([
    db
      .prepare(`UPDATE chat_files SET state = 'waiting', expires_at = ? WHERE id = ? AND owner_principal_id = ? AND state = 'reading'`)
      .bind(now + ADDING_MS, id, ownerId),
    db
      .prepare(
        `UPDATE chat_file_people SET files = files - (turned_away < ?), turned_away = turned_away + 1
         WHERE principal_id = ? AND read_id = ?`,
      )
      .bind(FREE_TURNS_AWAY, ownerId, readId),
  ]);
}

/** Keeps why a file couldn't be read, for as long as its text would have been. False when it's gone or files are off. */
export async function failChatFile(
  db: OperationsDatabase,
  { id, ownerId, reason }: { id: string; ownerId: string; reason: ChatFileReason },
): Promise<boolean> {
  const row = await db
    .prepare(
      `UPDATE chat_files SET state = 'failed', reason = ?, expires_at = created_at + ?
       WHERE id = ? AND owner_principal_id = ? AND state = 'reading' AND ${CONNECTOR_ACTIVE} RETURNING id`,
    )
    .bind(reason, CHAT_FILE_LIFETIME_MS, id, ownerId, CHAT_FILES_ID)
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

/**
 * Whether a question may use this file: ready, theirs, not run out, switched on, and in this chat or in none yet. Only a
 * new chat takes one that has none. An SQL condition with its values, for the statement that claims the question.
 */
export function usableChatFile(input: { id: string; ownerId: string; conversationId: string; isNewChat: boolean; now: number }) {
  return {
    sql: `EXISTS (SELECT 1 FROM chat_files WHERE id = ? AND owner_principal_id = ? AND state = 'ready' AND expires_at > ?
            AND (conversation_id = ? OR (? = 1 AND conversation_id IS NULL)) AND ${CONNECTOR_ACTIVE})`,
    values: [input.id, input.ownerId, input.now, input.conversationId, input.isNewChat ? 1 : 0, CHAT_FILES_ID],
  };
}

/** The words of a file of this chat. Null once it was removed or ran out, or files were turned off. */
export async function loadChatFileText(
  db: OperationsDatabase,
  { id, ownerId, conversationId, now }: { id: string; ownerId: string; conversationId: string; now: number },
): Promise<string | null> {
  const row = await db
    .prepare(
      `SELECT text FROM chat_files WHERE id = ? AND owner_principal_id = ? AND conversation_id = ? AND state = 'ready' AND expires_at > ?
         AND ${CONNECTOR_ACTIVE}`,
    )
    .bind(id, ownerId, conversationId, now, CHAT_FILES_ID)
    .first<{ text: string }>();
  return row && row.text;
}

type FileAnswerRow = { message_id: string; file_name: string | null; quotes: string };

/** What the person's own file said for these of their answers. An answer to a question without a file has no row. */
export function fileAnswersStatement(
  db: OperationsDatabase,
  { messageIds, ownerId, now }: { messageIds: string[]; ownerId: string; now: number },
) {
  return db
    .prepare(
      `SELECT a.id AS message_id, f.file_name,
              (SELECT json_group_array(text) FROM (SELECT text FROM chat_file_quotes WHERE message_id = a.id AND chat_file_id = f.id ORDER BY position)) AS quotes
       FROM messages a
       JOIN messages u ON u.id = a.parent_user_message_id AND u.chat_file_id IS NOT NULL
       JOIN conversations c ON c.id = a.conversation_id AND c.owner_principal_id = ?1
       LEFT JOIN chat_files f ON f.id = u.chat_file_id AND f.owner_principal_id = ?1 AND f.expires_at > ?2
       WHERE a.id IN (SELECT value FROM json_each(?3))`,
    )
    .bind(ownerId, now, JSON.stringify(messageIds));
}

export function fileAnswersOf(rows: FileAnswerRow[]): Map<string, ChatFileAnswer> {
  return new Map(
    rows.map(({ message_id: id, file_name: name, quotes: json }): [string, ChatFileAnswer] => {
      if (name === null) return [id, { state: "deleted" }];
      const quotes = JSON.parse(json) as string[];
      return [id, quotes.length > 0 ? { state: "quoted", name, quotes } : { state: "nothing", name }];
    }),
  );
}

export async function loadFileAnswers(
  db: OperationsDatabase,
  input: { messageIds: string[]; ownerId: string; now: number },
): Promise<Map<string, ChatFileAnswer>> {
  return fileAnswersOf((await fileAnswersStatement(db, input).all<FileAnswerRow>()).results);
}

/** Deletes the owner's file, its text and what answers quoted from it. False when they have no such file. */
export async function deleteChatFile(db: OperationsDatabase, { id, ownerId }: { id: string; ownerId: string }): Promise<boolean> {
  const row = await db
    .prepare(`DELETE FROM chat_files WHERE id = ? AND owner_principal_id = ? RETURNING id`)
    .bind(id, ownerId)
    .first<{ id: string }>();
  return row !== null;
}

/** Deletes every file whose time is up and what people used on past days, whether files are on or off. */
export async function sweepChatFiles(db: OperationsDatabase, now: number): Promise<void> {
  await db.batch([
    expiredStatement(db, now),
    db.prepare(`DELETE FROM chat_file_people WHERE day < ? AND COALESCE(read_until, 0) <= ?`).bind(dayOf(now), now),
  ]);
}
