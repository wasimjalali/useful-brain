import { BoundedIdError, parseBoundedId } from "../cf/bounded-id";
import { RUNNING_TURN_MAX_AGE_MS } from "../cf/turn-events";
import { besideFileQuotes } from "../answer/file-quotes";
import type { ChatFileAnswer } from "../contracts/chat-files";
import { sha256Hex } from "../ingest/digests";
import type { TokenUsage } from "../models/token-usage";
import { countStatement, hasRoom, QuestionLimitError, reachedLimit } from "./question-counts";
import { fileAnswersOf, fileAnswersStatement, loadFileAnswers, usableChatFile } from "./chat-files";
import {
  type CitedRetrievalResult,
  type StructuredGroundedAnswer,
  type TicketDetail,
  answerFromEvidence,
  buildInsufficientEvidenceAnswer,
  structuredAnswerToText,
} from "../answer/contract";

const MAX_HISTORY_TURNS = 6;
const MAX_HISTORY_CHARS = 6000;

/**
 * Row bound for the bounded history tail. Generous rather than exact:
 * failed/pending turn rows occupy the tail without contributing completed
 * turns, so no small constant can prove the trim target is reachable. When
 * the bound is not provably enough, the caller falls back to the full scan.
 */
const HISTORY_TAIL_ROWS = MAX_HISTORY_TURNS * 4 + 12;

export type StoredHistoryTurn = { question: string; answer: string };

export type HistoryMessageRow = {
  id: string;
  role: string;
  content: string;
  status: string;
  parent_user_message_id: string | null;
};

export function pairCompletedHistoryTurns(rows: HistoryMessageRow[]): StoredHistoryTurn[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const reservedParentIds = new Set(
    rows
      .filter((row) => row.role === "assistant" && row.parent_user_message_id)
      .map((row) => row.parent_user_message_id as string),
  );
  const usedUserIds = new Set<string>();
  const pendingUsers: HistoryMessageRow[] = [];
  const turns: StoredHistoryTurn[] = [];
  for (const row of rows) {
    if (row.role === "user") {
      pendingUsers.push(row);
      continue;
    }
    if (row.role !== "assistant" || row.status !== "completed") {
      continue;
    }
    if (row.parent_user_message_id) {
      const parent = byId.get(row.parent_user_message_id);
      if (!parent || parent.role !== "user" || usedUserIds.has(parent.id)) {
        continue;
      }
      usedUserIds.add(parent.id);
      turns.push({ question: parent.content, answer: row.content });
      continue;
    }
    while (
      pendingUsers.length > 0 &&
      (usedUserIds.has(pendingUsers[0].id) || reservedParentIds.has(pendingUsers[0].id))
    ) {
      pendingUsers.shift();
    }
    const user = pendingUsers.shift();
    if (!user) {
      continue;
    }
    usedUserIds.add(user.id);
    turns.push({ question: user.content, answer: row.content });
  }
  return turns;
}

type OperationsStatement = {
  bind(...values: unknown[]): OperationsStatement;
  run(): Promise<{ meta?: { changes?: number } }>;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
};

export type OperationsDatabase = {
  prepare(query: string): OperationsStatement;
  batch(statements: OperationsStatement[]): Promise<unknown>;
};

export type ConversationAnswerType =
  | "grounded"
  | "insufficient_evidence"
  | "unavailable"
  | "must_retrieve"
  | "invalid_citation";

export type CompleteTurnInput = {
  /** Host-set when the run ended with a recorded pending approval. */
  actionNote?: boolean;
  /** The host's own sum under the cited paragraphs. */
  workedOut?: StructuredGroundedAnswer["paragraphs"][number];
  /** Host-set when the run found only part of what was asked. */
  missingPart?: boolean;
  /** Host-set when a ticket was asked for and these details are missing. */
  ticketDetails?: TicketDetail[];
  /** The person's own file this was asked with, and its words the answer shows. */
  file?: { id: string; quotes: string[] };
  /** The one document the question was about, the only one searched. */
  scopeDocumentId?: string;
  ownerPrincipalId: string;
  requestId: string;
  rawModelJson: string;
  evidence: CitedRetrievalResult[];
  answerModel: string;
  embeddingModel: string;
  embeddingDimensions: number;
  promptVersion: string;
  retrievalConfigVersion: string;
  corpusGenerationId: string;
  /**
   * Turn metrics. Stored on the assistant message in the same guarded update
   * and deliberately left out of the completion digest, so an idempotent
   * replay of a completed turn is unchanged by them.
   */
  latencyMs?: number;
  passagesRetrieved?: number;
  /** Tokens the turn's chat calls spent, same rules as the metrics above. Null figures stay NULL. */
  tokenUsage?: TokenUsage;
  now: number;
};

function metricOrNull(value: number | undefined): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

export type ReplayedTurn = {
  conversationId: string;
  assistantMessageId: string;
  question: string;
  answer: string;
  answerModel: string;
  structuredAnswer: StructuredGroundedAnswer;
  retrieval: {
    embeddingModel: string;
    embeddingDimensions: number;
    results: CitedRetrievalResult[];
  };
  promptVersion: string | null;
  retrievalConfigVersion: string | null;
  corpusGenerationId: string | null;
  /** What the person's own file said. Absent for a question without one. */
  file?: ChatFileAnswer;
};

export class ConversationStoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConversationStoreError";
  }
}

export async function loadOwnedTurnHandleByRequestId(
  db: OperationsDatabase,
  requestIdInput: string,
  ownerPrincipalIdInput: string,
): Promise<{
  conversationId: string;
  runId: string;
  status: "pending" | "completed" | "failed";
} | null> {
  const requestId = parseBoundedId(requestIdInput, "request id");
  const ownerPrincipalId = parseBoundedId(ownerPrincipalIdInput, "principal id");
  const row = await db
    .prepare(
      `SELECT m.conversation_id, m.id, m.status
       FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
       WHERE m.request_id = ? AND m.role = 'assistant' AND c.owner_principal_id = ?`,
    )
    .bind(requestId, ownerPrincipalId)
    .first<{ conversation_id: string; id: string; status: string }>();
  if (!row || !["pending", "completed", "failed"].includes(row.status)) {
    return null;
  }
  return {
    conversationId: row.conversation_id,
    runId: row.id,
    status: row.status as "pending" | "completed" | "failed",
  };
}

/** The code stored on a turn refused because another answer was running in its chat. */
export const REFUSED_AS_BUSY = "RATE_LIMITED";

/**
 * What's running in a chat: its newest assistant message, when that's pending and at most RUNNING_TURN_MAX_AGE_MS old.
 * A question refused as busy ran nothing, so it doesn't count. Any other pending message belongs to a run that died,
 * and reads as failed. This is that rule as a subquery; it binds the oldest `created_at` still running.
 */
