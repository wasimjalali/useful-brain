import type {
  ChatEvidenceRow,
  ChatTurnView,
  ConversationAnswerType,
  ConversationView,
  FeedbackReason,
  FeedbackValue,
} from "../contracts/chat";
import type { ApprovalView } from "../contracts/approvals";
import type { Principal } from "../acl/access";
import { RUNNING_TURN_MAX_AGE_MS } from "../cf/turn-events";
import type { RequestOutcome } from "../contracts/document-requests";
import type { RecentChat } from "../contracts/shell";
import type { TurnStepName } from "../contracts/admin-metrics";
import type { GroundedAnswerResponse } from "../rag/grounded-answer";
import type { SqlExecutor } from "./corpus-d1";
import { loadApprovalViewForMessage } from "./approval-view";
import { loadChangedSources } from "./changed-sources";
import { normalizeRequestQuestion } from "./document-requests";
import { evidenceDatesKey, loadEvidenceDates } from "./library-queries";
import {
  assertConversationOwner,
  ConversationStoreError,
  pairCompletedHistoryTurns,
  type OperationsDatabase,
  type HistoryMessageRow,
} from "./conversations";

type ConversationRow = {
  id: string;
  title: string;
  created_at: number;
  updated_at: number;
};

type AssistantRow = {
  id: string;
  content: string;
  status: string;
  answer_type: string | null;
  answer_model: string | null;
  embedding_model: string | null;
  embedding_dimensions: number | null;
  structured_paragraphs_json: string | null;
  error_code: string | null;
  parent_user_message_id: string | null;
  corpus_generation_id: string | null;
  retrieval_config_version: string | null;
  latency_ms: number | null;
  passages_retrieved: number | null;
  request_id: string | null;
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
  generation_id: string | null;
  vector_score: number | null;
  keyword_score: number | null;
  fused_score: number | null;
  rerank_score: number | null;
};

/** The code stored on a turn refused because another answer was running in its chat. */
const REFUSED_AS_BUSY = "RATE_LIMITED";
/** Never stored: how a turn whose run died reads. */
const RUN_DIED = "RUN_DIED";

/**
 * What's running in a chat: its newest assistant message, when that's pending and at most RUNNING_TURN_MAX_AGE_MS old.
 * A question refused as busy ran nothing, so it doesn't count. Any other pending message belongs to a run that died,
 * and reads as failed. This is that rule as a subquery (binds the oldest `created_at` still running); `runningMessage`
 * is the same rule over loaded rows.
 */
export function runningMessageSql(column: "id" | "request_id", conversationId: string): string {
  return `(SELECT CASE WHEN m.status = 'pending' AND m.created_at >= ? THEN m.${column} END
           FROM messages m
           WHERE m.conversation_id = ${conversationId} AND m.role = 'assistant' AND m.error_code IS NOT '${REFUSED_AS_BUSY}'
           ORDER BY m.created_at DESC, m.id DESC LIMIT 1)`;
}

function runningMessage(assistants: AssistantRow[], now: number): AssistantRow | null {
  const newest = assistants.filter((assistant) => assistant.error_code !== REFUSED_AS_BUSY).at(-1);
  return newest?.status === "pending" && now - newest.created_at <= RUNNING_TURN_MAX_AGE_MS ? newest : null;
}

/** The owner's newest chats. One still answering names its running turn. */
export async function listRecentConversations(
  db: OperationsDatabase,
  ownerPrincipalId: string,
  limit = 30,
  now = Date.now(),
): Promise<RecentChat[]> {
  const rows = await db
    .prepare(
      `SELECT id, title, created_at, updated_at,
              ${runningMessageSql("request_id", "conversations.id")} AS running_request_id
       FROM conversations
       WHERE owner_principal_id = ?
       ORDER BY updated_at DESC, id DESC
       LIMIT ?`,
    )
    .bind(now - RUNNING_TURN_MAX_AGE_MS, ownerPrincipalId, limit)
    .all<ConversationRow & { running_request_id: string | null }>();
  return rows.results.map((row) => ({
    id: row.id,
    title: row.title,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.running_request_id ? { runningRequestId: row.running_request_id } : {}),
  }));
}

