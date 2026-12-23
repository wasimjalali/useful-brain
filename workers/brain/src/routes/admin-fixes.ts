import { requireAdmin } from "../../../../src/lib/auth/admin";
import type { DirectoryRecord } from "../../../../src/lib/auth/principal";
import { parseBoundedId } from "../../../../src/lib/cf/bounded-id";
import { writeOperationalLog } from "../../../../src/lib/cf/operational-log";
import { withRequestId } from "../../../../src/lib/cf/request-id";
import { WorkerValidationError } from "../../../../src/lib/cf/worker-errors";
import { REQUEST_WORDING_MAX_CHARS } from "../../../../src/lib/contracts/document-requests";
import type { UploadReaders } from "../../../../src/lib/contracts/sources";
import {
  ANSWER_BODY_MAX,
  ANSWER_TITLE_MAX,
  type AddAnswerBody,
  type DraftAnswerBody,
  type DraftAnswerResponse,
  type FixAddedResponse,
} from "../../../../src/lib/contracts/to-fix";
import type { WorkersAiRunner } from "../../../../src/lib/embeddings/workers-ai-embed";
import { blanksIn } from "../../../../src/lib/fix/blanks";
import { draftAnswer, emptyDraft, withoutLabels } from "../../../../src/lib/fix/draft-answer";
import { newFileName } from "../../../../src/lib/fix/file-name";
import { findPassages } from "../../../../src/lib/fix/find-passages";
import { parseDocumentDates, readersToAcl } from "../../../../src/lib/ingest/upload-validation";
import { withAiHealth } from "../../../../src/lib/models/ai-health-wrap";
import { answerModel } from "../../../../src/lib/models/answer-model";
import { resolveChatBackend, type ChatBackendEnv } from "../../../../src/lib/models/chat-backend";
import { createJsonChat } from "../../../../src/lib/models/json-chat";
import type { CorpusSql, VectorizeIndex } from "../../../../src/lib/retrieve/cloudflare-pipeline";
import type { OperationsDatabase } from "../../../../src/lib/store/conversations";
import { activeGenerationId, type SqlExecutor } from "../../../../src/lib/store/corpus-d1";
import { normalizeRequestQuestion } from "../../../../src/lib/store/document-requests";
import { loadAskers, recordQuestionFix } from "../../../../src/lib/store/to-fix";
import { UploadDocumentInDraftError } from "../../../../src/lib/store/uploads";
import { addTextFile, DraftRefusedError, type BucketLike, type QueueLike } from "../draft-files";

export type FixesEnv = ChatBackendEnv & {
  OPERATIONS_DB: unknown;
  CORPUS_DB?: unknown;
  VECTORIZE?: unknown;
  AI?: unknown;
  SOURCES?: BucketLike;
  INGEST_QUEUE?: QueueLike;
};

function json(body: unknown, requestId: string, status = 200): Response {
  const response = Response.json(body, { status, headers: withRequestId(new Headers(), requestId) });
  response.headers.set("cache-control", "no-store");
  return response;
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  const body: unknown = await request.json().catch(() => null);
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    throw new WorkerValidationError();
  }
  return body as Record<string, unknown>;
}

function parseQuestion(value: unknown): string {
  if (typeof value !== "string" || value.length > REQUEST_WORDING_MAX_CHARS || !normalizeRequestQuestion(value)) {
    throw new WorkerValidationError();
  }
  return value.trim();
}

function parseDraftBody(body: Record<string, unknown>): DraftAnswerBody {
  return {
    question: parseQuestion(body.question),
    askedAfter: body.askedAfter === null ? null : parseQuestion(body.askedAfter),
  };
}

function parseAnswerBody(body: Record<string, unknown>): AddAnswerBody {
  const { title, body: text } = body;
  if (typeof title !== "string" || typeof text !== "string" || title.length > ANSWER_TITLE_MAX || text.length > ANSWER_BODY_MAX) {
    throw new WorkerValidationError();
  }
  // One line, so it stays the document's heading.
  const heading = title.replace(/\s+/g, " ").trim();
  const content = withoutLabels(text).trim();
  if (!heading || !content) {
    throw new WorkerValidationError("Add a title and the answer.");
  }
  if (blanksIn(heading).length > 0 || blanksIn(content).length > 0) {
    throw new WorkerValidationError("Fill in or remove every blank first.");
  }
  return {
    question: parseQuestion(body.question),
    title: heading,
    body: content,
    readers: body.readers as UploadReaders,
    dates: parseDocumentDates(body.dates),
    idempotencyKey: parseBoundedId(body.idempotencyKey, "idempotency key"),
  };
}