export function runningMessageSql(column: "id" | "request_id", conversationId: string): string {
  return `(SELECT CASE WHEN m.status = 'pending' AND m.created_at >= ? THEN m.${column} END
           FROM messages m
           WHERE m.conversation_id = ${conversationId} AND m.role = 'assistant' AND m.error_code IS NOT '${REFUSED_AS_BUSY}'
           ORDER BY m.created_at DESC, m.id DESC LIMIT 1)`;
}

/**
 * Progress ownership lookup for the turns progress endpoint. Resolves the
 * turn through the request id claim joined to the owning conversation, so a
 * request id belonging to another principal is indistinguishable from an
 * unknown one. A claim whose assistant message is not materialized yet reads
 * as still pending, one whose run died as failed; an unrecognized stored status fails closed.
 */
export async function loadOwnedTurnProgressByRequestId(
  db: OperationsDatabase,
  requestIdInput: string,
  ownerPrincipalIdInput: string,
): Promise<{
  conversationId: string;
  runId: string;
  status: "pending" | "completed" | "failed";
  errorCode: string | null;
} | null> {
  const requestId = parseBoundedId(requestIdInput, "request id");
  const ownerPrincipalId = parseBoundedId(ownerPrincipalIdInput, "principal id");
  const row = await db
    .prepare(
      `SELECT cl.conversation_id, cl.assistant_message_id, a.error_code,
              CASE WHEN a.status = 'pending' AND a.id IS NOT ${runningMessageSql("id", "a.conversation_id")}
                   THEN 'failed' ELSE a.status END AS status
       FROM request_id_claims cl
       JOIN conversations c
         ON c.id = cl.conversation_id AND c.owner_principal_id = ?
       LEFT JOIN messages a
         ON a.id = cl.assistant_message_id AND a.role = 'assistant'
       WHERE cl.request_id = ? AND cl.owner_principal_id = ?`,
    )
    .bind(Date.now() - RUNNING_TURN_MAX_AGE_MS, ownerPrincipalId, requestId, ownerPrincipalId)
    .first<{
      conversation_id: string;
      assistant_message_id: string;
      status: string | null;
      error_code: string | null;
    }>();
  if (!row) {
    return null;
  }
  if (row.status !== null && !["pending", "completed", "failed"].includes(row.status)) {
    return null;
  }
  return {
    conversationId: row.conversation_id,
    runId: row.assistant_message_id,
    status: (row.status ?? "pending") as "pending" | "completed" | "failed",
    errorCode: row.error_code,
  };
}

export function deriveServerConversationTitle(question: string) {
  const normalized = question.trim().replace(/\s+/g, " ");
  if (!normalized) {
    return "New chat";
  }
  return normalized.length > 60 ? `${normalized.slice(0, 59)}…` : normalized;
}

export function trimStoredHistory(
  history: StoredHistoryTurn[],
  maxTurns = MAX_HISTORY_TURNS,
  maxChars = MAX_HISTORY_CHARS,
) {
  const recent = history.slice(-maxTurns);
  const result: StoredHistoryTurn[] = [];
  let chars = 0;
  for (let index = recent.length - 1; index >= 0; index -= 1) {
    const turn = recent[index];
    const size = turn.question.length + turn.answer.length;
    if (result.length > 0 && chars + size > maxChars) {
      break;
    }
    result.unshift(turn);
    chars += size;
  }
  return result;
}

/**
 * True when the bounded tail provably reached the trim target: a saturated
 * turn count or a hard char stop means older completions cannot change the
 * trimmed result, because both trim rules keep the newest turns first.
 * Saturation requires every assistant in the tail to carry a parent id:
 * legacy NULL-parent assistants pair positionally against pending users
 * that may lie below the tail, so a tail containing one is never provably
 * equivalent to the full scan.
 */
function boundedTurnSaturated(
  bounded: StoredHistoryTurn[],
  tailRows: Array<HistoryMessageRow & { created_at: number }>,
): boolean {
  if (tailRows.length === 0) {
    return false;
  }
  if (tailRows.some((row) => row.role === "assistant" && !row.parent_user_message_id)) {
    return false;
  }
  if (bounded.length >= MAX_HISTORY_TURNS) {
    return true;
  }
  let chars = 0;
  for (const turn of bounded) {
    chars += turn.question.length + turn.answer.length;
  }
  return chars >= MAX_HISTORY_CHARS;
}

export function newBoundedId(prefix: string): string {
  return parseBoundedId(`${prefix}-${crypto.randomUUID()}`, prefix);
}

type MessageRow = {
  id: string;
  conversation_id: string;
  request_id: string | null;
  parent_user_message_id: string | null;
  role: "user" | "assistant";
  content: string;
  status: "pending" | "completed" | "failed";
  answer_type: ConversationAnswerType | null;
  answer_model: string | null;
  embedding_model: string | null;
  embedding_dimensions: number | null;
  structured_paragraphs_json: string | null;
  prompt_version: string | null;
  retrieval_config_version: string | null;
  corpus_generation_id: string | null;
  created_at: number;
};

type EvidenceRow = {
  rank: number;
  score: number;
  chunk_id: string;
  source: string;
  section: string;
  text: string;
  token_estimate: number;
  citation_label: string;
  document_id: string | null;
  vector_score: number | null;
  keyword_score: number | null;
  fused_score: number | null;
  rerank_score: number | null;
};

function isUniqueConstraintError(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error);
  return /UNIQUE constraint failed/i.test(text);
}

type RequestIdClaim = {
  request_id: string;
  conversation_id: string;
  user_message_id: string;
  assistant_message_id: string;
  owner_principal_id: string;
  payload_digest: string | null;
};

/**
 * Binds the request id to the question and, when the turn is scoped, to the
 * document scope, and when it repeats an earlier question, to that question's
 * place in the chat: replaying a request id with a different scope must not
 * return the stored answer produced under the first one. An unscoped request
 * keeps the plain question digest, which is also what claims written before
 * scoping existed hold. A question with the person's own file is bound to that
 * file in the same way.
 */
async function requestPayloadDigest(
  question: string,
  scopeDocumentId?: string,
  repeatOfUserMessageId?: string,
  chatFileId?: string,
): Promise<string> {
  // Length-prefixed fields behind a leading NUL, which /turns rejects in a
  // question, so no plain question can produce the same preimage.
  const scoped =
    scopeDocumentId === undefined
      ? question
      : `\u0000scope1\u0000${question.length}:${question}\u0000${scopeDocumentId.length}:${scopeDocumentId}`;
  const asked = chatFileId === undefined ? scoped : `\u0000file1\u0000${chatFileId.length}:${chatFileId}\u0000${scoped}`;
  return sha256Hex(
    repeatOfUserMessageId === undefined
      ? asked
      : `\u0000repeat1\u0000${repeatOfUserMessageId.length}:${repeatOfUserMessageId}\u0000${asked}`,
  );
}

async function loadRequestIdClaim(
  db: OperationsDatabase,
  requestId: string,
): Promise<RequestIdClaim | null> {
  return db
    .prepare(
      `SELECT request_id, conversation_id, user_message_id, assistant_message_id,
              owner_principal_id, payload_digest
       FROM request_id_claims WHERE request_id = ?`,
    )
    .bind(requestId)
    .first<RequestIdClaim>();
}