type RequestRow = { question_normalized: string } & (
  | { status: "open"; resolved_at: null }
  | { status: RequestOutcome; resolved_at: number }
);

/** What a refusal says about the person's request for its question. */
function requestStateOf(
  assistant: AssistantRow,
  request: RequestRow | undefined,
): Pick<ChatTurnView, "documentRequested" | "requestOutcome"> {
  if (assistant.answer_type !== "insufficient_evidence" || !request) {
    return { documentRequested: false };
  }
  if (request.status === "open") {
    return { documentRequested: true };
  }
  return {
    documentRequested: false,
    requestOutcome: { outcome: request.status, refusedAgain: assistant.created_at >= request.resolved_at },
  };
}

const ANSWER_TYPES: readonly string[] = [
  "grounded",
  "insufficient_evidence",
  "unavailable",
  "must_retrieve",
  "invalid_citation",
] satisfies ConversationAnswerType[];

const IN_LIST_BATCH = 90;

/** Runs one query per IN-list chunk of `ids`, all side by side, and returns every row in chunk order. */
async function inChunks<Row>(
  ids: string[],
  query: (batch: string[]) => Promise<{ results: Row[] }>,
): Promise<Row[]> {
  const chunks: string[][] = [];
  for (let start = 0; start < ids.length; start += IN_LIST_BATCH) {
    chunks.push(ids.slice(start, start + IN_LIST_BATCH));
  }
  return (await Promise.all(chunks.map(query))).flatMap((result) => result.results);
}

/**
 * Titles from the document catalog for the documents an answer cited, keyed
 * `generation|document`. Titles only: evidence text always comes from the
 * stored snapshot. A missing catalog or row simply yields no title.
 */
async function loadDocumentTitles(
  corpus: SqlExecutor | undefined,
  evidence: Iterable<EvidenceRow>,
): Promise<Map<string, string>> {
  const titles = new Map<string, string>();
  if (!corpus) {
    return titles;
  }
  const idsByGeneration = new Map<string, Set<string>>();
  for (const row of evidence) {
    if (row.document_id && row.generation_id) {
      const ids = idsByGeneration.get(row.generation_id) ?? new Set<string>();
      ids.add(row.document_id);
      idsByGeneration.set(row.generation_id, ids);
    }
  }
  await Promise.all(
    [...idsByGeneration].map(async ([generationId, idSet]) => {
      const rows = await inChunks([...idSet], (batch) =>
        corpus
          .prepare(
            `SELECT document_id, title FROM document_catalog
             WHERE generation_id = ? AND document_id IN (${batch.map(() => "?").join(",")})`,
          )
          .bind(generationId, ...batch)
          .all<{ document_id: string; title: string }>(),
      );
      for (const row of rows) {
        titles.set(`${generationId}|${row.document_id}`, row.title);
      }
    }),
  );
  return titles;
}

function storedParagraphs(assistant: AssistantRow): GroundedAnswerResponse["structuredAnswer"]["paragraphs"] {
  if (!assistant.structured_paragraphs_json) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(assistant.structured_paragraphs_json);
    return Array.isArray(parsed) ? (parsed as GroundedAnswerResponse["structuredAnswer"]["paragraphs"]) : [];
  } catch {
    return [];
  }
}