function bound<T>(value: T | undefined, name: string): T {
  if (!value) {
    throw new Error(`${name} is not bound`);
  }
  return value;
}

/**
 * Writing what the knowledge is missing. A draft is made only from passages this admin can read, and what an admin
 * writes joins the open draft like an uploaded file: nothing reaches readers before a person promotes it.
 * Returns null for paths it does not own.
 */
export async function handleAdminFixesRoute(input: {
  request: Request;
  path: string;
  env: FixesEnv;
  principal: DirectoryRecord;
  requestId: string;
  started: number;
}): Promise<Response | null> {
  const { request, path, env, principal, requestId, started } = input;
  const draft = path === "/admin/to-fix/draft";
  const answer = path === "/admin/to-fix/answer";
  if (request.method !== "POST" || (!draft && !answer)) {
    return null;
  }
  requireAdmin(principal);
  const operations = env.OPERATIONS_DB as OperationsDatabase;
  const corpus = bound(env.CORPUS_DB, "CORPUS_DB") as SqlExecutor;
  const done = (operation: string) =>
    writeOperationalLog({
      requestId,
      principalKind: principal.kind,
      operation,
      status: "ok",
      durationMs: Date.now() - started,
    });

  if (draft) {
    const { question, askedAfter } = parseDraftBody(await readBody(request));
    const [askers, drafted] = await Promise.all([
      loadAskers(operations, question, started),
      draftFor({ env, operations, corpus, principal, question, askedAfter, signal: request.signal }),
    ]);
    done("admin-to-fix-draft");
    return json({ ...drafted, askers } satisfies DraftAnswerResponse, requestId);
  }

  const { question, title, body, readers, dates, idempotencyKey } = parseAnswerBody(await readBody(request));
  const acl = readersToAcl(readers);
  try {
    const file = await addTextFile(
      { corpus, queue: bound(env.INGEST_QUEUE, "INGEST_QUEUE"), bucket: bound(env.SOURCES, "SOURCES") },
      {
        createdBy: principal.id,
        name: await newFileName(corpus, title, idempotencyKey),
        text: `# ${title}\n\n${body}\n`,
        acl,
        dates,
        idempotencyKey,
      },
      { requestId, started },
      ({ fileId, generationId, documentId }) =>
        recordQuestionFix(operations, { id: fileId, question, generationId, documentId, createdBy: principal.id, now: started }),
    );
    done("admin-to-fix-answer");
    return json({ ok: true, generationId: file.generationId, documentId: file.documentId } satisfies FixAddedResponse, requestId);
  } catch (error) {
    if (error instanceof DraftRefusedError || error instanceof UploadDocumentInDraftError) {
      return json({ code: "CONFLICT", message: error.message, retryable: false, requestId }, requestId, 409);
    }
    throw error;
  }
}

async function draftFor(input: {
  env: FixesEnv;
  operations: OperationsDatabase;
  corpus: SqlExecutor;
  principal: DirectoryRecord;
  question: string;
  askedAfter: string | null;
  signal: AbortSignal;
}): Promise<Omit<DraftAnswerResponse, "askers">> {
  const { env, operations, corpus, principal, question, askedAfter, signal } = input;
  const generationId = await activeGenerationId(corpus);
  // With no library or no model there's nothing to draft from: the admin starts from the question.
  if (!generationId || !env.AI) {
    return { ...emptyDraft(question), sources: [] };
  }
  const ai = withAiHealth(operations, env.AI as WorkersAiRunner);
  const { evidence, documents } = await findPassages({
    corpus: corpus as unknown as CorpusSql,
    vectorize: (env.VECTORIZE as VectorizeIndex | undefined) ?? null,
    ai,
    generationId,
    principal: { userId: principal.id, roles: principal.roles, departments: principal.departments },
    query: askedAfter ? `${askedAfter}\n${question}` : question,
    signal,
  });
  const { model, runner } = answerModel({ ai, chatBackend: resolveChatBackend(env), operations });
  const { title, body, sources } = await draftAnswer(createJsonChat(runner, model.id), { question, askedAfter, evidence, signal });
  return {
    title,
    body,
    sources: sources.map((source) => {
      const document = documents.get(source.documentId!)!;
      return {
        documentId: source.documentId!,
        title: document.title,
        section: source.section,
        text: source.text,
        readers: document.readers,
      };
    }),
  };
}