async function resolveStoredPayloadDigest(
  db: OperationsDatabase,
  claim: RequestIdClaim | null,
  assistantMessageId: string,
): Promise<string | null> {
  if (claim?.payload_digest) {
    return claim.payload_digest;
  }
  const userId =
    claim?.user_message_id ??
    (
      await db
        .prepare(`SELECT parent_user_message_id FROM messages WHERE id = ?`)
        .bind(assistantMessageId)
        .first<{ parent_user_message_id: string | null }>()
    )?.parent_user_message_id;
  if (!userId) {
    return null;
  }
  const user = await db
    .prepare(`SELECT content FROM messages WHERE id = ? AND role = 'user'`)
    .bind(userId)
    .first<{ content: string }>();
  if (!user) {
    return null;
  }
  return requestPayloadDigest(user.content);
}

async function assertReplayPayload(
  db: OperationsDatabase,
  input: {
    ownerPrincipalId: string;
    payloadDigest: string;
    conversationId?: string;
    claim: RequestIdClaim | null;
    assistantMessageId: string;
    replayConversationId: string;
  },
): Promise<void> {
  if (input.claim && input.claim.owner_principal_id !== input.ownerPrincipalId) {
    throw new ConversationStoreError("FORBIDDEN");
  }
  if (input.conversationId && input.conversationId !== input.replayConversationId) {
    throw new ConversationStoreError("request payload does not match the claimed request id");
  }
  const expectedDigest = await resolveStoredPayloadDigest(
    db,
    input.claim,
    input.assistantMessageId,
  );
  if (!expectedDigest || expectedDigest !== input.payloadDigest) {
    throw new ConversationStoreError("request payload does not match the claimed request id");
  }
}

async function materializeClaimedTurn(
  db: OperationsDatabase,
  claim: RequestIdClaim,
  input: { question: string; scopeDocumentId?: string; repeatOfUserMessageId?: string; now: number },
): Promise<void> {
  await db.batch([
    db
      .prepare(
        `INSERT INTO conversations (id, owner_principal_id, title, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO NOTHING`,
      )
      .bind(
        claim.conversation_id,
        claim.owner_principal_id,
        deriveServerConversationTitle(input.question),
        input.now,
        input.now,
      ),
    db
      .prepare(
        `INSERT INTO messages (id, conversation_id, request_id, parent_user_message_id, scope_document_id, role, content, status, created_at, updated_at)
         VALUES (?, ?, NULL, ?, ?, 'user', ?, 'completed', ?, ?)
         ON CONFLICT(id) DO NOTHING`,
      )
      .bind(
        claim.user_message_id,
        claim.conversation_id,
        input.repeatOfUserMessageId ?? null,
        input.scopeDocumentId ?? null,
        input.question,
        input.now,
        input.now,
      ),
    db
      .prepare(
        `INSERT INTO messages (id, conversation_id, request_id, parent_user_message_id, role, content, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'assistant', '', 'pending', ?, ?)
         ON CONFLICT(id) DO NOTHING`,
      )
      .bind(
        claim.assistant_message_id,
        claim.conversation_id,
        claim.request_id,
        claim.user_message_id,
        input.now + 1,
        input.now + 1,
      ),
    db
      .prepare(`UPDATE conversations SET updated_at = ? WHERE id = ?`)
      .bind(input.now, claim.conversation_id),
  ]);
}

export async function createPendingTurn(
  db: OperationsDatabase,
  input: {
    ownerPrincipalId: string;
    conversationId?: string;
    requestId: string;
    question: string;
    /**
     * Document scope of the turn; part of the replay binding of the request id. Stored on the new user message, so a
     * retry or a repeat of the question stays on that document.
     */
    scopeDocumentId?: string;
    /** Retry: answer this existing user message again instead of inserting a new one. */
    reuseUserMessageId?: string;
    /**
     * The earlier user message this question asks again. Stored as the new user message's own
     * parent_user_message_id, so a retry or a further repeat is read in the same place of the chat.
     */
    repeatOfUserMessageId?: string;
    /**
     * The person's own file this is asked with (decision 0028); part of the replay binding too. Stored on the user
     * message, and tied to the chat when this is its first question, all in the transaction that saves the question.
     * One that can't be used throws FILE_GONE, with nothing stored.
     */
    chatFileId?: string;
    /** The demo and local runs: no daily limit holds, and nothing is counted. */
    uncounted?: boolean;
    now: number;
  },
): Promise<{ conversationId: string; assistantMessageId: string; duplicate: boolean }> {
  const ownerPrincipalId = parseBoundedId(input.ownerPrincipalId, "principal id");
  const requestId = parseBoundedId(input.requestId, "request id");
  const payloadDigest = await requestPayloadDigest(
    input.question,
    input.scopeDocumentId,
    input.repeatOfUserMessageId,
    input.chatFileId,
  );
  const fresh = await tryCreateFreshTurn(db, { ...input, ownerPrincipalId, requestId, payloadDigest });
  if (fresh) {
    return { ...fresh, duplicate: false };
  }
  // The step-by-step path only replays a question with a file: a new one is saved with its file in one transaction, or not at all.
  if (input.chatFileId !== undefined && !(await loadRequestIdClaim(db, requestId))) {
    if (input.conversationId !== undefined) {
      await assertConversationOwner(db, input.conversationId, ownerPrincipalId);
    }
    await refuseOverLimit(db, { ...input, ownerPrincipalId });
    throw new ConversationStoreError("FILE_GONE");
  }
  return createPendingTurnByClaim(db, { ...input, ownerPrincipalId, requestId, payloadDigest });
}

async function refuseOverLimit(
  db: OperationsDatabase,
  { ownerPrincipalId, uncounted, now }: { ownerPrincipalId: string; uncounted?: boolean; now: number },
): Promise<void> {
  const limit = uncounted ? null : await reachedLimit(db, { principalId: ownerPrincipalId, now });
  if (limit) throw new QuestionLimitError(limit);
}

/** The value as a bounded id when it already is one exactly, else undefined. */
function exactBoundedId(value: string, label: string): string | undefined {
  try {
    return parseBoundedId(value, label) === value ? value : undefined;
  } catch (error) {
    if (error instanceof BoundedIdError) {
      return undefined;
    }
    throw error;
  }
}

/** Rows of one statement's result in a D1 batch. Fails loud on a shape D1 never returns. */
export function batchRows<T>(results: unknown, index: number): T[] {
  const rows = Array.isArray(results) ? (results[index] as { results?: unknown } | undefined)?.results : undefined;
  if (!Array.isArray(rows)) {
    throw new ConversationStoreError("batch result is missing its rows");
  }
  return rows as T[];
}

