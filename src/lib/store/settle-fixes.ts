import { canAccessChunk, type AccessControlled } from "../acl/access";
import { newBoundedId, type OperationsDatabase } from "./conversations";
import type { SqlExecutor } from "./corpus-d1";
import { stillLive } from "./live-text";
import { loadGrants, loadQuestionGroups, peopleOf, UNSETTLED_TURN, type Group } from "./to-fix";

/** Fixes settled in one pass. The next pass takes the rest. */
const FIXES_MAX = 200;
/** A second pass takes the fixes a new turn held back. More could pass D1's queries per call: the upkeep goes on. */
const PASSES_MAX = 2;

/** Fixes made on To fix, and questions marked as fixed by a document that changed elsewhere. */
const TABLES = ["question_fixes", "question_marks"] as const;

/** `fileId` is the upload that carries the fix. Ids are unique across both tables. */
type WaitingFix = { source: (typeof TABLES)[number]; id: string; fileId: string; question: string; createdBy: string };
type LiveFix = WaitingFix & { document: AccessControlled; liveAt: number };

/**
 * Ends the wait of every fix whose draft was promoted or discarded, or whose file failed. When the fix is live, each
 * person the question affects who can read its document gets the outcome "answered" in Your requests, whether they
 * sent a request or not. Nobody else is told, and their question stays a problem for the admin. The document is never
 * named. Safe to run at any time and twice at once.
 */
export async function settleQuestionFixes(db: OperationsDatabase, corpus: SqlExecutor, now: number): Promise<void> {
  for (let pass = 1; pass <= PASSES_MAX; pass += 1) {
    if (await settlePass(db, corpus, now)) {
      return;
    }
  }
}

/** One pass. False when a fix was held back, and the questions have to be read again. */
async function settlePass(db: OperationsDatabase, corpus: SqlExecutor, now: number): Promise<boolean> {
  const { results: waiting } = await db
    .prepare(
      `SELECT 'question_fixes' AS source, id, id AS fileId, question_normalized AS question, created_by AS createdBy, created_at
       FROM question_fixes WHERE status = 'waiting'
       UNION ALL
       SELECT 'question_marks', id, file_id, question_normalized, created_by, created_at FROM question_marks WHERE status = 'waiting'
       ORDER BY created_at, id LIMIT ?`,
    )
    .bind(FIXES_MAX)
    .all<WaitingFix>();
  if (waiting.length === 0) {
    return true;
  }
  const { live, dropped } = await sortFixes(corpus, waiting);
  if (dropped.length > 0) {
    await db.batch(
      TABLES.map((table) =>
        db
          .prepare(
            `UPDATE ${table} SET status = 'dropped', settled_at = ?
             WHERE status = 'waiting' AND id IN (SELECT value FROM json_each(?))`,
          )
          .bind(now, JSON.stringify(dropped)),
      ),
    );
  }
  if (live.length === 0) {
    return true;
  }
  // Read before the questions, so they hold every turn in it. A refusal, a down vote or a partial answer that lands
  // later isn't in it.
  // A turn's created_at is when it was asked: a refusal lands when it ends, and a vote any time after that.
  const { results: unsettled } = await db
    .prepare(`SELECT m.id FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE ${UNSETTLED_TURN} AND m.created_at >= ?`)
    .bind(Math.min(...live.map(({ liveAt }) => liveAt)))
    .all<{ id: string }>();
  const known = JSON.stringify(unsettled.map(({ id }) => id));
  const groups = await loadQuestionGroups(db, now);
  let settled = true;
  for (const fix of live) {
    settled = (await announce(db, fix, groups.get(fix.question), known, now)) && settled;
  }
  return settled;
}

/**
 * Which fixes are live, with who can read them now, and which will never be: a rollback or a newer version took it away
 * before anyone was told. The others still wait in the draft.
 */
async function sortFixes(corpus: SqlExecutor, waiting: WaitingFix[]): Promise<{ live: LiveFix[]; dropped: string[] }> {
  const { results } = await corpus
    .prepare(
      `SELECT f.id, f.stage, g.state, g.promoted_at, d.closed_at, k.access_scope, k.allowed_roles, k.allowed_departments
       FROM upload_files f
       JOIN upload_batches b ON b.id = f.batch_id
       JOIN corpus_generations g ON g.id = b.generation_id
       JOIN drafts d ON d.generation_id = g.id
       LEFT JOIN document_catalog k ON k.document_id = f.document_id
         AND k.generation_id = (SELECT active_generation_id FROM corpus_state WHERE singleton = 1)
         AND (g.state NOT IN ('active', 'archived') OR ${stillLive("k", "g")})
       WHERE f.id IN (SELECT value FROM json_each(?))`,
    )
    .bind(JSON.stringify(waiting.map(({ fileId }) => fileId)))
    .all<{
      id: string;
      stage: string;
      state: string;
      promoted_at: number | null;
      closed_at: number | null;
      access_scope: string | null;
      allowed_roles: string;
      allowed_departments: string;
    }>();
  const files = new Map(results.map((row) => [row.id, row]));
  const live: LiveFix[] = [];
  const dropped: string[] = [];
  for (const fix of waiting) {
    const file = files.get(fix.fileId);
    const promoted = file?.state === "active" || file?.state === "archived";
    if (file && !promoted && file.closed_at === null && file.stage !== "failed") {
      continue;
    }
    if (!file || !promoted || file.stage !== "ready" || file.access_scope === null || file.promoted_at === null) {
      dropped.push(fix.id);
      continue;
    }
    live.push({
      ...fix,
      liveAt: file.promoted_at,
      document: {
        accessScope: file.access_scope,
        allowedRoles: JSON.parse(file.allowed_roles) as string[],
        allowedDepartments: JSON.parse(file.allowed_departments) as string[],
      },
    });
  }
  return { live, dropped };
}