export async function loadConversationForUi(
  db: OperationsDatabase,
  conversationId: string,
  ownerPrincipalId: string,
  corpus?: SqlExecutor,
  /**
   * Scores, generation id and chunk ids reach only an admin viewer; the default hides them. `reader` is whose read
   * rights the cited documents' dates and changes are read with; without one there are neither. `now` is for tests.
   */
  options: { diagnostics?: boolean; reader?: Principal; now?: number } = {},
): Promise<ConversationView> {
  const diagnostics = options.diagnostics === true;
  // Three waves of reads. The owner check runs beside the first and must pass before anything is returned: a
  // failed check rejects the whole wave, so another person's rows never leave this function.
  const [, header, messages, stored] = await Promise.all([
    assertConversationOwner(db, conversationId, ownerPrincipalId),
    db
      .prepare(`SELECT id, title, created_at, updated_at FROM conversations WHERE id = ?`)
      .bind(conversationId)
      .first<ConversationRow>(),
    db
      .prepare(
        `SELECT id, role, content, status, parent_user_message_id, created_at
         FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, id ASC`,
      )
      .bind(conversationId)
      .all<HistoryMessageRow & { created_at: number }>(),
    db
      .prepare(
        `SELECT id, content, status, answer_type, answer_model, embedding_model, embedding_dimensions,
                structured_paragraphs_json, error_code, parent_user_message_id, corpus_generation_id,
                retrieval_config_version, latency_ms, passages_retrieved, request_id, created_at
         FROM messages WHERE conversation_id = ? AND role = 'assistant' ORDER BY created_at ASC, id ASC`,
      )
      .bind(conversationId)
      .all<AssistantRow>(),
  ]);
  if (!header) {
    throw new ConversationStoreError("FORBIDDEN");
  }
  const running = runningMessage(stored.results, options.now ?? Date.now());
  const assistants = stored.results.map((assistant) =>
    assistant.status === "pending" && assistant !== running
      ? { ...assistant, status: "failed", error_code: RUN_DIED }
      : assistant,
  );
  const completed = assistants.filter(
    (assistant) => assistant.status === "completed" && assistant.parent_user_message_id,
  );
  const byId = new Map(messages.results.map((row) => [row.id, row]));
  const completedIds = completed.map((assistant) => assistant.id);
  const insufficientQuestions = [
    ...new Set(
      completed
        .filter((assistant) => assistant.answer_type === "insufficient_evidence")
        .map((assistant) => byId.get(assistant.parent_user_message_id ?? ""))
        .filter((parent) => parent?.role === "user")
        .map((parent) => normalizeRequestQuestion(parent?.content ?? ""))
        .filter(Boolean),
    ),
  ];
  // Second wave: everything keyed by the completed answers, side by side. Each IN list stays within D1's
  // 100-variable budget; evidence keeps its rank order within each message for the UI.
  const [evidenceRows, feedbackRows, runRows, stepRows, requestRows] = await Promise.all([
    inChunks(completedIds, (batch) =>
      db
        .prepare(
          `SELECT message_id, rank, score, chunk_id, source, section, text, token_estimate,
                  citation_label, document_id, generation_id, vector_score, keyword_score, fused_score, rerank_score
           FROM evidence_snapshots WHERE message_id IN (${batch.map(() => "?").join(",")})
           ORDER BY message_id ASC, rank ASC`,
        )
        .bind(...batch)
        .all<EvidenceRow & { message_id: string }>(),
    ),
    // The caller's own feedback.
    inChunks(completedIds, (batch) =>
      db
        .prepare(
          `SELECT message_id, value, reason FROM message_feedback
           WHERE principal_id = ? AND message_id IN (${batch.map(() => "?").join(",")})`,
        )
        .bind(ownerPrincipalId, ...batch)
        .all<{ message_id: string; value: FeedbackValue; reason: FeedbackReason | null }>(),
    ),
    // Which of the caller's own answers proposed an action.
    inChunks(completedIds, (batch) =>
      db
        .prepare(
          `SELECT DISTINCT r.evidence_message_id AS id FROM agent_runs r
           JOIN approvals a ON a.run_id = r.id
           WHERE r.principal_id = ? AND r.evidence_message_id IN (${batch.map(() => "?").join(",")})`,
        )
        .bind(ownerPrincipalId, ...batch)
        .all<{ id: string }>(),
    ),
    // Each completed turn's stored trace, reduced to step names, durations and the search count: ids, scores
    // and chunk ids stay in turn_steps.
    inChunks(completedIds, (batch) =>
      db
        .prepare(
          `SELECT message_id, step, duration_ms, detail_json FROM turn_steps
           WHERE message_id IN (${batch.map(() => "?").join(",")})
           ORDER BY message_id ASC, seq ASC`,
        )
        .bind(...batch)
        .all<{ message_id: string; step: TurnStepName; duration_ms: number | null; detail_json: string }>(),
    ),
    // The caller's own request for the same question, open or resolved (a request covers every ask).
    inChunks(insufficientQuestions, (batch) =>
      db
        .prepare(
          `SELECT question_normalized, status, resolved_at FROM document_requests
           WHERE principal_id = ? AND question_normalized IN (${batch.map(() => "?").join(",")})`,
        )
        .bind(ownerPrincipalId, ...batch)
        .all<RequestRow>(),
    ),
  ]);
  const evidenceByMessage = new Map<string, EvidenceRow[]>();
  for (const row of evidenceRows) {
    const list = evidenceByMessage.get(row.message_id) ?? [];
    list.push(row);
    evidenceByMessage.set(row.message_id, list);
  }
  const feedbackByMessage = new Map(feedbackRows.map((row) => [row.message_id, row]));
  const stepsByMessage = new Map<string, NonNullable<ChatTurnView["steps"]>>();
  for (const row of stepRows) {
    const view = stepsByMessage.get(row.message_id) ?? { searches: 0, steps: [] };
    view.steps.push({ step: row.step, durationMs: row.duration_ms });
    if (row.step === "retrieve") {
      view.searches = retrieveSearchCount(row.detail_json);
    }
    stepsByMessage.set(row.message_id, view);
  }
  const requestByQuestion = new Map(requestRows.map((row) => [row.question_normalized, row]));
  // Third wave: cited documents' titles, dates and changes, and the owner-only view of each proposed action.
  const [documentTitles, documentDates, changedSources, approvals] = await Promise.all([
    loadDocumentTitles(corpus, evidenceRows),
    corpus && options.reader
      ? loadEvidenceDates(
          corpus,
          options.reader,
          evidenceRows.flatMap(({ generation_id: generationId, document_id: documentId }) =>
            generationId && documentId ? [{ generationId, documentId }] : [],
          ),
        )
      : null,
    corpus && options.reader
      ? loadChangedSources(
          corpus,
          options.reader,
          completed
            .filter((assistant) => assistant.answer_type === "grounded")
            .map((assistant) => ({
              id: assistant.id,
              paragraphs: storedParagraphs(assistant),
              evidence: evidenceByMessage.get(assistant.id) ?? [],
            })),
        )
      : null,
    Promise.all(
      runRows.map(async (row) => [row.id, await loadApprovalViewForMessage(db, row.id, { id: ownerPrincipalId })] as const),
    ),
  ]);
  const approvalByMessage = new Map<string, ApprovalView>();
  for (const [messageId, view] of approvals) {
    if (view) {
      approvalByMessage.set(messageId, view);
    }
  }
  // Attempts at one saved user message collapse to one: the newest completed
  // answer, else the newest failed one. The running attempt never hides a failed
  // one: `running` names it, and the page shows the question once.
  const bestAttempt = new Map<string, AssistantRow>();
  for (const assistant of assistants) {
    const parentId = assistant.parent_user_message_id;
    if (!parentId || (assistant.status !== "completed" && assistant.status !== "failed")) {
      continue;
    }
    const best = bestAttempt.get(parentId);
    const better =
      !best ||
      (assistant.status === "completed" && best.status === "failed") ||
      (assistant.status === best.status &&
        (assistant.created_at > best.created_at ||
          (assistant.created_at === best.created_at && assistant.id > best.id)));
    if (better) {
      bestAttempt.set(parentId, assistant);
    }
  }
  const supersededIds = new Set(
    assistants
      .filter(
        (assistant) =>
          assistant.parent_user_message_id &&
          (assistant.status === "completed" || assistant.status === "failed") &&
          bestAttempt.get(assistant.parent_user_message_id)?.id !== assistant.id,
      )
      .map((assistant) => assistant.id),
  );
  // In the order the questions were asked: a retried question keeps its place, however late its answer came.
  const asked = new Map(messages.results.map((row, index) => [row.id, index]));
  const askedAt = (assistant: AssistantRow) => asked.get(assistant.parent_user_message_id ?? "") ?? -1;
  const turns: ChatTurnView[] = [];
  for (const assistant of [...assistants].sort((a, b) => askedAt(a) - askedAt(b))) {
    const parent = assistant.parent_user_message_id
      ? byId.get(assistant.parent_user_message_id)
      : null;
    const question = parent?.role === "user" ? parent.content : "";
    if (!question) {
      continue;
    }
    if (supersededIds.has(assistant.id)) {
      continue;
    }
    if (assistant.status === "failed") {
      const cancelled = assistant.error_code === "CANCELLED";
      turns.push({
        id: assistant.id,
        requestId: assistant.request_id ?? undefined,
        question,
        answer: null,
        error: cancelled ? null : "The previous answer could not be completed.",
        errorRetryable:
          cancelled ||
          assistant.error_code === RUN_DIED ||
          assistant.error_code === REFUSED_AS_BUSY ||
          assistant.error_code === "PROVIDER_TEMPORARY",
        // Only the codes that pick the copy reach the client.
        ...(assistant.error_code === "PROVIDER_TEMPORARY" || assistant.error_code === REFUSED_AS_BUSY
          ? { errorCode: assistant.error_code }
          : {}),
        cancelled,
        answerType: null,
        latencyMs: null,
        passagesRetrieved: null,
        feedback: null,
        feedbackReason: null,
        documentRequested: false,
      });
      continue;
    }
    if (assistant.status !== "completed") {
      continue;
    }
    const evidence = {
      results: evidenceByMessage.get(assistant.id) ?? [],
    };
    const answerType =
      assistant.answer_type === "grounded" ? "grounded" : "insufficient_evidence";
    const storedAnswerType = ANSWER_TYPES.includes(assistant.answer_type ?? "")
      ? (assistant.answer_type as ConversationAnswerType)
      : null;
    const completedTurn: ChatTurnView = {
      id: assistant.id,
      requestId: assistant.request_id ?? undefined,
      answerType: storedAnswerType,
      latencyMs: assistant.latency_ms,
      passagesRetrieved: assistant.passages_retrieved,
      feedback: feedbackByMessage.get(assistant.id)?.value ?? null,
      feedbackReason: feedbackByMessage.get(assistant.id)?.reason ?? null,
      ...requestStateOf(assistant, requestByQuestion.get(normalizeRequestQuestion(question))),
      question,
      answer: {
        question,
        answer: assistant.content,
        answerModel: assistant.answer_model ?? "unknown",
        structuredAnswer: { answerType, paragraphs: storedParagraphs(assistant) },
        retrieval: {
          embeddingModel: assistant.embedding_model ?? "unknown",
          embeddingDimensions: assistant.embedding_dimensions ?? 0,
          results: evidence.results.map((item) => ({
            rank: item.rank,
            score: diagnostics ? item.score : 0,
            chunkId: diagnostics ? item.chunk_id : `${assistant.id}:${item.rank}`,
            source: item.source,
            section: item.section,
            text: item.text,
            tokenEstimate: item.token_estimate,
            citationLabel: item.citation_label,
            documentId: item.document_id,
            documentTitle:
              item.document_id && item.generation_id
                ? (documentTitles.get(`${item.generation_id}|${item.document_id}`) ?? null)
                : null,
            ...(item.document_id && item.generation_id
              ? documentDates?.get(evidenceDatesKey(item.generation_id, item.document_id))
              : undefined),
            vectorScore: diagnostics ? item.vector_score : null,
            keywordScore: diagnostics ? item.keyword_score : null,
            fusedScore: diagnostics ? item.fused_score : null,
            rerankScore: diagnostics ? item.rerank_score : null,
          })) satisfies ChatEvidenceRow[],
        },
        conversationId,
        assistantMessageId: assistant.id,
        corpusGenerationId: diagnostics ? assistant.corpus_generation_id : null,
        retrievalConfigVersion: assistant.retrieval_config_version,
      },
      error: null,
    };
    const approval = approvalByMessage.get(assistant.id);
    if (approval) {
      completedTurn.approval = approval;
    }
    const changedDocumentIds = changedSources?.get(assistant.id);
    if (changedDocumentIds) {
      completedTurn.changedDocumentIds = changedDocumentIds;
    }
    const steps = stepsByMessage.get(assistant.id);
    if (steps) {
      completedTurn.steps = steps;
    }
    turns.push(completedTurn);
  }
  if (turns.length === 0) {
    const paired = pairCompletedHistoryTurns(messages.results);
    for (const [index, pair] of paired.entries()) {
      turns.push({
        id: `${conversationId}-turn-${index}`,
        question: pair.question,
        answer: {
          question: pair.question,
          answer: pair.answer,
          answerModel: "unknown",
          structuredAnswer: { answerType: "insufficient_evidence", paragraphs: [] },
          retrieval: { embeddingModel: "unknown", embeddingDimensions: 0, results: [] },
          conversationId,
        },
        error: null,
        answerType: null,
        latencyMs: null,
        passagesRetrieved: null,
        feedback: null,
        feedbackReason: null,
        documentRequested: false,
      });
    }
  }
  return {
    id: header.id,
    title: header.title,
    createdAt: header.created_at,
    updatedAt: header.updated_at,
    turns,
    running: runningTurn(running, byId, bestAttempt),
  };
}