/**
 * The common case in one round trip: a request id nobody claimed yet. One batch (a
 * single D1 transaction) claims it, but only when no assistant message holds it yet and
 * the asker owns the conversation and the reused message and has questions left today;
 * materializes the turn only when that claim is this call's; reads the materialized turn
 * back; and counts the question, so a resent one counts once and a refused one never. Returns null
 * when anything else happened (the id was claimed or answered, a guard refused, or a
 * unique index fired and rolled the batch back): nothing of this call's was written
 * then, and the caller takes the full claim path, which decides from the stored state.
 * An id that is not already in its bounded form also goes the full path, so its
 * parsing and errors stay exactly as they were.
 */
async function tryCreateFreshTurn(
  db: OperationsDatabase,
  input: {
    ownerPrincipalId: string;
    conversationId?: string;
    requestId: string;
    question: string;
    scopeDocumentId?: string;
    reuseUserMessageId?: string;
    repeatOfUserMessageId?: string;
    chatFileId?: string;
    uncounted?: boolean;
    payloadDigest: string;
    now: number;
  },
): Promise<{ conversationId: string; assistantMessageId: string } | null> {
  const existingConversationId =
    input.conversationId === undefined ? undefined : exactBoundedId(input.conversationId, "conversation id");
  const reuseUserMessageId =
    input.reuseUserMessageId === undefined ? undefined : exactBoundedId(input.reuseUserMessageId, "message id");
  if (
    (input.conversationId !== undefined && !existingConversationId) ||
    (input.reuseUserMessageId !== undefined && !reuseUserMessageId)
  ) {
    return null;
  }
  const conversationId = existingConversationId ?? newBoundedId("c");
  const userId = reuseUserMessageId ?? newBoundedId("m");
  const assistantMessageId = newBoundedId("m");
  const claimIsOurs = `EXISTS (
    SELECT 1 FROM request_id_claims WHERE request_id = ? AND assistant_message_id = ?
  )`;
  const file =
    input.chatFileId === undefined
      ? null
      : usableChatFile({
          id: input.chatFileId,
          ownerId: input.ownerPrincipalId,
          conversationId,
          isNewChat: !existingConversationId,
          now: input.now,
        });
  const asked = { principalId: input.ownerPrincipalId, now: input.now };
  const room = input.uncounted ? null : hasRoom(asked);
  let results: unknown;
  try {
    results = await db.batch([
      db
        .prepare(
          `INSERT INTO request_id_claims (
             request_id, conversation_id, user_message_id, assistant_message_id,
             owner_principal_id, created_at, payload_digest
           ) SELECT ?, ?, ?, ?, ?, ?, ?
           WHERE NOT EXISTS (SELECT 1 FROM messages WHERE request_id = ? AND role = 'assistant')
             AND (? = 0 OR EXISTS (
               SELECT 1 FROM conversations WHERE id = ? AND owner_principal_id = ?
             ))
             AND (? = 0 OR EXISTS (
               SELECT 1 FROM messages WHERE id = ? AND role = 'user' AND conversation_id = ?
             ))${file ? ` AND ${file.sql}` : ""}${room ? ` AND ${room.sql}` : ""}
           ON CONFLICT(request_id) DO NOTHING`,
        )
        .bind(
          input.requestId,
          conversationId,
          userId,
          assistantMessageId,
          input.ownerPrincipalId,
          input.now,
          input.payloadDigest,
          input.requestId,
          existingConversationId ? 1 : 0,
          conversationId,
          input.ownerPrincipalId,
          reuseUserMessageId ? 1 : 0,
          userId,
          conversationId,
          ...(file ? file.values : []),
          ...(room ? room.values : []),
        ),
      db
        .prepare(
          `INSERT INTO conversations (id, owner_principal_id, title, created_at, updated_at)
           SELECT ?, ?, ?, ?, ? WHERE ${claimIsOurs}
           ON CONFLICT(id) DO NOTHING`,
        )
        .bind(
          conversationId,
          input.ownerPrincipalId,
          deriveServerConversationTitle(input.question),
          input.now,
          input.now,
          input.requestId,
          assistantMessageId,
        ),
      db
        .prepare(
          `INSERT INTO messages (id, conversation_id, request_id, parent_user_message_id, scope_document_id, role, content, status, created_at, updated_at)
           SELECT ?, ?, NULL, ?, ?, 'user', ?, 'completed', ?, ? WHERE ${claimIsOurs}
           ON CONFLICT(id) DO NOTHING`,
        )
        .bind(
          userId,
          conversationId,
          input.repeatOfUserMessageId ?? null,
          input.scopeDocumentId ?? null,
          input.question,
          input.now,
          input.now,
          input.requestId,
          assistantMessageId,
        ),
      db
        .prepare(
          `INSERT INTO messages (id, conversation_id, request_id, parent_user_message_id, role, content, status, created_at, updated_at)
           SELECT ?, ?, ?, ?, 'assistant', '', 'pending', ?, ? WHERE ${claimIsOurs}
           ON CONFLICT(id) DO NOTHING`,
        )
        .bind(
          assistantMessageId,
          conversationId,
          input.requestId,
          userId,
          input.now + 1,
          input.now + 1,
          input.requestId,
          assistantMessageId,
        ),
      db
        .prepare(`UPDATE conversations SET updated_at = ? WHERE id = ? AND ${claimIsOurs}`)
        .bind(input.now, conversationId, input.requestId, assistantMessageId),
      db
        .prepare(
          `SELECT m.id, m.conversation_id, c.owner_principal_id
           FROM messages m
           JOIN conversations c ON c.id = m.conversation_id
           WHERE m.request_id = ? AND m.role = 'assistant'`,
        )
        .bind(input.requestId),
      ...(file
        ? [
            db
              .prepare(`UPDATE messages SET chat_file_id = ? WHERE id = ? AND ${claimIsOurs}`)
              .bind(input.chatFileId, userId, input.requestId, assistantMessageId),
            db
              .prepare(`UPDATE chat_files SET conversation_id = ? WHERE id = ? AND conversation_id IS NULL AND ${claimIsOurs}`)
              .bind(conversationId, input.chatFileId, input.requestId, assistantMessageId),
          ]
        : []),
      ...(input.uncounted
        ? []
        : [countStatement(db, asked, { sql: claimIsOurs, values: [input.requestId, assistantMessageId] })]),
    ]);
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return null;
    }
    throw error;
  }
  const materialized = batchRows<{ id: string; conversation_id: string; owner_principal_id: string }>(results, 5)[0];
  if (
    !materialized ||
    materialized.id !== assistantMessageId ||
    materialized.conversation_id !== conversationId ||
    materialized.owner_principal_id !== input.ownerPrincipalId
  ) {
    return null;
  }
  return { conversationId, assistantMessageId };
}

/**
 * The full claim path: replays a request id that was already claimed or answered
 * (checking owner and payload), and claims a new one step by step.
 */
