import type { Principal } from "../acl/access";
import {
  OPEN_REQUESTS_MAX,
  type OwnRequest,
  type RequestOutcome,
} from "../contracts/document-requests";
import { adminAuditStatement, audited, AuditSql } from "./admin-audit";
import { newBoundedId } from "./conversations";
import type { OperationsDatabase } from "./conversations";
import type { SqlExecutor } from "./corpus-d1";
import { askedDocument, loadAskedDocuments } from "./readable-sources";

/** The newest requests Your requests lists. */
const OWN_REQUESTS_MAX = 100;

/**
 * NFKC, lowercase, collapsed whitespace, trimmed: two questions are the same when these match. Never cut short, or
 * two long questions with one opening would share a request and its outcome.
 * The one place a request question is derived; the client never supplies it.
 */
export function normalizeRequestQuestion(question: string): string {
  return question
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** The question an answer replied to, with the one document it was asked about. */
export async function loadParentQuestion(
  db: OperationsDatabase,
  parentUserMessageId: string | null,
): Promise<{ content: string; scopeDocumentId: string | null } | null> {
  if (!parentUserMessageId) {
    return null;
  }
  return db
    .prepare(`SELECT content, scope_document_id AS scopeDocumentId FROM messages WHERE id = ? AND role = 'user'`)
    .bind(parentUserMessageId)
    .first<{ content: string; scopeDocumentId: string | null }>();
}

/**
 * Whether an admin answered this person's request behind an answer: the one made from it, or for a refusal, the one for
 * the same question when its outcome came after the refusal (the chat calls a later one refused again).
 */
export async function requestWasAnswered(
  db: OperationsDatabase,
  input: { principalId: string; messageId: string; refused: { question: string; at: number } | null },
): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT 1 AS answered FROM document_requests
       WHERE principal_id = ? AND status = 'answered'
         AND (message_id = ? OR (question_normalized = ? AND resolved_at > ?)) LIMIT 1`,
    )
    .bind(
      input.principalId,
      input.messageId,
      input.refused ? normalizeRequestQuestion(input.refused.question) : null,
      input.refused?.at ?? null,
    )
    .first<{ answered: number }>();
  return row !== null;
}

/**
 * One request per (principal, question). A repeat of an open one only counts it from now. A resolved one opens again only when
 * this ask came after its outcome (`askedAt`): a refusal from before it never undoes it.
 * Opening again gives it a new id, so an admin's page from before can't resolve it unseen.
 * Returns where the request stands now.
 */
export async function recordDocumentRequest(
  db: OperationsDatabase,
  input: {
    principalId: string;
    messageId: string | null;
    question: string;
    /** The one document the question was asked about, kept after its chat is deleted. */
    scopeDocumentId: string | null;
    askedAt: number;
    now: number;
  },
): Promise<OwnRequest["status"]> {
  const normalized = normalizeRequestQuestion(input.question);
  await db.batch([
    db
      .prepare(`UPDATE document_requests SET created_at = ? WHERE principal_id = ? AND question_normalized = ? AND status = 'open'`)
      .bind(input.now, input.principalId, normalized),
    db
      .prepare(
        `INSERT INTO document_requests (id, principal_id, message_id, question, question_normalized, scope_document_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(principal_id, question_normalized) DO UPDATE SET
           id = excluded.id, message_id = excluded.message_id, question = excluded.question,
           scope_document_id = excluded.scope_document_id, created_at = excluded.created_at, status = 'open',
           resolved_at = NULL, resolved_by = NULL, seen_at = NULL
         WHERE document_requests.status <> 'open' AND document_requests.resolved_at <= ?`,
      )
      .bind(
        newBoundedId("dr"),
        input.principalId,
        input.messageId,
        input.question.trim(),
        normalized,
        input.scopeDocumentId,
        input.now,
        input.askedAt,
      ),
  ]);
  const row = await db
    .prepare(`SELECT status FROM document_requests WHERE principal_id = ? AND question_normalized = ?`)
    .bind(input.principalId, normalized)
    .first<{ status: OwnRequest["status"] }>();
  if (!row) {
    throw new Error("a recorded document request is missing");
  }
  return row.status;
}

/** How far back to look for another question. Only the same one asked this many times in a row hides what came before. */
const EARLIER_MAX = 20;

/**
 * What was asked before a request's own question in its chat, the newest first. Empty without a chat. A question asked
 * again was read where the first one stands (its parent id), so what came before is taken from there.
 */
const EARLIER = `(SELECT json_group_array(json_object('content', content, 'chat', chat) ORDER BY created_at DESC, id DESC) FROM (
     SELECT earlier.content, earlier.conversation_id AS chat, earlier.created_at, earlier.id FROM messages answer
     JOIN messages own ON own.id = answer.parent_user_message_id
     JOIN messages asked ON asked.id = COALESCE(own.parent_user_message_id, own.id)
     JOIN messages earlier ON earlier.conversation_id = asked.conversation_id AND earlier.role = 'user'
       AND earlier.created_at < asked.created_at
     WHERE answer.id = document_requests.message_id
     ORDER BY earlier.created_at DESC, earlier.id DESC LIMIT ${EARLIER_MAX}))`;

/** The last of them that isn't the request's own question in another spelling. */
function questionBefore(row: { earlier: string; normalized: string }): { content: string; chat: string } | undefined {
  const earlier = JSON.parse(row.earlier) as { content: string; chat: string }[];
  return earlier.find(({ content }) => normalizeRequestQuestion(content) !== row.normalized);
}

/** The caller's own requests, the latest news (an outcome, or a new request) first. */
export async function listOwnRequests(db: OperationsDatabase, corpus: SqlExecutor | undefined, reader: Principal): Promise<OwnRequest[]> {
  const { results } = await db
    .prepare(
      `SELECT id, COALESCE(question, question_normalized) AS question, status, created_at, resolved_at, seen_at, message_id,
              question_normalized AS normalized, ${EARLIER} AS earlier, scope_document_id
       FROM document_requests WHERE principal_id = ?
       ORDER BY COALESCE(resolved_at, created_at) DESC, id DESC LIMIT ?`,
    )
    .bind(reader.userId, OWN_REQUESTS_MAX)
    .all<{
      id: string;
      question: string;
      status: OwnRequest["status"];
      created_at: number;
      resolved_at: number | null;
      seen_at: number | null;
      message_id: string | null;
      scope_document_id: string | null;
      normalized: string;
      earlier: string;
    }>();
  const asked = await loadAskedDocuments(corpus, reader, results.flatMap((row) => row.scope_document_id ?? []));
  return results.map((row) => ({
    id: row.id,
    question: row.question,
    status: row.status,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
    unseen: row.status !== "open" && row.seen_at === null,
    followUpIn: questionBefore(row)?.chat ?? null,
    messageId: row.message_id,
    scopeDocumentId: null,
    ...askedDocument(row.scope_document_id, asked),
  }));
}

/** When the newest outcome the person hasn't seen was set, or null when there's none. */
export async function latestUnseenOutcomeAt(db: OperationsDatabase, principalId: string): Promise<number | null> {
  const row = await db
    .prepare(
      `SELECT MAX(resolved_at) AS at FROM document_requests
       WHERE principal_id = ? AND status <> 'open' AND seen_at IS NULL`,
    )
    .bind(principalId)
    .first<{ at: number | null }>();
  return row?.at ?? null;
}

/** Marks the outcomes that were on screen. One set after the page was read (`through`) stays unseen. */
export async function markOutcomesSeen(
  db: OperationsDatabase,
  input: { principalId: string; through: number; now: number },
): Promise<void> {
  await db
    .prepare(
      `UPDATE document_requests SET seen_at = ?
       WHERE principal_id = ? AND status <> 'open' AND seen_at IS NULL AND resolved_at <= ?`,
    )
    .bind(input.now, input.principalId, input.through)
    .run();
}

export type OpenRequestRow = {
  id: string;
  principalId: string;
  wording: string;
  createdAt: number;
  /** What was asked just before it in its chat: what a follow-up like "And for Dublin?" is about. */
  askedAfter: string | null;
  /** The chat it was asked in, null for one from the Library or from a deleted chat. */
  chat: string | null;
  /** The one document it was asked about. */
  scopeDocumentId: string | null;
};

/**
 * Every open request, however old and wherever it was made. The oldest OPEN_REQUESTS_MAX are read, so none waits
 * forever behind newer ones. `owner` limits it to one person's own (the public demo).
 */
export async function listOpenRequestRows(db: OperationsDatabase, owner: string | null = null): Promise<OpenRequestRow[]> {
  const { results } = await db
    .prepare(
      `SELECT id, principal_id AS principalId, COALESCE(question, question_normalized) AS wording, created_at AS createdAt,
              question_normalized AS normalized, ${EARLIER} AS earlier, scope_document_id AS scopeDocumentId,
              (SELECT conversation_id FROM messages WHERE id = document_requests.message_id) AS chat
       FROM document_requests
       WHERE status = 'open' AND (? IS NULL OR principal_id = ?)
       ORDER BY created_at, id LIMIT ?`,
    )
    .bind(owner, owner, OPEN_REQUESTS_MAX)
    .all<Omit<OpenRequestRow, "askedAfter"> & { normalized: string; earlier: string }>();
  return results.map(({ normalized, earlier, ...request }) => ({
    ...request,
    askedAfter: questionBefore({ normalized, earlier })?.content ?? null,
  }));
}

/** Whether a draft is waiting to go live: documents added to it can't answer anyone yet. */
export async function draftIsOpen(corpus: SqlExecutor): Promise<boolean> {
  const row = await corpus
    .prepare(
      `SELECT 1 AS open FROM drafts d JOIN corpus_generations g ON g.id = d.generation_id
       WHERE g.state IN ('draft', 'indexing', 'reconciling', 'ready') LIMIT 1`,
    )
    .first<{ open: number }>();
  return row !== null;
}

/**
 * Resolves exactly the named requests that are still open, never by their text, with the audit row in the same batch.
 * Returns how many that was: 0 when someone else got there first, and then nothing is written.
 */
export async function resolveRequests(
  db: OperationsDatabase,
  input: { ids: string[]; outcome: RequestOutcome; adminPrincipalId: string; requestId: string; now: number },
): Promise<number> {
  const ids = JSON.stringify(input.ids);
  const stillOpen = `status = 'open' AND id IN (SELECT value FROM json_each(?))`;
  const audit = adminAuditStatement(
    db,
    {
      adminPrincipalId: input.adminPrincipalId,
      action: "document_request.resolve",
      targetType: "document_request",
      targetId: input.ids[0],
      before: new AuditSql(
        `SELECT json_object('status', 'open', 'ids', json_group_array(id)) FROM document_requests WHERE ${stillOpen}`,
        [ids],
      ),
      after: { status: input.outcome },
      requestId: input.requestId,
    },
    { sql: `EXISTS (SELECT 1 FROM document_requests WHERE ${stillOpen})`, params: [ids] },
    input.now,
  );
  const results = await db.batch([
    audit.statement,
    db
      .prepare(
        `UPDATE document_requests SET status = ?, resolved_at = ?, resolved_by = ?, seen_at = NULL
         WHERE ${stillOpen} AND ${audit.ifAudited.sql}`,
      )
      .bind(input.outcome, input.now, input.adminPrincipalId, ids, ...audit.ifAudited.params),
  ]);
  if (!audited(results)) {
    return 0;
  }
  const changes = (results as Array<{ meta?: { changes?: number } }>)[1]?.meta?.changes;
  if (typeof changes !== "number") {
    throw new Error("D1 batch result has no change count for the resolved requests");
  }
  return changes;
}
