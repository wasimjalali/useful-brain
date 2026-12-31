import { REMOVED_PERSON } from "../contracts/people";
import { adminAuditStatement, audited, type SqlCondition } from "./admin-audit";
import { CHAT_BATCHES_PER_RUN, CHATS_PER_BATCH } from "./chat-retention";
import { deleteChatsStatements } from "./conversation-queries";
import type { OperationsDatabase } from "./conversations";
import { normalizeRequestQuestion } from "./document-requests";
import { actorIsAdmin } from "./one-time-link";
import { personState, type PeopleChangeContext, type PeopleChangeOutcome } from "./people";
import { loadQuestionGroups, peopleOf } from "./to-fix";

/**
 * Erasing a removed person (decision 0033). Their account and principal rows stay without a name, because the audit
 * trail and documents' history point at them. workers/brain/test/person-data.ts lists every table and what happens to it.
 */

/** How long after an erase its deletes are repeated: an answer that was still running then may have written since. */
const LATE_WRITES_MS = 60 * 60 * 1000;
/** Questions compared per statement, which keeps its one bound value far below D1's limit. */
const QUESTIONS_PER_STATEMENT = 100;
/** Erased people one scheduled run goes on with. They share the run's CHAT_BATCHES_PER_RUN. */
const PEOPLE_PER_RUN = 5;

/** Few rows a person, so they go with the name: the table, and which of its rows are theirs (?1 is their id). */
const GONE_AT_ONCE = [
  ["auth_sessions", "user_id = ?1"],
  ["password_resets", "(user_id = ?1 OR created_by = ?1)"],
  ["connected_app_events", "principal_id = ?1"],
  ["question_counts", "principal_id = ?1"],
  ["chat_files", "owner_principal_id = ?1"],
  ["chat_file_people", "principal_id = ?1"],
  ["roles", "principal_id = ?1"],
  ["departments", "principal_id = ?1"],
] as const;

/** Whether an erased `auth_users` row still has chats or requests. */
export const ERASE_UNFINISHED = `(EXISTS (SELECT 1 FROM conversations WHERE owner_principal_id = auth_users.id)
  OR EXISTS (SELECT 1 FROM document_requests WHERE principal_id = auth_users.id))`;

/** What an erased account is called where an email has to be: unique, and never anyone's address. */
const tombstoneEmail = (personId: string) => `${personId}@erased.invalid`;