async function createPendingTurnByClaim(
  db: OperationsDatabase,
  input: {
    ownerPrincipalId: string;
    conversationId?: string;
    requestId: string;
    question: string;
    scopeDocumentId?: string;
    reuseUserMessageId?: string;
    repeatOfUserMessageId?: string;
    uncounted?: boolean;
    payloadDigest: string;
    now: number;
  },
): Promise<{ conversationId: string; assistantMessageId: string; duplicate: boolean }> {
  const { ownerPrincipalId, requestId, payloadDigest } = input;
  const duplicate = await db
    .prepare(
      `SELECT id, conversation_id, status FROM messages WHERE request_id = ? AND role = 'assistant'`,
    )
    .bind(requestId)
    .first<{ id: string; conversation_id: string; status: string }>();
  if (duplicate) {
    const claim = await loadRequestIdClaim(db, requestId);
    await assertReplayPayload(db, {
      ownerPrincipalId,
      payloadDigest,
      conversationId: input.conversationId,
      claim,
      assistantMessageId: duplicate.id,
      replayConversationId: duplicate.conversation_id,
    });
    await assertConversationOwner(db, duplicate.conversation_id, ownerPrincipalId);
    return {
      conversationId: duplicate.conversation_id,
      assistantMessageId: duplicate.id,
      duplicate: true,
    };
  }

  const existingClaim = await loadRequestIdClaim(db, requestId);
  if (existingClaim) {
    await assertReplayPayload(db, {
      ownerPrincipalId,
      payloadDigest,
      conversationId: input.conversationId,
      claim: existingClaim,
      assistantMessageId: existingClaim.assistant_message_id,
      replayConversationId: existingClaim.conversation_id,
    });
    try {
      await materializeClaimedTurn(db, existingClaim, input);
    } catch (error) {
      if (!isUniqueConstraintError(error)) {
        throw error;
      }
    }
    await assertConversationOwner(db, existingClaim.conversation_id, ownerPrincipalId);
    return {
      conversationId: existingClaim.conversation_id,
      assistantMessageId: existingClaim.assistant_message_id,
      duplicate: true,
    };
  }

  let conversationId: string;
  if (input.conversationId) {
    conversationId = parseBoundedId(input.conversationId, "conversation id");
    await assertConversationOwner(db, conversationId, ownerPrincipalId);
  } else {
    conversationId = newBoundedId("c");
  }
  let userId: string;
  if (input.reuseUserMessageId) {
    userId = parseBoundedId(input.reuseUserMessageId, "message id");
    const reusable = await db
      .prepare(
        `SELECT 1 AS ok FROM messages WHERE id = ? AND role = 'user' AND conversation_id = ?`,
      )
      .bind(userId, conversationId)
      .first<{ ok: number }>();
    if (!reusable) {
      throw new ConversationStoreError("FORBIDDEN");
    }
  } else {
    userId = newBoundedId("m");
  }
  const assistantMessageId = newBoundedId("m");
  const asked = { principalId: ownerPrincipalId, now: input.now };
  const room = input.uncounted ? { sql: "1", values: [] } : hasRoom(asked);
  // Claimed and counted in one transaction, as in tryCreateFreshTurn.
  await db.batch([
    db
      .prepare(
        `INSERT INTO request_id_claims (
           request_id, conversation_id, user_message_id, assistant_message_id,
           owner_principal_id, created_at, payload_digest
         ) SELECT ?, ?, ?, ?, ?, ?, ? WHERE ${room.sql}
         ON CONFLICT(request_id) DO NOTHING`,
      )
      .bind(
        requestId,
        conversationId,
        userId,
        assistantMessageId,
        ownerPrincipalId,
        input.now,
        payloadDigest,
        ...room.values,
      ),
    ...(input.uncounted
      ? []
      : [
          countStatement(db, asked, {
            sql: `EXISTS (SELECT 1 FROM request_id_claims WHERE request_id = ? AND assistant_message_id = ?)`,
            values: [requestId, assistantMessageId],
          }),
        ]),
  ]);
  const winner = await loadRequestIdClaim(db, requestId);
  if (!winner) {
    await refuseOverLimit(db, { ...input, ownerPrincipalId });
    throw new ConversationStoreError("request id claim is missing");
  }
  await assertReplayPayload(db, {
    ownerPrincipalId,
    payloadDigest,
    conversationId: input.conversationId,
    claim: winner,
    assistantMessageId: winner.assistant_message_id,
    replayConversationId: winner.conversation_id,
  });
  try {
    await materializeClaimedTurn(db, winner, input);
  } catch (error) {
    if (!isUniqueConstraintError(error)) {
      throw error;
    }
  }
  const materialized = await db
    .prepare(`SELECT id, conversation_id FROM messages WHERE request_id = ? AND role = 'assistant'`)
    .bind(requestId)
    .first<{ id: string; conversation_id: string }>();
  if (materialized) {
    await assertConversationOwner(db, materialized.conversation_id, ownerPrincipalId);
    return {
      conversationId: materialized.conversation_id,
      assistantMessageId: materialized.id,
      duplicate: materialized.id !== assistantMessageId,
    };
  }
  await assertConversationOwner(db, winner.conversation_id, ownerPrincipalId);
  return {
    conversationId: winner.conversation_id,
    assistantMessageId: winner.assistant_message_id,
    duplicate: winner.assistant_message_id !== assistantMessageId,
  };
}

/**
 * Completes a pending turn in one round trip. One batch (a single D1 transaction)
 * claims the completion, then writes the conversation time, the evidence snapshot and
 * the answer, each only while the turn is still pending, owned by the asker and its
 * completion claim holds this call's token, and then reads the stored turn back. A
 * turn that is already completed (by this call or any other) replays as stored; a
 * pending turn whose completion another writer claimed, or a turn that is not pending,
 * is refused.
 */