/** The running message as the turn a page follows by its request id, naming the failed attempt it retries. */
function runningTurn(
  running: AssistantRow | null,
  byId: Map<string, HistoryMessageRow>,
  bestAttempt: Map<string, AssistantRow>,
): ConversationView["running"] {
  const parent = running?.parent_user_message_id ? byId.get(running.parent_user_message_id) : undefined;
  if (!running?.request_id || parent?.role !== "user" || !parent.content) {
    return null;
  }
  const retried = bestAttempt.get(parent.id);
  return {
    requestId: running.request_id,
    question: parent.content,
    startedAt: running.created_at,
    ...(retried ? { retryOf: retried.id } : {}),
  };
}

/** The search count a retrieve step recorded, or 1 (a retrieve step means at least one search). */
function retrieveSearchCount(detailJson: string): number {
  const detail: unknown = JSON.parse(detailJson);
  const searches = detail && typeof detail === "object" ? (detail as { searches?: unknown }).searches : undefined;
  return typeof searches === "number" && Number.isInteger(searches) && searches > 0 ? searches : 1;
}

/** Renames the owner's chat. Its place in the rail stays: only an answer moves a chat up. */
export async function renameConversation(
  db: OperationsDatabase,
  conversationId: string,
  ownerPrincipalId: string,
  title: string,
): Promise<void> {
  const renamed = await db
    .prepare(`UPDATE conversations SET title = ? WHERE id = ? AND owner_principal_id = ? RETURNING id`)
    .bind(title, conversationId, ownerPrincipalId)
    .first<{ id: string }>();
  if (!renamed) {
    throw new ConversationStoreError("FORBIDDEN");
  }
}

