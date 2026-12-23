import { canAccessChunk, type AccessControlled } from "../acl/access";
import { newBoundedId, type OperationsDatabase } from "./conversations";
import type { SqlExecutor } from "./corpus-d1";
import { loadGrants, loadQuestionGroups, peopleOf, type Group } from "./to-fix";

/** Fixes settled in one pass. The next pass takes the rest. */
const FIXES_MAX = 200;

type WaitingFix = { id: string; question: string; createdBy: string };
type LiveFix = WaitingFix & { document: AccessControlled; liveAt: number };

/**
 * Ends the wait of every fix whose draft was promoted or discarded, or whose file failed. When the fix is live, each
 * person the question affects who can read its document gets the outcome "answered" in Your requests, whether they
 * sent a request or not. Nobody else is told, and their question stays a problem for the admin. The document is never
 * named. Safe to run at any time and twice at once.
 */
export async function settleQuestionFixes(db: OperationsDatabase, corpus: SqlExecutor, now: number): Promise<void> {
  const { results: waiting } = await db
    .prepare(
      `SELECT id, question_normalized AS question, created_by AS createdBy FROM question_fixes
       WHERE status = 'waiting' ORDER BY created_at, id LIMIT ?`,
    )
    .bind(FIXES_MAX)
    .all<WaitingFix>();
  if (waiting.length === 0) {
    return;
  }
  const { live, dropped } = await sortFixes(corpus, waiting);
  if (dropped.length > 0) {
    await db
      .prepare(
        `UPDATE question_fixes SET status = 'dropped', settled_at = ?
         WHERE status = 'waiting' AND id IN (SELECT value FROM json_each(?))`,
      )
      .bind(now, JSON.stringify(dropped))
      .run();
  }
  if (live.length === 0) {
    return;
  }
  const groups = await loadQuestionGroups(db, now);
  for (const fix of live) {
    await announce(db, fix, groups.get(fix.question), now);
  }
}

/** Which fixes are live, with who can read them now, and which will never be. The others still wait in the draft. */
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
       WHERE f.id IN (SELECT value FROM json_each(?))`,
    )
    .bind(JSON.stringify(waiting.map(({ id }) => id)))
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
    const file = files.get(fix.id);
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

/** Gives the outcome to the people who can read the fix, and settles it, in one batch. */
async function announce(db: OperationsDatabase, fix: LiveFix, group: Group | undefined, now: number): Promise<void> {
  const grants = group ? await loadGrants(db, peopleOf(group)) : [];
  // Who asked again after the fix went live and still got a bad answer has seen what it does. They aren't told it's
  // answered, and an open request of theirs stays open.
  const readers = grants
    .filter((person) => canAccessChunk(person, fix.document).allowed)
    .map(({ userId }) => userId)
    .filter((person) => (group?.turns.get(person)?.lastAskedAt ?? 0) < fix.liveAt);
  const asked = readers.flatMap((person) => {
    const turn = group?.turns.get(person);
    return turn ? [{ id: newBoundedId("dr"), person, ...turn, wording: turn.wording.trim() }] : [];
  });
  // The same again inside the batch, for a refusal that landed since the questions were read.
  const askedSince = (person: string) =>
    `EXISTS (SELECT 1 FROM conversations c JOIN messages q ON q.conversation_id = c.id AND q.role = 'user'
               JOIN messages m ON m.parent_user_message_id = q.id AND m.role = 'assistant'
             WHERE c.owner_principal_id = ${person} AND m.answer_type = 'insufficient_evidence' AND m.created_at >= ?
               AND lower(trim(q.content)) = ?)`;
  const stillWaiting = `EXISTS (SELECT 1 FROM question_fixes WHERE id = ? AND status = 'waiting')`;
  await db.batch([
    db
      .prepare(
        `UPDATE document_requests SET status = 'answered', resolved_at = ?, resolved_by = ?, seen_at = NULL
         WHERE status = 'open' AND question_normalized = ? AND created_at < ?
           AND principal_id IN (SELECT value FROM json_each(?)) AND NOT ${askedSince("principal_id")} AND ${stillWaiting}`,
      )
      .bind(now, fix.createdBy, fix.question, fix.liveAt, JSON.stringify(readers), fix.liveAt, fix.question, fix.id),
    // Who never sent a request gets one that's already answered, in their own words. An open one, or an outcome set
    // since they asked, stands.
    db
      .prepare(
        `INSERT INTO document_requests
           (id, principal_id, message_id, question, question_normalized, created_at, status, resolved_at, resolved_by)
         SELECT value ->> 'id', value ->> 'person', value ->> 'messageId', value ->> 'wording', ?, value ->> 'askedAt',
                'answered', ?, ?
         FROM json_each(?) WHERE NOT ${askedSince("value ->> 'person'")} AND ${stillWaiting}
         ON CONFLICT (principal_id, question_normalized) DO UPDATE SET
           id = excluded.id, message_id = excluded.message_id, question = excluded.question,
           created_at = excluded.created_at, status = excluded.status, resolved_at = excluded.resolved_at,
           resolved_by = excluded.resolved_by, seen_at = NULL
         WHERE document_requests.status <> 'open' AND document_requests.resolved_at <= excluded.created_at`,
      )
      .bind(fix.question, now, fix.createdBy, JSON.stringify(asked), fix.liveAt, fix.question, fix.id),
    db
      .prepare(`UPDATE question_fixes SET status = 'live', settled_at = ? WHERE id = ? AND status = 'waiting'`)
      .bind(now, fix.id),
  ]);
}