/**
 * Gives the outcome to the people who can read the fix, and settles it, in one batch. Writes nothing and returns false
 * when one of them had an unsettled turn since `known` was read, or when the fix no longer waits.
 */
async function announce(db: OperationsDatabase, fix: LiveFix, group: Group | undefined, known: string, now: number): Promise<boolean> {
  const grants = group ? await loadGrants(db, peopleOf(group)) : [];
  // Who asked again after the fix went live and still didn't get a whole answer has seen what it does. They aren't told
  // it's answered, and an open request of theirs stays open.
  // Nor is who only asked it about a file of their own, unless they sent a request: a fix for the same words says nothing
  // about their file.
  const requested = new Set(group?.requests.map(({ principalId }) => principalId));
  const readers = grants
    .filter((person) => canAccessChunk(person, fix.document).allowed)
    .map(({ userId }) => userId)
    .filter((person) => group?.turns.has(person) || requested.has(person))
    .filter((person) => Math.max(group?.turns.get(person)?.lastAskedAt ?? 0, group?.fileTurns.get(person)?.lastAskedAt ?? 0, group?.partAt.get(person) ?? 0) < fix.liveAt);
  const asked = readers.flatMap((person) => {
    const turn = group?.turns.get(person);
    return turn ? [{ id: newBoundedId("dr"), person, ...turn, wording: turn.wording.trim() }] : [];
  });
  // One of them may have had another unsettled turn since the questions were read, and only the questions know which
  // words are the same question. So whatever the words, nothing is written then, and the next pass reads again.
  const noneUnsettledSince = `NOT EXISTS (SELECT 1 FROM messages m JOIN conversations c ON c.id = m.conversation_id
             WHERE ${UNSETTLED_TURN} AND m.created_at >= ? AND c.owner_principal_id IN (SELECT value FROM json_each(?))
               AND m.id NOT IN (SELECT value FROM json_each(?)))`;
  const since = [fix.liveAt, JSON.stringify(readers), known];
  const stillWaiting = `EXISTS (SELECT 1 FROM ${fix.source} WHERE id = ? AND status = 'waiting')`;
  const results = (await db.batch([
    db
      .prepare(
        `UPDATE document_requests SET status = 'answered', resolved_at = ?, resolved_by = ?, seen_at = NULL
         WHERE status = 'open' AND question_normalized = ? AND created_at < ?
           AND principal_id IN (SELECT value FROM json_each(?)) AND ${noneUnsettledSince} AND ${stillWaiting}`,
      )
      .bind(now, fix.createdBy, fix.question, fix.liveAt, JSON.stringify(readers), ...since, fix.id),
    // Who never sent a request gets one that's already answered, in their own words. An open one, or an outcome set
    // since they asked, stands.
    db
      .prepare(
        `INSERT INTO document_requests
           (id, principal_id, message_id, question, question_normalized, created_at, status, resolved_at, resolved_by)
         SELECT value ->> 'id', value ->> 'person', value ->> 'messageId', value ->> 'wording', ?, value ->> 'askedAt',
                'answered', ?, ?
         FROM json_each(?) WHERE ${noneUnsettledSince} AND ${stillWaiting}
         ON CONFLICT (principal_id, question_normalized) DO UPDATE SET
           id = excluded.id, message_id = excluded.message_id, question = excluded.question,
           scope_document_id = NULL, created_at = excluded.created_at, status = excluded.status,
           resolved_at = excluded.resolved_at,
           resolved_by = excluded.resolved_by, seen_at = NULL
         WHERE document_requests.status <> 'open' AND document_requests.resolved_at <= excluded.created_at`,
      )
      .bind(fix.question, now, fix.createdBy, JSON.stringify(asked), ...since, fix.id),
    db
      .prepare(
        `UPDATE ${fix.source} SET status = 'live', settled_at = ?
         WHERE id = ? AND status = 'waiting' AND ${noneUnsettledSince}`,
      )
      .bind(now, fix.id, ...since),
  ])) as { meta?: { changes?: number } }[];
  return (results.at(-1)?.meta?.changes ?? 0) > 0;
}