export async function completeTurn(
  db: OperationsDatabase,
  input: CompleteTurnInput & { assistantMessageId: string },
): Promise<ReplayedTurn> {
  const assistantMessageId = parseBoundedId(input.assistantMessageId, "message id");
  const ownerPrincipalId = parseBoundedId(input.ownerPrincipalId, "principal id");

  const oneDocument = input.scopeDocumentId !== undefined;
  const company = answerFromEvidence(input.rawModelJson, input.evidence, {
    workedOut: input.workedOut,
    actionNote: input.actionNote,
    missingPart: input.missingPart,
    oneDocument,
    ticketDetails: input.ticketDetails,
  });
  const quotes = input.file?.quotes ?? [];
  const structured = besideFileQuotes(company, quotes, oneDocument);
  const content = structuredAnswerToText(structured);
  const completionDigest = await sha256Hex(
    JSON.stringify({
      assistantMessageId,
      ownerPrincipalId: input.ownerPrincipalId,
      content,
      structured,
      evidence: input.evidence,
      answerModel: input.answerModel,
      embeddingModel: input.embeddingModel,
      embeddingDimensions: input.embeddingDimensions,
      promptVersion: input.promptVersion,
      retrievalConfigVersion: input.retrievalConfigVersion,
      corpusGenerationId: input.corpusGenerationId,
      ...(input.file ? { file: input.file } : {}),
    }),
  );
  const completionToken = parseBoundedId(
    `completion-${completionDigest.slice(0, 48)}`,
    "completion token",
  );
  // True while the turn is pending, the asker owns it and its completion claim holds
  // this call's token. Every write below runs only then, and the answer update, which
  // ends the pending state, runs last.
  const completionIsOurs = `EXISTS (
    SELECT 1 FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    JOIN turn_completion_claims k ON k.message_id = m.id
    WHERE m.id = ? AND m.status = 'pending' AND c.owner_principal_id = ? AND k.completion_token = ?
  )`;
  const ours = [assistantMessageId, ownerPrincipalId, completionToken];
  const statements: OperationsStatement[] = [
    db
      .prepare(
        `INSERT INTO turn_completion_claims (message_id, completion_token, created_at)
         SELECT m.id, ?, ?
         FROM messages m
         JOIN conversations c ON c.id = m.conversation_id
         WHERE m.id = ? AND m.status = 'pending' AND c.owner_principal_id = ?
         ON CONFLICT(message_id) DO NOTHING`,
      )
      .bind(completionToken, input.now, assistantMessageId, ownerPrincipalId),
    db
      .prepare(
        `UPDATE conversations SET updated_at = ?
         WHERE id = (SELECT conversation_id FROM messages WHERE id = ?) AND ${completionIsOurs}`,
      )
      .bind(input.now, assistantMessageId, ...ours),
  ];
  for (const item of input.evidence) {
    statements.push(
      db
        .prepare(
          `INSERT INTO evidence_snapshots (
             message_id, rank, score, chunk_id, source, section, text, token_estimate,
             citation_label, document_id, generation_id, vector_score, keyword_score,
             fused_score, rerank_score
           ) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
           WHERE ${completionIsOurs}
           ON CONFLICT(message_id, rank) DO NOTHING`,
        )
        .bind(
          assistantMessageId,
          item.rank,
          item.score,
          item.chunkId,
          item.source,
          item.section,
          item.text,
          item.tokenEstimate,
          item.citationLabel,
          item.documentId ?? null,
          input.corpusGenerationId,
          item.vectorScore ?? null,
          item.keywordScore ?? null,
          item.fusedScore ?? null,
          item.rerankScore ?? null,
          ...ours,
        ),
    );
  }
  // In a table of their own (decision 0028). None are kept of a file that was removed while this was written.
  quotes.forEach((text, position) => {
    statements.push(
      db
        .prepare(
          `INSERT INTO chat_file_quotes (message_id, position, chat_file_id, text)
           SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM chat_files WHERE id = ?) AND ${completionIsOurs}
           ON CONFLICT(message_id, position) DO NOTHING`,
        )
        .bind(assistantMessageId, position, input.file!.id, text, input.file!.id, ...ours),
    );
  });
  statements.push(
    db
      .prepare(
        `UPDATE messages
         SET content = ?, status = 'completed', answer_type = ?, answer_model = ?,
             embedding_model = ?, embedding_dimensions = ?, structured_paragraphs_json = ?,
             prompt_version = ?, retrieval_config_version = ?, corpus_generation_id = ?,
             completion_token = ?, latency_ms = ?, passages_retrieved = ?,
             input_tokens = ?, output_tokens = ?, cached_tokens = ?, reasoning_tokens = ?, cost_usd = ?,
             updated_at = ?
         WHERE id = ? AND status = 'pending'
           AND conversation_id IN (
             SELECT id FROM conversations WHERE owner_principal_id = ?
           )
           AND EXISTS (
             SELECT 1 FROM turn_completion_claims
             WHERE message_id = ? AND completion_token = ?
           )`,
      )
      .bind(
        content,
        structured.answerType,
        input.answerModel,
        input.embeddingModel,
        input.embeddingDimensions,
        JSON.stringify(structured.paragraphs),
        input.promptVersion,
        input.retrievalConfigVersion,
        input.corpusGenerationId,
        completionToken,
        metricOrNull(input.latencyMs),
        metricOrNull(input.passagesRetrieved),
        metricOrNull(input.tokenUsage?.inputTokens ?? undefined),
        metricOrNull(input.tokenUsage?.outputTokens ?? undefined),
        metricOrNull(input.tokenUsage?.cachedTokens ?? undefined),
        metricOrNull(input.tokenUsage?.reasoningTokens ?? undefined),
        input.tokenUsage?.costUsd ?? null,
        input.now,
        assistantMessageId,
        ownerPrincipalId,
        assistantMessageId,
        completionToken,
      ),
  );
  const reads = [
    ...replayStatements(db, assistantMessageId, ownerPrincipalId),
    ...(input.file ? [fileAnswersStatement(db, { messageIds: [assistantMessageId], ownerId: ownerPrincipalId, now: input.now })] : []),
  ];
  const results = await db.batch([...statements, ...reads]);
  const [message] = batchRows<MessageRow>(results, statements.length);
  if (message?.role === "assistant" && message.status === "completed") {
    if (!message.parent_user_message_id) {
      // A turn stored before parent ids existed finds its question by time.
      const legacy = await loadReplay(db, assistantMessageId, ownerPrincipalId);
      if (!legacy) {
        throw new ConversationStoreError("completed turn could not be replayed");
      }
      return legacy;
    }
    return {
      ...buildReplay(
        message,
        batchRows<{ role: string; content: string }>(results, statements.length + 1)[0],
        batchRows<EvidenceRow>(results, statements.length + 2),
      ),
      ...(input.file ? { file: fileAnswersOf(batchRows(results, statements.length + 3)).get(assistantMessageId) } : {}),
    };
  }
  if (message?.role === "assistant" && message.status === "pending") {
    throw new ConversationStoreError("assistant completion is owned by another writer");
  }
  throw new ConversationStoreError("assistant turn is not pending");
}

/** The model a failed or stopped turn called, and what its calls reported. */
type ModelRun = { answerModel: string; tokenUsage: TokenUsage };

export async function failTurn(
  db: OperationsDatabase,
  input: {
    assistantMessageId: string;
    ownerPrincipalId: string;
    errorCode: string;
    now: number;
    /** Given only when the turn called a model: its tokens were spent even though it failed. */
    modelRun?: ModelRun;
  },
): Promise<void> {
  const result = await db
    .prepare(
      `UPDATE messages SET status = 'failed', error_code = ?, answer_model = ?,
         input_tokens = ?, output_tokens = ?, cached_tokens = ?, reasoning_tokens = ?, cost_usd = ?,
         updated_at = ?
       WHERE id = ? AND status = 'pending'
         AND conversation_id IN (
           SELECT id FROM conversations WHERE owner_principal_id = ?
         )`,
    )
    .bind(
      input.errorCode,
      input.modelRun?.answerModel ?? null,
      metricOrNull(input.modelRun?.tokenUsage.inputTokens ?? undefined),
      metricOrNull(input.modelRun?.tokenUsage.outputTokens ?? undefined),
      metricOrNull(input.modelRun?.tokenUsage.cachedTokens ?? undefined),
      metricOrNull(input.modelRun?.tokenUsage.reasoningTokens ?? undefined),
      input.modelRun?.tokenUsage.costUsd ?? null,
      input.now,
      parseBoundedId(input.assistantMessageId, "message id"),
      parseBoundedId(input.ownerPrincipalId, "principal id"),
    )
    .run();
  if ((result.meta?.changes ?? 0) !== 1) {
    throw new ConversationStoreError("FORBIDDEN");
  }
}