/** `text` without the person's email and full name, whatever their case, and only as whole words: Al isn't in Also. */
export function withoutPerson(text: string, { name, email }: { name: string; email: string }): string {
  return [email, name].reduce((left, words) => {
    const pattern = words.trim().split(/\s+/).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
    return pattern ? left.replace(new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`, "giu"), REMOVED_PERSON) : left;
  }, text);
}

/** Their tickets stay, as a record of what was sent to the desk. Only the ones that name them change. */
async function ticketsWithoutThem(db: OperationsDatabase, personId: string, person: { name: string; email: string }): Promise<string> {
  const { results } = await db
    .prepare(`SELECT seq, customer, subject FROM tickets WHERE principal_id = ?`)
    .bind(personId)
    .all<{ seq: number; customer: string; subject: string }>();
  return JSON.stringify(
    results.flatMap(({ seq, ...said }) => {
      const customer = withoutPerson(said.customer, person);
      const subject = withoutPerson(said.subject, person);
      return customer === said.customer && subject === said.subject ? [] : [{ seq, customer, subject }];
    }),
  );
}

/**
 * Takes a removed person's name, email and sign-in away, with the audit row, in one transaction. Their chats and
 * requests are too many for one, so `finishErase` deletes those. False when they aren't removed, were erased already or
 * the one asking isn't an admin any more: nothing changed then.
 */
async function eraseIdentity(
  db: OperationsDatabase,
  personId: string,
  { actorId, requestId, now }: { actorId: string; requestId: string; now: number },
): Promise<boolean> {
  const person = await db
    .prepare(`SELECT name, email FROM auth_users WHERE id = ? AND disabled_at IS NOT NULL AND erased_at IS NULL`)
    .bind(personId)
    .first<{ name: string; email: string }>();
  if (!person) {
    return false;
  }
  const tickets = await ticketsWithoutThem(db, personId, person);
  const isAdmin = actorIsAdmin(actorId);
  const audit = adminAuditStatement(
    db,
    {
      adminPrincipalId: actorId,
      action: "person.erase",
      targetType: "person",
      targetId: personId,
      before: null,
      after: { erasedAt: now },
      requestId,
    },
    {
      sql: `${isAdmin.sql} AND EXISTS (SELECT 1 FROM auth_users WHERE id = ? AND disabled_at IS NOT NULL AND erased_at IS NULL)`,
      params: [...isAdmin.params, personId],
    },
    now,
  );
  // An invite's audit row names its email. The row stays.
  const nameless = (column: "before_json" | "after_json") =>
    `${column} = CASE WHEN json_extract(${column}, '$.email') = ?1 THEN json_remove(${column}, '$.email') ELSE ${column} END`;
  const ok = (first: number) => `EXISTS (SELECT 1 FROM admin_audit WHERE id = ?${first})`;
  const results = await db.batch([
    audit.statement,
    db
      .prepare(
        `UPDATE admin_audit SET ${nameless("before_json")}, ${nameless("after_json")}
         WHERE target_type = 'invite' AND ${ok(2)}
           AND (json_extract(before_json, '$.email') = ?1 OR json_extract(after_json, '$.email') = ?1)`,
      )
      .bind(person.email, audit.id),
    db.prepare(`DELETE FROM invites WHERE email = ?1 AND ${ok(2)}`).bind(person.email, audit.id),
    db.prepare(`DELETE FROM auth_login_attempts WHERE email = ?1 AND ${ok(2)}`).bind(person.email, audit.id),
    db
      .prepare(
        `UPDATE tickets SET customer = said.value ->> 'customer', subject = said.value ->> 'subject'
         FROM json_each(?1) said WHERE tickets.seq = said.value ->> 'seq' AND ${ok(2)}`,
      )
      .bind(tickets, audit.id),
    db
      .prepare(
        `UPDATE auth_users SET name = ?1, email = ?2, password_hash = 'erased', erased_at = ?3, updated_at = ?3
         WHERE id = ?4 AND ${ok(5)}`,
      )
      .bind(REMOVED_PERSON, tombstoneEmail(personId), now, personId, audit.id),
    db.prepare(`UPDATE principals SET subject = ?1 WHERE id = ?2 AND ${ok(3)}`).bind(tombstoneEmail(personId), personId, audit.id),
    ...GONE_AT_ONCE.map(([table, theirs]) =>
      db.prepare(`DELETE FROM ${table} WHERE ${theirs} AND ${ok(2)}`).bind(personId, audit.id),
    ),
  ]);
  return audited(results);
}

/**
 * Erases a removed person: who they are at once, then as many of their chats as one request may. `finished` is false when
 * the scheduled job has to go on. Asking again goes on too, and changes nothing else.
 */
export async function erasePerson(
  db: OperationsDatabase,
  personId: string,
  { actorId, requestId, now = Date.now() }: PeopleChangeContext,
): Promise<{ outcome: PeopleChangeOutcome; finished: boolean }> {
  const not = (outcome: PeopleChangeOutcome) => ({ outcome, finished: false });
  if (personId === actorId) {
    return not({ status: "refused", reason: "self" });
  }
  // The erase stands by now, and the scheduled job goes on whatever happens here: a failure is "not finished", not "not erased".
  const finish = () =>
    finishErase(db, personId, now).catch((error: unknown) => {
      console.error("erase_finish_failed", error instanceof Error ? error.message : String(error));
      return false;
    });
  if (await eraseIdentity(db, personId, { actorId, requestId, now })) {
    return { outcome: { status: "changed" }, finished: await finish() };
  }
  const state = await personState(db, personId, actorId);
  if (!state.actorAdmin) return not({ status: "forbidden" });
  if (state.erased) return { outcome: { status: "unchanged" }, finished: await finish() };
  if (!state.found) return not({ status: "not_found" });
  return not({ status: "refused", reason: state.removed ? "stale" : "not_removed" });
}

/**
 * The words of an erased person's questions outside their chats: what admins fixed or put aside in To fix. What someone
 * else's same question needs stays: a fix that waits for its draft, or they'd never hear it was answered, and a
 * dismissal, or the question would come back.
 */
async function forgetQuestions(db: OperationsDatabase, personId: string, asked: string[], now: number): Promise<void> {
  const keys = [...new Set(asked.map(normalizeRequestQuestion))];
  for (let start = 0; start < keys.length; start += QUESTIONS_PER_STATEMENT) {
    const some = JSON.stringify(keys.slice(start, start + QUESTIONS_PER_STATEMENT));
    const { results: standing } = await db
      .prepare(
        `SELECT question_normalized AS key FROM question_fixes WHERE status = 'waiting' AND question_normalized IN (SELECT value FROM json_each(?1))
         UNION SELECT question_normalized FROM question_marks WHERE status = 'waiting' AND question_normalized IN (SELECT value FROM json_each(?1))
         UNION SELECT problem_key FROM dismissed_problems WHERE kind = 'question' AND problem_key IN (SELECT value FROM json_each(?1))`,
      )
      .bind(some)
      .all<{ key: string }>();
    const groups = standing.length > 0 ? await loadQuestionGroups(db, now, { dismissals: false }) : null;
    const needed = standing.filter(({ key }) => {
      const group = groups?.get(key);
      return group !== undefined && peopleOf(group).some((id) => id !== personId);
    });
    const kept = JSON.stringify(needed.map(({ key }) => key));
    const theirs = `question_normalized IN (SELECT value FROM json_each(?1))
      AND NOT (status = 'waiting' AND question_normalized IN (SELECT value FROM json_each(?2)))`;
    await db.batch([
      db.prepare(`DELETE FROM question_fixes WHERE ${theirs}`).bind(some, kept),
      db.prepare(`DELETE FROM question_marks WHERE ${theirs}`).bind(some, kept),
      db
        .prepare(
          `DELETE FROM dismissed_problems WHERE kind = 'question' AND problem_key IN (SELECT value FROM json_each(?1))
             AND problem_key NOT IN (SELECT value FROM json_each(?2))`,
        )
        .bind(some, kept),
    ]);
  }
}

/**
 * Deletes what's left of an erased person: their requests and their chats, a bounded number per call. Safe to repeat and
 * to stop anywhere, and it ends the same. True once nothing is left.
 */
async function finishErase(
  db: OperationsDatabase,
  personId: string,
  now: number,
  room = { batches: CHAT_BATCHES_PER_RUN },
): Promise<boolean> {
  const { results: requests } = await db
    .prepare(`SELECT question_normalized AS question FROM document_requests WHERE principal_id = ?`)
    .bind(personId)
    .all<{ question: string }>();
  await forgetQuestions(db, personId, requests.map(({ question }) => question), now);
  await db.batch([
    ...GONE_AT_ONCE.map(([table, theirs]) => db.prepare(`DELETE FROM ${table} WHERE ${theirs}`).bind(personId)),
    db.prepare(`DELETE FROM document_requests WHERE principal_id = ?`).bind(personId),
  ]);
  for (; room.batches > 0; room.batches -= 1) {
    const { results: chats } = await db
      .prepare(`SELECT id FROM conversations WHERE owner_principal_id = ? LIMIT ?`)
      .bind(personId, CHATS_PER_BATCH)
      .all<{ id: string }>();
    if (chats.length === 0) {
      await db.prepare(`DELETE FROM request_id_claims WHERE owner_principal_id = ?`).bind(personId).run();
      return true;
    }
    const picked: SqlCondition = {
      sql: `owner_principal_id = ? AND id IN (SELECT value FROM json_each(?))`,
      params: [personId, JSON.stringify(chats.map(({ id }) => id))],
    };
    const { results: asked } = await db
      .prepare(
        `SELECT DISTINCT content AS question FROM messages
         WHERE role = 'user' AND conversation_id IN (SELECT id FROM conversations WHERE ${picked.sql})`,
      )
      .bind(...picked.params)
      .all<{ question: string }>();
    await forgetQuestions(db, personId, asked.map(({ question }) => question), now);
    await db.batch(deleteChatsStatements(db, picked));
  }
  return false;
}

/**
 * The scheduled part: goes on with everyone who was erased and has something left, or may have since. The ones with chats
 * left come first. One that fails doesn't hold the others up, and fails the run at the end.
 */
export async function finishErases(db: OperationsDatabase, now: number): Promise<void> {
  const { results } = await db
    .prepare(
      `SELECT id, ${ERASE_UNFINISHED} AS unfinished
       FROM auth_users WHERE erased_at IS NOT NULL AND (unfinished OR erased_at > ?)
       ORDER BY unfinished DESC, erased_at DESC LIMIT ?`,
    )
    .bind(now - LATE_WRITES_MS, PEOPLE_PER_RUN)
    .all<{ id: string }>();
  const failures: unknown[] = [];
  const room = { batches: CHAT_BATCHES_PER_RUN };
  for (const { id } of results) {
    await finishErase(db, id, now, room).catch((error: unknown) => failures.push(error));
  }
  if (failures.length > 0) {
    throw failures[0];
  }
}
