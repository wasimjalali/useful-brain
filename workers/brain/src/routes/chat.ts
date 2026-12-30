import type { DirectoryRecord } from "../../../../src/lib/auth/principal";
import { countReadableActiveDocuments } from "../../../../src/lib/acl/access";
import { parseBoundedId } from "../../../../src/lib/cf/bounded-id";
import { cleanChatTitle } from "../../../../src/lib/chat/chat-title";
import { writeOperationalLog } from "../../../../src/lib/cf/operational-log";
import { withRequestId } from "../../../../src/lib/cf/request-id";
import { RUNNING_TURN_MAX_AGE_MS } from "../../../../src/lib/cf/turn-events";
import { normalizeTurnStage, type TurnProgress } from "../../../../src/lib/cf/turn-progress";
import {
  WorkerNotFoundError,
  WorkerValidationError,
} from "../../../../src/lib/cf/worker-errors";
import {
  DOCUMENT_REQUEST_MAX_CHARS,
  DOCUMENT_REQUEST_MIN_CHARS,
  REQUEST_WORDING_MAX_CHARS,
  type DocumentRequestBody,
  type DocumentRequestResponse,
  type OutcomesSeenBody,
  type OwnRequestsResponse,
} from "../../../../src/lib/contracts/document-requests";
import {
  FEEDBACK_REASONS,
  FEEDBACK_VALUES,
  type ConversationTitle,
  type FeedbackBody,
  type FeedbackReason,
  type FeedbackValue,
  type RequestDocumentResponse,
  type SuggestionsResponse,
} from "../../../../src/lib/contracts/chat";
import { renameConversation } from "../../../../src/lib/store/conversation-queries";
import { activeGenerationId, type SqlExecutor } from "../../../../src/lib/store/corpus-d1";
import {
  listOwnRequests,
  loadParentQuestion,
  markOutcomesSeen,
  normalizeRequestQuestion,
  recordDocumentRequest,
  requestWasAnswered,
} from "../../../../src/lib/store/document-requests";
import {
  deleteFeedback,
  loadOwnedAssistantMessage,
  upsertFeedback,
} from "../../../../src/lib/store/feedback";
import { REFUSED_AS_BUSY, runningMessageSql, type OperationsDatabase } from "../../../../src/lib/store/conversations";
import { loadSuggestions } from "../../../../src/lib/store/suggestions";
import { isDemoMode } from "../../../../src/lib/demo/demo-mode";
import { DEMO_QUESTIONS } from "../../../../src/lib/demo/demo-script";

/** The demo offers exactly its scripted questions, all of them. */
const DEMO_SUGGESTIONS = DEMO_QUESTIONS.map(({ question, department, documentId }) => ({
  text: question,
  department,
  documentId,
}));

/** The slice of the Brain env the chat routes read. */
export type ChatRouteEnv = {
  DEMO_MODE?: string;
  OPERATIONS_DB: unknown;
  CORPUS_DB?: unknown;
  CONVERSATION: {
    getByName(name: string): {
      progress(): Promise<{
        runId: string | null;
        stage: "searching" | "reading" | "writing" | null;
        count: number | null;
      }>;
    };
  };
};

const operations = (env: ChatRouteEnv) => env.OPERATIONS_DB as OperationsDatabase;

function principalOf(principal: DirectoryRecord) {
  return { userId: principal.id, roles: principal.roles, departments: principal.departments };
}

/**
 * Documents the asker can read in the active generation, or 0 with no corpus.
 * Same ACL predicate as retrieval and whoami; never the corpus total.
 */
async function readableDocumentsFor(env: ChatRouteEnv, principal: DirectoryRecord): Promise<number> {
  if (!env.CORPUS_DB) {
    return 0;
  }
  return countReadableActiveDocuments(env.CORPUS_DB as SqlExecutor, principalOf(principal));
}