/**
 * Adds the tokens of a turn that Stop already marked failed, which its own `failTurn` can no longer write to.
 * It touches nothing else, and only once: a turn with a model has its usage. Any other turn is left as it is.
 */
export async function recordStoppedTurnUsage(
  db: OperationsDatabase,
  input: { assistantMessageId: string; ownerPrincipalId: string; modelRun: ModelRun },
): Promise<void> {
  const { answerModel, tokenUsage } = input.modelRun;
  await db
    .prepare(
      `UPDATE messages SET answer_model = ?,
         input_tokens = ?, output_tokens = ?, cached_tokens = ?, reasoning_tokens = ?, cost_usd = ?
       WHERE id = ? AND role = 'assistant' AND status = 'failed' AND error_code = 'CANCELLED'
         AND answer_model IS NULL
         AND conversation_id IN (
           SELECT id FROM conversations WHERE owner_principal_id = ?
         )`,
    )
    .bind(
      answerModel,
      metricOrNull(tokenUsage.inputTokens ?? undefined),
      metricOrNull(tokenUsage.outputTokens ?? undefined),
      metricOrNull(tokenUsage.cachedTokens ?? undefined),
      metricOrNull(tokenUsage.reasoningTokens ?? undefined),
      tokenUsage.costUsd,
      parseBoundedId(input.assistantMessageId, "message id"),
      parseBoundedId(input.ownerPrincipalId, "principal id"),
    )
    .run();
}

const REPLAY_MESSAGE_SQL = `SELECT m.id, m.conversation_id, m.request_id, m.parent_user_message_id, m.role, m.content, m.status, m.answer_type,
              m.answer_model, m.embedding_model, m.embedding_dimensions, m.structured_paragraphs_json,
              m.prompt_version, m.retrieval_config_version, m.corpus_generation_id, m.created_at
       FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
       WHERE m.id = ? AND c.owner_principal_id = ?`;

const REPLAY_EVIDENCE_SQL = `SELECT rank, score, chunk_id, source, section, text, token_estimate, citation_label, document_id,
              vector_score, keyword_score, fused_score, rerank_score
       FROM evidence_snapshots WHERE message_id = ? ORDER BY rank ASC`;

/**
 * A turn's replay reads as independent statements for a batch: the owned message, its
 * parent question (by parent id) and its evidence snapshot. The question read finds
 * nothing for a turn stored before parent ids existed; loadReplay covers that case.
 */
function replayStatements(
  db: OperationsDatabase,
  assistantMessageId: string,
  ownerPrincipalId: string,
): OperationsStatement[] {
  return [
    db.prepare(REPLAY_MESSAGE_SQL).bind(assistantMessageId, ownerPrincipalId),
    db
      .prepare(
        `SELECT u.role, u.content FROM messages a
         JOIN conversations c ON c.id = a.conversation_id AND c.owner_principal_id = ?
         JOIN messages u
           ON u.id = a.parent_user_message_id AND u.conversation_id = a.conversation_id AND u.role = 'user'
         WHERE a.id = ?`,
      )
      .bind(ownerPrincipalId, assistantMessageId),
    db.prepare(REPLAY_EVIDENCE_SQL).bind(assistantMessageId),
  ];
}

export async function loadReplay(
  db: OperationsDatabase,
  assistantMessageId: string,
  ownerPrincipalId: string,
): Promise<ReplayedTurn | null> {
  const message = await db
    .prepare(REPLAY_MESSAGE_SQL)
    .bind(
      parseBoundedId(assistantMessageId, "message id"),
      parseBoundedId(ownerPrincipalId, "principal id"),
    )
    .first<MessageRow>();
  if (!message || message.role !== "assistant" || message.status !== "completed") {
    return null;
  }

  const prior = message.parent_user_message_id
    ? await db
        .prepare(
          `SELECT role, content, chat_file_id FROM messages
           WHERE id = ? AND conversation_id = ? AND role = 'user'`,
        )
        .bind(message.parent_user_message_id, message.conversation_id)
        .first<{ role: string; content: string; chat_file_id?: string | null }>()
    : await db
        .prepare(
          `SELECT role, content FROM messages
           WHERE conversation_id = ? AND created_at < ?
           ORDER BY created_at DESC, id DESC LIMIT 1`,
        )
        .bind(message.conversation_id, message.created_at)
        .first<{ role: string; content: string; chat_file_id?: string | null }>();

  const evidence = await db.prepare(REPLAY_EVIDENCE_SQL).bind(message.id).all<EvidenceRow>();
  const file = prior?.chat_file_id
    ? (await loadFileAnswers(db, { messageIds: [message.id], ownerId: ownerPrincipalId, now: Date.now() })).get(message.id)
    : undefined;
  return { ...buildReplay(message, prior ?? undefined, evidence.results), ...(file ? { file } : {}) };
}

function buildReplay(
  message: MessageRow,
  prior: { role: string; content: string } | undefined,
  evidence: EvidenceRow[],
): ReplayedTurn {
  if (!prior || prior.role !== "user") {
    throw new ConversationStoreError("assistant turn is missing its question");
  }

  let paragraphs: StructuredGroundedAnswer["paragraphs"] = [];
  if (message.structured_paragraphs_json) {
    try {
      const parsed: unknown = JSON.parse(message.structured_paragraphs_json);
      if (Array.isArray(parsed)) {
        paragraphs = parsed as StructuredGroundedAnswer["paragraphs"];
      }
    } catch {
      paragraphs = [];
    }
  }

  return {
    conversationId: message.conversation_id,
    assistantMessageId: message.id,
    question: prior.content,
    answer: message.content,
    answerModel: message.answer_model ?? "unknown",
    structuredAnswer: {
      answerType:
        message.answer_type === "grounded" ? "grounded" : "insufficient_evidence",
      paragraphs:
        paragraphs.length > 0
          ? paragraphs
          : buildInsufficientEvidenceAnswer().paragraphs,
    },
    retrieval: {
      embeddingModel: message.embedding_model ?? "unknown",
      embeddingDimensions: message.embedding_dimensions ?? 0,
      results: evidence.map((item) => ({
        rank: item.rank,
        score: item.score,
        chunkId: item.chunk_id,
        source: item.source,
        section: item.section,
        text: item.text,
        tokenEstimate: item.token_estimate,
        citationLabel: item.citation_label,
        documentId: item.document_id,
        vectorScore: item.vector_score,
        keywordScore: item.keyword_score,
        fusedScore: item.fused_score,
        rerankScore: item.rerank_score,
      })),
    },
    promptVersion: message.prompt_version,
    retrievalConfigVersion: message.retrieval_config_version,
    corpusGenerationId: message.corpus_generation_id,
  };
}