export async function deleteConversation(
  db: OperationsDatabase,
  conversationId: string,
  ownerPrincipalId: string,
): Promise<void> {
  await assertConversationOwner(db, conversationId, ownerPrincipalId);
  await db.prepare("PRAGMA foreign_keys = ON").run();
  await db.batch([
    db
      .prepare(
        `DELETE FROM message_feedback WHERE message_id IN (
           SELECT id FROM messages WHERE conversation_id = ?
         )`,
      )
      .bind(conversationId),
    db
      .prepare(
        `UPDATE document_requests SET message_id = NULL WHERE message_id IN (
           SELECT id FROM messages WHERE conversation_id = ?
         )`,
      )
      .bind(conversationId),
    db
      .prepare(
        `DELETE FROM evidence_snapshots WHERE message_id IN (
           SELECT id FROM messages WHERE conversation_id = ?
         )`,
      )
      .bind(conversationId),
    db
      .prepare(
        `DELETE FROM turn_completion_claims WHERE message_id IN (
           SELECT id FROM messages WHERE conversation_id = ?
         )`,
      )
      .bind(conversationId),
    db
      .prepare(
        `DELETE FROM tool_calls WHERE run_id IN (
           SELECT id FROM agent_runs WHERE conversation_id = ?
         )`,
      )
      .bind(conversationId),
    db.prepare(`DELETE FROM approvals WHERE conversation_id = ?`).bind(conversationId),
    db.prepare(`DELETE FROM agent_runs WHERE conversation_id = ?`).bind(conversationId),
    db.prepare(`DELETE FROM request_id_claims WHERE conversation_id = ?`).bind(conversationId),
    db
      .prepare(
        `DELETE FROM turn_steps WHERE message_id IN (
           SELECT id FROM messages WHERE conversation_id = ?
         )`,
      )
      .bind(conversationId),
    db.prepare(`DELETE FROM messages WHERE conversation_id = ?`).bind(conversationId),
    db
      .prepare(`DELETE FROM conversations WHERE id = ? AND owner_principal_id = ?`)
      .bind(conversationId, ownerPrincipalId),
  ]);
}