/**
 * Progress payload for a pending turn. The stage comes from the conversation
 * lock only while the lock still belongs to this run; otherwise it reports
 * "searching" with the asker's readable count. A lock row that has no valid
 * count (written by an older build) falls back the same way.
 */
export async function pendingTurnProgress(
  env: ChatRouteEnv,
  principal: DirectoryRecord,
  handle: { conversationId: string; runId: string },
): Promise<TurnProgress> {
  const lock = await env.CONVERSATION.getByName(handle.conversationId).progress();
  const stage = lock.runId === handle.runId ? normalizeTurnStage(lock.stage) : null;
  if (stage === "writing") {
    return lock.count !== null ? { stage: "writing", passages: lock.count } : { stage: "writing" };
  }
  if (stage === "reading" && lock.count !== null) {
    return { stage: "reading", passages: lock.count };
  }
  if (stage === "searching" && lock.count !== null) {
    return { stage: "searching", readableDocuments: lock.count };
  }
  // The turn itself treats a failed count as unknown; a poll must not fail on it either.
  try {
    return { stage: "searching", readableDocuments: await readableDocumentsFor(env, principal) };
  } catch {
    return { stage: "searching", readableDocuments: 0 };
  }
}

/**
 * Resolves POST /turns { retryOfMessageId }. 404 for an unknown message or one
 * the caller does not own (same answer for both). A message the caller owns
 * that has not failed is a 400; one whose run died counts as failed. The
 * question is the saved user message; the conversation is the original one.
 * `repeatOfUserMessageId` is set when the failed turn was itself a question
 * asked again. `scopeDocumentId` is the document the question was asked about;
 * the caller checks it can still be read. `chatFileId` is the person's own file
 * it was asked with, which saving the question checks.
 */
export async function resolveTurnRetry(
  env: ChatRouteEnv,
  principal: DirectoryRecord,
  retryOfMessageId: unknown,
  /** The retry's own request id: its replay is not a duplicate of itself. */
  requestId?: unknown,
): Promise<{
  question: string;
  conversationId: string;
  userMessageId: string;
  repeatOfUserMessageId?: string;
  scopeDocumentId?: string;
  chatFileId?: string;
}> {
  if (typeof retryOfMessageId !== "string") {
    throw new WorkerValidationError();
  }
  const messageId = parseBoundedId(retryOfMessageId, "message id");
  const row = await operations(env)
    .prepare(
      `SELECT a.status, a.id = ${runningMessageSql("id", "a.conversation_id")} AS running,
              a.conversation_id, a.parent_user_message_id, u.content, u.parent_user_message_id AS repeat_of,
              u.scope_document_id, u.chat_file_id,
              EXISTS (
                SELECT 1 FROM messages n
                WHERE n.parent_user_message_id = a.parent_user_message_id AND n.role = 'assistant'
                  AND n.id <> a.id AND (n.request_id IS NULL OR n.request_id <> ?)
                  AND (n.status = 'completed'
                       OR (n.status = 'failed' AND n.error_code IS NOT '${REFUSED_AS_BUSY}'
                           AND (n.created_at > a.created_at OR (n.created_at = a.created_at AND n.id > a.id))))
              ) AS superseded
       FROM messages a
       JOIN conversations c ON c.id = a.conversation_id AND c.owner_principal_id = ?
       LEFT JOIN messages u
         ON u.id = a.parent_user_message_id AND u.role = 'user' AND u.conversation_id = a.conversation_id
       WHERE a.id = ? AND a.role = 'assistant'`,
    )
    .bind(Date.now() - RUNNING_TURN_MAX_AGE_MS, typeof requestId === "string" ? requestId : "", principal.id, messageId)
    .first<{
      status: string;
      running: number | null;
      conversation_id: string;
      parent_user_message_id: string | null;
      content: string | null;
      repeat_of: string | null;
      scope_document_id: string | null;
      chat_file_id: string | null;
      superseded: number;
    }>();
  if (!row) {
    throw new WorkerNotFoundError();
  }
  const failed = row.status === "failed" || (row.status === "pending" && !row.running);
  // A later completed or failed attempt already replaced this one (one refused as busy ran nothing); retrying it would answer the question twice.
  if (!failed || !row.parent_user_message_id || !row.content || row.superseded) {
    throw new WorkerValidationError();
  }
  return {
    question: row.content,
    conversationId: row.conversation_id,
    userMessageId: row.parent_user_message_id,
    repeatOfUserMessageId: row.repeat_of ?? undefined,
    scopeDocumentId: row.scope_document_id ?? undefined,
    chatFileId: row.chat_file_id ?? undefined,
  };
}