/**
 * The history of a question asked again or retried: the turns whose question stands before `userMessageId`, in the order
 * they were asked (as the chat shows them), however late an answer came. One scan of the chat, trimmed like any other.
 */
async function loadHistoryBefore(
  db: OperationsDatabase,
  conversationId: string,
  ownerPrincipalId: string,
  userMessageId: string,
): Promise<StoredHistoryTurn[]> {
  const results = await db.batch([
    db.prepare(`SELECT owner_principal_id FROM conversations WHERE id = ?`).bind(conversationId),
    db
      .prepare(
        `SELECT m.id, m.role, m.content, m.status, m.parent_user_message_id
         FROM messages m
         JOIN messages before ON before.id = ? AND before.conversation_id = m.conversation_id
         LEFT JOIN messages q ON q.id = m.parent_user_message_id AND m.role = 'assistant'
         WHERE m.conversation_id = ?
           AND (COALESCE(q.created_at, m.created_at), COALESCE(q.id, m.id)) < (before.created_at, before.id)
         ORDER BY COALESCE(q.created_at, m.created_at), COALESCE(q.id, m.id), m.created_at, m.id`,
      )
      .bind(userMessageId, conversationId),
  ]);
  const owner = batchRows<{ owner_principal_id: string }>(results, 0)[0];
  if (!owner || owner.owner_principal_id !== ownerPrincipalId) {
    throw new ConversationStoreError("FORBIDDEN");
  }
  return trimStoredHistory(pairCompletedHistoryTurns(batchRows<HistoryMessageRow>(results, 1)));
}

export async function loadBoundedHistory(
  db: OperationsDatabase,
  conversationIdInput: string,
  ownerPrincipalIdInput: string,
  /** Read the turns before this user message instead of the newest ones. */
  beforeUserMessageId?: string,
): Promise<StoredHistoryTurn[]> {
  const conversationId = parseBoundedId(conversationIdInput, "conversation id");
  const ownerPrincipalId = parseBoundedId(ownerPrincipalIdInput, "principal id");
  if (beforeUserMessageId !== undefined) {
    return loadHistoryBefore(db, conversationId, ownerPrincipalId, parseBoundedId(beforeUserMessageId, "message id"));
  }
  // Fetch a bounded tail from the end. The trim keeps at most
  // MAX_HISTORY_TURNS completed turns, so scanning the newest
  // HISTORY_TAIL_ROWS rows backwards and falling back to the full scan when
  // the bound may have hidden older completions reproduces the
  // full-conversation result: turns are completed user+assistant pairs, but
  // failed/pending turns occupy tail rows without contributing usable turns,
  // so a row-count bound alone cannot prove the trim target is met. The
  // owner check rides in the same batch; no row is used unless it passes.
  const results = await db.batch([
    db.prepare(`SELECT owner_principal_id FROM conversations WHERE id = ?`).bind(conversationId),
    db
      .prepare(
        `SELECT id, role, content, status, parent_user_message_id, created_at FROM (
           SELECT id, role, content, status, parent_user_message_id, created_at
           FROM messages
           WHERE conversation_id = ?
           ORDER BY created_at DESC, id DESC
           LIMIT ?
         ) ORDER BY created_at ASC, id ASC`,
      )
      .bind(conversationId, HISTORY_TAIL_ROWS),
  ]);
  const owner = batchRows<{ owner_principal_id: string }>(results, 0)[0];
  if (!owner || owner.owner_principal_id !== ownerPrincipalId) {
    throw new ConversationStoreError("FORBIDDEN");
  }
  const tailRows = batchRows<HistoryMessageRow & { created_at: number }>(results, 1);
  const bounded = trimStoredHistory(pairCompletedHistoryTurns(tailRows));
  if (tailRows.length < HISTORY_TAIL_ROWS || boundedTurnSaturated(bounded, tailRows)) {
    return bounded;
  }
  // The tail held mostly failed/pending rows, so older completed turns may
  // exist beyond the bound. One full ordered scan is the rare fallback.
  const fullRows = await db
    .prepare(
      `SELECT id, role, content, status, parent_user_message_id FROM messages
       WHERE conversation_id = ? ORDER BY created_at ASC, id ASC`,
    )
    .bind(conversationId)
    .all<HistoryMessageRow>();
  return trimStoredHistory(pairCompletedHistoryTurns(fullRows.results));
}

/**
 * Whether the turn being answered is its conversation's first question: the
 * conversation holds exactly one user message, the turn's own (a retry
 * reuses it). Read from the stored conversation, not from model history,
 * which is empty for an assumed principal's turn and for a follow-up whose
 * earlier turns all failed. Call it with the turn's pending row stored.
 */
export async function isFirstQuestion(
  db: OperationsDatabase,
  conversationIdInput: string,
  ownerPrincipalIdInput: string,
): Promise<boolean> {
  const conversationId = parseBoundedId(conversationIdInput, "conversation id");
  const ownerPrincipalId = parseBoundedId(ownerPrincipalIdInput, "principal id");
  const row = await db
    .prepare(
      `SELECT c.owner_principal_id,
              (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id AND m.role = 'user') AS user_messages
       FROM conversations c WHERE c.id = ?`,
    )
    .bind(conversationId)
    .first<{ owner_principal_id: string; user_messages: number }>();
  if (!row || row.owner_principal_id !== ownerPrincipalId) {
    throw new ConversationStoreError("FORBIDDEN");
  }
  if (row.user_messages < 1) {
    throw new ConversationStoreError("a stored turn's conversation has no user message");
  }
  return row.user_messages === 1;
}

export async function persistThenRelease<T>(input: {
  persist: () => Promise<T>;
  release: () => Promise<{ ok: boolean }>;
  /** Work that needs the persisted result but not the lock: runs beside the release. */
  besideRelease?: (result: T) => Promise<unknown>;
}): Promise<T> {
  const result = await input.persist();
  // Both settle before either outcome is read, so a failing besideRelease can't hide a failed release or send the
  // caller into a second release while this one is still running.
  const [released, beside] = await Promise.allSettled([input.release(), input.besideRelease?.(result)]);
  if (released.status === "rejected") {
    throw released.reason;
  }
  if (!released.value.ok) {
    throw new ConversationStoreError("run lock could not be released after persist");
  }
  if (beside.status === "rejected") {
    throw beside.reason;
  }
  return result;
}

export async function assertConversationOwner(
  db: OperationsDatabase,
  conversationId: string,
  ownerPrincipalId: string,
): Promise<void> {
  const row = await db
    .prepare(`SELECT owner_principal_id FROM conversations WHERE id = ?`)
    .bind(conversationId)
    .first<{ owner_principal_id: string }>();
  if (!row || row.owner_principal_id !== ownerPrincipalId) {
    throw new ConversationStoreError("FORBIDDEN");
  }
}
