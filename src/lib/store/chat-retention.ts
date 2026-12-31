import { CHAT_RETENTION_MONTHS, type ChatRetention, type ChatRetentionView } from "../contracts/chat-retention";
import { adminAuditStatement, AuditSql, type SqlCondition } from "./admin-audit";
import { deleteChatsStatements } from "./conversation-queries";
import type { OperationsDatabase } from "./conversations";

/** Chats deleted per transaction, and transactions per run: bounded work whatever the backlog. */
export const CHATS_PER_BATCH = 25;
export const CHAT_BATCHES_PER_RUN = 20;

/** `months` calendar months before now, in UTC. 31 May less 3 months is the end of February, never a day in March. */
export function retentionCutoff(now: number, months: number): number {
  const date = new Date(now);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() - months);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return date.getTime();
}

/** A chat whose last message is older than `cutoff`. A retry adds a message before it moves the chat, so both are asked. */
const quietSince = (cutoff: number): SqlCondition => ({
  sql: `updated_at < ? AND NOT EXISTS (
          SELECT 1 FROM messages m WHERE m.conversation_id = conversations.id AND m.created_at >= ?)`,
  params: [cutoff, cutoff],
});

export async function loadChatRetention(db: OperationsDatabase): Promise<ChatRetention> {
  const row = await db.prepare(`SELECT months FROM chat_retention WHERE id = 1`).first<{ months: ChatRetention }>();
  return row?.months ?? null;
}

/** The rule, and how many chats each choice would delete now. A number only: never whose they are. */
export async function loadChatRetentionView(db: OperationsDatabase, now: number): Promise<ChatRetentionView> {
  const count = async (months: number) => {
    const quiet = quietSince(retentionCutoff(now, months));
    const row = await db
      .prepare(`SELECT COUNT(*) AS n FROM conversations WHERE ${quiet.sql}`)
      .bind(...quiet.params)
      .first<{ n: number }>();
    if (!row) throw new Error("the chat count returned no row");
    return [months, row.n] as const;
  };
  const [months, ...counts] = await Promise.all([loadChatRetention(db), ...CHAT_RETENTION_MONTHS.map(count)]);
  return { months, wouldDelete: Object.fromEntries(counts) as ChatRetentionView["wouldDelete"] };
}

/** Saves the rule with its audit row. Saving the one there is changes nothing. The scheduled job deletes the chats. */
export async function saveChatRetention(
  db: OperationsDatabase,
  input: { months: ChatRetention; principalId: string; requestId: string; now: number },
): Promise<void> {
  const audit = adminAuditStatement(
    db,
    {
      adminPrincipalId: input.principalId,
      action: "workspace.chat_retention",
      targetType: "workspace",
      targetId: "workspace",
      before: new AuditSql(`SELECT json_object('months', (SELECT months FROM chat_retention WHERE id = 1))`, []),
      after: { months: input.months },
      requestId: input.requestId,
    },
    { sql: `(SELECT months FROM chat_retention WHERE id = 1) IS NOT ?`, params: [input.months] },
    input.now,
  );
  await db.batch([
    audit.statement,
    db
      .prepare(
        `INSERT INTO chat_retention (id, months, updated_at, updated_by)
         SELECT 1, ?, ?, ? WHERE ${audit.ifAudited.sql}
         ON CONFLICT (id) DO UPDATE SET
           months = excluded.months, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
      )
      .bind(input.months, input.now, input.principalId, ...audit.ifAudited.params),
  ]);
}

/**
 * Deletes the chats whose time is up, the longest quiet first, exactly as their owner's own delete does. What's left
 * after one bounded run waits for the next. Each transaction asks again whether the chat is still quiet and the rule
 * still the same, so a new message or a longer rule in between keeps the chat.
 */
export async function deleteQuietChats(db: OperationsDatabase, now: number): Promise<number> {
  const months = await loadChatRetention(db);
  if (months === null) {
    return 0;
  }
  const quiet = quietSince(retentionCutoff(now, months));
  let deleted = 0;
  for (let batch = 0; batch < CHAT_BATCHES_PER_RUN; batch += 1) {
    const { results } = await db
      .prepare(`SELECT id FROM conversations WHERE ${quiet.sql} ORDER BY updated_at, id LIMIT ?`)
      .bind(...quiet.params, CHATS_PER_BATCH)
      .all<{ id: string }>();
    if (results.length === 0) {
      break;
    }
    await db.batch(
      deleteChatsStatements(db, {
        sql: `id IN (SELECT value FROM json_each(?)) AND ${quiet.sql}
              AND EXISTS (SELECT 1 FROM chat_retention WHERE id = 1 AND months = ?)`,
        params: [JSON.stringify(results.map(({ id }) => id)), ...quiet.params, months],
      }),
    );
    deleted += results.length;
  }
  return deleted;
}