/**
 * Resolves POST /turns { repeatOfMessageId, conversationId }: an answered question asked again at the end of its chat.
 * 404 for a message that isn't an assistant message of this conversation and this person (same answer for all), 400
 * for one that isn't completed. The question is the saved one. `repeatOfUserMessageId` is the user message whose place
 * in the chat the question is read in: the first one, when the named turn was itself asked again. `scopeDocumentId` is
 * the document the question was asked about; the caller checks it can still be read. Once an admin answered the
 * person's request for it, there's none: the answer may be in another document. `chatFileId` is the person's own file it
 * was asked with, as in a retry.
 */
export async function resolveTurnRepeat(
  env: ChatRouteEnv,
  principal: DirectoryRecord,
  repeatOfMessageId: unknown,
  conversationIdInput: unknown,
  /** This turn's own request id: a replay keeps the documents it was first sent with. */
  requestId?: unknown,
): Promise<{ question: string; conversationId: string; repeatOfUserMessageId: string; scopeDocumentId?: string; chatFileId?: string }> {
  if (typeof repeatOfMessageId !== "string" || typeof conversationIdInput !== "string") {
    throw new WorkerValidationError();
  }
  const messageId = parseBoundedId(repeatOfMessageId, "message id");
  const conversationId = parseBoundedId(conversationIdInput, "conversation id");
  const row = await operations(env)
    .prepare(
      `SELECT a.status, a.answer_type, a.created_at, u.content, COALESCE(u.parent_user_message_id, u.id) AS repeat_of,
              u.scope_document_id, u.chat_file_id, sent.id AS sent_id, sent.scope_document_id AS sent_scope
       FROM messages a
       JOIN conversations c ON c.id = a.conversation_id AND c.owner_principal_id = ?
       JOIN messages u
         ON u.id = a.parent_user_message_id AND u.role = 'user' AND u.conversation_id = a.conversation_id
       LEFT JOIN request_id_claims claim ON claim.request_id = ? AND claim.owner_principal_id = c.owner_principal_id
       LEFT JOIN messages sent ON sent.id = claim.user_message_id
       WHERE a.id = ? AND a.conversation_id = ? AND a.role = 'assistant'`,
    )
    .bind(principal.id, typeof requestId === "string" ? requestId : "", messageId, conversationId)
    .first<{
      status: string;
      answer_type: string | null;
      created_at: number;
      content: string;
      repeat_of: string;
      scope_document_id: string | null;
      chat_file_id: string | null;
      sent_id: string | null;
      sent_scope: string | null;
    }>();
  if (!row) {
    throw new WorkerNotFoundError();
  }
  if (row.status !== "completed") {
    throw new WorkerValidationError();
  }
  let scope = row.sent_id === null ? row.scope_document_id : row.sent_scope;
  if (row.sent_id === null && scope !== null) {
    const refused = row.answer_type === "insufficient_evidence" ? { question: row.content, at: row.created_at } : null;
    if (await requestWasAnswered(operations(env), { principalId: principal.id, messageId, refused })) {
      scope = null;
    }
  }
  return {
    question: row.content,
    conversationId,
    repeatOfUserMessageId: row.repeat_of,
    scopeDocumentId: scope ?? undefined,
    chatFileId: row.chat_file_id ?? undefined,
  };
}

type ChatRouteContext = {
  request: Request;
  path: string;
  env: ChatRouteEnv;
  principal: DirectoryRecord;
  requestId: string;
  started: number;
};

function jsonResponse(body: unknown, requestId: string): Response {
  const response = Response.json(body, { headers: withRequestId(new Headers(), requestId) });
  response.headers.set("cache-control", "no-store");
  return response;
}

/** A body off the wire: the contract's field names, with nothing about their values taken on trust. */
type Unchecked<Body> = { [Field in Body extends unknown ? keyof Body : never]?: unknown };

function parseFeedback(body: unknown): { value: FeedbackValue; reason: FeedbackReason | null } {
  const { value, reason = null } =
    body && typeof body === "object" && !Array.isArray(body)
      ? (body as Unchecked<FeedbackBody>)
      : {};
  if (typeof value !== "string" || !(FEEDBACK_VALUES as readonly string[]).includes(value)) {
    throw new WorkerValidationError();
  }
  // A reason says why an answer was bad, so it only comes with a down vote.
  if (reason !== null && (value !== "down" || !(FEEDBACK_REASONS as readonly unknown[]).includes(reason))) {
    throw new WorkerValidationError();
  }
  return { value: value as FeedbackValue, reason: reason as FeedbackReason | null };
}

/** Free-text document requests one principal may have open. A repeat of an open one is not new. */
const MAX_FREE_TEXT_DOCUMENT_REQUESTS = 50;

/** A free-text document request in the asker's words: 3 to 300 characters once whitespace is collapsed. */
function parseDocumentRequestQuestion(body: unknown): string {
  const question =
    body && typeof body === "object" && !Array.isArray(body)
      ? (body as Unchecked<DocumentRequestBody>).question
      : undefined;
  if (typeof question !== "string" || question.length > REQUEST_WORDING_MAX_CHARS) {
    throw new WorkerValidationError();
  }
  const collapsed = question.normalize("NFKC").replace(/\s+/g, " ").trim();
  if (collapsed.length < DOCUMENT_REQUEST_MIN_CHARS || collapsed.length > DOCUMENT_REQUEST_MAX_CHARS) {
    throw new WorkerValidationError();
  }
  return question;
}

/** Chat routes. Returns null when the path is not one of them. */
export async function handleChatRoute(context: ChatRouteContext): Promise<Response | null> {
  const { request, path, env, principal, requestId, started } = context;
  const log = (operation: string) =>
    writeOperationalLog({
      requestId,
      principalKind: principal.kind,
      operation,
      status: "ok",
      durationMs: Date.now() - started,
    });

  if (path === "/suggestions" && request.method === "GET") {
    let suggestions: SuggestionsResponse["suggestions"] = [];
    if (env.CORPUS_DB) {
      const corpus = env.CORPUS_DB as SqlExecutor;
      const generationId = await activeGenerationId(corpus);
      if (generationId) {
        suggestions = await loadSuggestions(
          corpus,
          generationId,
          principalOf(principal),
          isDemoMode(env) ? DEMO_SUGGESTIONS : undefined,
        );
      }
    }
    log("suggestions");
    return jsonResponse({ suggestions } satisfies SuggestionsResponse, requestId);
  }

  const conversationMatch = path.match(/^\/conversations\/([^/]+)$/);
  if (conversationMatch && request.method === "PATCH") {
    const conversationId = parseBoundedId(conversationMatch[1], "conversation id");
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new WorkerValidationError();
    }
    const title = cleanChatTitle((body as Partial<ConversationTitle> | null)?.title);
    if (!title) {
      throw new WorkerValidationError();
    }
    await renameConversation(operations(env), conversationId, principal.id, title);
    log("conversation-rename");
    return jsonResponse({ title } satisfies ConversationTitle, requestId);
  }

  const feedbackMatch = path.match(/^\/messages\/([^/]+)\/feedback$/);
  if (feedbackMatch && (request.method === "POST" || request.method === "DELETE")) {
    const messageId = parseBoundedId(feedbackMatch[1], "message id");
    let vote: ReturnType<typeof parseFeedback> | null = null;
    if (request.method === "POST") {
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        throw new WorkerValidationError();
      }
      vote = parseFeedback(body);
    }
    const message = await loadOwnedAssistantMessage(operations(env), messageId, principal.id);
    if (!message || message.status !== "completed") {
      throw new WorkerNotFoundError();
    }
    if (vote) {
      await upsertFeedback(operations(env), {
        messageId,
        principalId: principal.id,
        ...vote,
        now: Date.now(),
      });
      log("message-feedback");
      return jsonResponse(vote.reason ? vote : { value: vote.value }, requestId);
    }
    await deleteFeedback(operations(env), { messageId, principalId: principal.id });
    log("message-feedback-delete");
    return jsonResponse({ ok: true }, requestId);
  }

  if (path === "/document-requests" && request.method === "GET") {
    const requests = await listOwnRequests(operations(env), env.CORPUS_DB as SqlExecutor | undefined, principalOf(principal));
    log("own-document-requests");
    return jsonResponse({ requests } satisfies OwnRequestsResponse, requestId);
  }

  if (path === "/document-requests/seen" && request.method === "POST") {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new WorkerValidationError();
    }
    const through = (body as Unchecked<OutcomesSeenBody> | null)?.through;
    if (typeof through !== "number" || !Number.isSafeInteger(through) || through < 0) {
      throw new WorkerValidationError();
    }
    await markOutcomesSeen(operations(env), { principalId: principal.id, through, now: Date.now() });
    log("document-request-outcomes-seen");
    return jsonResponse({ ok: true }, requestId);
  }

  if (path === "/document-requests" && request.method === "POST") {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new WorkerValidationError();
    }
    const question = parseDocumentRequestQuestion(body);
    const held = await operations(env)
      .prepare(
        `SELECT
           (SELECT COUNT(*) FROM document_requests
             WHERE principal_id = ? AND message_id IS NULL AND status = 'open') AS free_text,
           EXISTS (SELECT 1 FROM document_requests
             WHERE principal_id = ? AND question_normalized = ? AND status = 'open') AS stored`,
      )
      .bind(principal.id, principal.id, normalizeRequestQuestion(question))
      .first<{ free_text: number; stored: number }>();
    if (held && !held.stored && held.free_text >= MAX_FREE_TEXT_DOCUMENT_REQUESTS) {
      throw new WorkerValidationError("You have too many open document requests.");
    }
    // Asked now, so a request that was already resolved opens again.
    const now = Date.now();
    await recordDocumentRequest(operations(env), {
      principalId: principal.id,
      messageId: null,
      question,
      scopeDocumentId: null,
      askedAt: now,
      now,
    });
    log("document-request");
    return jsonResponse({ requested: true } satisfies DocumentRequestResponse, requestId);
  }

  const requestDocumentMatch = path.match(/^\/messages\/([^/]+)\/request-document$/);
  if (requestDocumentMatch && request.method === "POST") {
    const messageId = parseBoundedId(requestDocumentMatch[1], "message id");
    const message = await loadOwnedAssistantMessage(operations(env), messageId, principal.id);
    if (!message || message.status !== "completed") {
      throw new WorkerNotFoundError();
    }
    if (message.answerType !== "insufficient_evidence") {
      throw new WorkerValidationError();
    }
    const asked = await loadParentQuestion(operations(env), message.parentUserMessageId);
    if (!asked || !normalizeRequestQuestion(asked.content)) {
      throw new WorkerValidationError();
    }
    const status = await recordDocumentRequest(operations(env), {
      principalId: principal.id,
      messageId,
      question: asked.content,
      scopeDocumentId: asked.scopeDocumentId,
      askedAt: message.createdAt,
      now: Date.now(),
    });
    log("request-document");
    const body: RequestDocumentResponse = status === "open" ? { requested: true } : { requested: false, outcome: status };
    return jsonResponse(body, requestId);
  }

  return null;
}
