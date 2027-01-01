import { requireAdmin } from "../../../../src/lib/auth/admin";
import { readableCatalogRow } from "../../../../src/lib/acl/access";
import { parseRuntimeEnv } from "../../../../src/lib/auth/identity-mode";
import type { DirectoryRecord } from "../../../../src/lib/auth/principal";
import { BoundedIdError, parseBoundedId } from "../../../../src/lib/cf/bounded-id";
import { errorCause, writeOperationalLog } from "../../../../src/lib/cf/operational-log";
import { withRequestId } from "../../../../src/lib/cf/request-id";
import { WorkerNotFoundError, WorkerValidationError } from "../../../../src/lib/cf/worker-errors";
import type {
  DocumentChangeResponse,
  DocumentReadersRequest,
  DraftActionResponse,
  ReindexResponse,
  RollbackResponse,
  SourcesResponse,
  UploadDatesNeeded,
  UploadFileAccepted,
  UploadReaders,
} from "../../../../src/lib/contracts/sources";
import { isReviewOverdue } from "../../../../src/lib/document-dates";
import { draftChecksPerDay, startOfUtcDay } from "../../../../src/lib/ingest/draft-checks";
import { generationNamespace } from "../../../../src/lib/ingest/digests";
import { purgeDiscardedDraft, type IndexContext, type VectorPort } from "../../../../src/lib/ingest/draft-index";
import { deleteUnusedFiles, emptyOldGenerations, RUN_BUDGET } from "../../../../src/lib/ingest/old-generations";
import {
  parseDocumentDates,
  parseUploadRequest,
  readersToAcl,
  MAX_UPLOAD_BYTES,
  type UploadAcl,
} from "../../../../src/lib/ingest/upload-validation";
import {
  activeGenerationId,
  draftIsOpen,
  generationHasCurrentVectors,
  generationIsEmptied,
  getGeneration,
  promoteGeneration,
  rollbackGeneration,
  type AdminChange,
  type SqlExecutor,
} from "../../../../src/lib/store/corpus-d1";
import { loadDraftDocument } from "../../../../src/lib/store/draft-document";
import { requestDocumentChange, requestRecheck, type DocumentChange } from "../../../../src/lib/store/draft-actions";
import {
  assertAcceptsUploads,
  claimDiscard,
  closeDraft,
  discardedDraftsToPurge,
  draftAcceptsWrites,
  DraftRefusedError,
  draftAtRevision,
  draftRevision,
  ensureOpenDraft,
  OLD_MODEL_DRAFT,
  failDraft,
  getDraft,
  getOpenDraft,
} from "../../../../src/lib/store/drafts";
import { settleQuestionFixes } from "../../../../src/lib/store/settle-fixes";
import { GenerationTransitionError } from "../../../../src/lib/store/generations";
import { markSyncPublished, reapExpiredSyncs, unpublishedSyncIds } from "../../../../src/lib/store/connector-syncs";
import { citedDocumentIds } from "../../../../src/lib/store/readable-sources";
import { buildSourcesSummary, buildSourcesView } from "../../../../src/lib/store/sources-view";
import type { OperationsDatabase } from "../../../../src/lib/store/conversations";
import type { DatesRow } from "../../../../src/lib/store/document-catalog";
import {
  assertReplacedDatesChosen,
  createUploadBatch,
  getUploadBatch,
  getUploadFile,
  getUploadStatus,
  recordUploadedObject,
  resolveUploadReplay,
  UploadDatesNeededError,
  UploadDocumentInDraftError,
} from "../../../../src/lib/store/uploads";
import { enqueueJob, publishPendingJobs, r2KeyFor, republishFileJobs, type BucketLike, type QueueLike } from "../draft-files";

export type SourcesEnv = {
  RUNTIME_ENV?: string;
  CORPUS_DB?: unknown;
  /** Names the admins in the Sources history. */
  OPERATIONS_DB?: unknown;
  VECTORIZE?: unknown;
  SOURCES?: BucketLike;
  INGEST_QUEUE?: QueueLike;
};

const MAX_JSON_BYTES = 64 * 1024;

function json(body: unknown, requestId: string, status = 200): Response {
  const response = Response.json(body, { status, headers: withRequestId(new Headers(), requestId) });
  response.headers.set("cache-control", "no-store");
  return response;
}

function boundedId(value: string, label: string): string {
  try {
    return parseBoundedId(decodeURIComponent(value), label);
  } catch (error) {
    if (error instanceof BoundedIdError || error instanceof URIError) {
      throw new WorkerNotFoundError();
    }
    throw error;
  }
}

async function readJson(request: Request): Promise<unknown> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (!Number.isFinite(declared) || declared > MAX_JSON_BYTES) {
    throw new WorkerValidationError();
  }
  const text = await request.text();
  if (text.length > MAX_JSON_BYTES) {
    throw new WorkerValidationError();
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new WorkerValidationError();
  }
}

function requireCorpus(env: SourcesEnv): SqlExecutor {
  if (!env.CORPUS_DB) {
    throw new Error("CORPUS_DB is not bound");
  }
  return env.CORPUS_DB as SqlExecutor;
}

function requireQueue(env: SourcesEnv): QueueLike {
  if (!env.INGEST_QUEUE) {
    throw new Error("INGEST_QUEUE is not bound");
  }
  return env.INGEST_QUEUE;
}

function vectorContext(corpus: SqlExecutor, env: SourcesEnv): IndexContext {
  return { db: corpus, ai: null, vectors: (env.VECTORIZE as VectorPort | undefined) ?? null };
}

/**
 * Tells the people a fix was for once it's live. It never fails the promotion, the discard or the mark it follows:
 * what's left is picked up by the scheduled maintenance.
 */
export async function settleFixes(env: SourcesEnv, corpus: SqlExecutor, requestId: string): Promise<void> {
  const started = Date.now();
  try {
    await settleQuestionFixes(env.OPERATIONS_DB as OperationsDatabase, corpus, started);
  } catch {
    writeOperationalLog({
      requestId,
      operation: "question-fixes-settle",
      status: "error",
      durationMs: Date.now() - started,
      errorCode: "INTERNAL",
    });
  }
}

/**
 * Scheduled upkeep that must not wait for a client request: fails connector
 * syncs past their deadline (and the drafts they linked), republishes sync jobs
 * that never reached the queue, republishes every job intent of the open draft
 * that never reached the queue (a batch expiry job above all, or a never-PUT
 * batch would hold the draft open for ever), and empties discarded drafts,
 * including what a writer that was in flight at the discard added afterwards. It also settles the fixes of questions
 * whose draft went live or whose file failed. Last, it empties generations too old to roll back to and drafts that
 * failed, and deletes stored files nothing uses any more.
 * Idempotent; each run does a bounded amount of work.
 */
export async function runSourcesMaintenance(env: SourcesEnv, now = Date.now()): Promise<void> {
  const corpus = requireCorpus(env);
  const requestId = crypto.randomUUID();
  // A connector fault must not starve the upload upkeep below; the next run tries again.
  try {
    // Reap first, so a dead sync's draft is failed before its jobs would be republished.
    if ((await reapExpiredSyncs(corpus, now)).length > 0) {
      writeOperationalLog({
        requestId,
        operation: "connector-sync-reap",
        status: "error",
        durationMs: Date.now() - now,
        errorCode: "TIMED_OUT",
      });
    }
    if (env.INGEST_QUEUE) {
      for (const syncId of await unpublishedSyncIds(corpus, now)) {
        try {
          await enqueueJob(env.INGEST_QUEUE, syncId);
        } catch {
          writeOperationalLog({
            requestId,
            operation: "connector-sync-enqueue",
            status: "error",
            durationMs: Date.now() - now,
            errorCode: "ENQUEUE_FAILED",
          });
          continue;
        }
        await markSyncPublished(corpus, syncId, now);
      }
    }
  } catch {
    writeOperationalLog({
      requestId,
      operation: "connector-sync-maintenance",
      status: "error",
      durationMs: Date.now() - now,
      errorCode: "INTERNAL",
    });
  }
  if (env.INGEST_QUEUE) {
    const open = await getOpenDraft(corpus);
    if (open) {
      await publishPendingJobs(corpus, env.INGEST_QUEUE, open.generationId, { requestId, started: now }, "maintenance");
      await republishFileJobs(corpus, env.INGEST_QUEUE, open.generationId, { requestId, started: now });
    }
  }
  await settleFixes(env, corpus, requestId);
  const budget = { ...RUN_BUDGET };
  for (const generationId of await discardedDraftsToPurge(corpus)) {
    try {
      await purgeDiscardedDraft(vectorContext(corpus, env), generationId, { now, budget });
    } catch {
      // One stuck draft must not starve the others; the next run tries again.
      writeOperationalLog({
        requestId,
        operation: "admin-draft-purge",
        status: "error",
        durationMs: Date.now() - now,
        errorCode: "PURGE_FAILED",
      });
    }
  }
  const failed = (operation: string) => (error: unknown) =>
    writeOperationalLog({
      requestId,
      operation,
      status: "error",
      durationMs: Date.now() - now,
      errorCode: "PURGE_FAILED",
      cause: errorCause(error),
    });
  await emptyOldGenerations(vectorContext(corpus, env), {
    now,
    budget,
    citedDocuments: (generationId) => citedDocumentIds(env.OPERATIONS_DB as OperationsDatabase, generationId),
    onError: failed("old-generation-empty"),
  }).catch(failed("old-generation-empty"));
  if (env.SOURCES) {
    await deleteUnusedFiles(corpus, env.SOURCES, now).catch(failed("unused-files-delete"));
  }
}

function parseReadersBody(body: unknown): DocumentReadersRequest {
  const record = body as { readers?: unknown; dates?: unknown } | null;
  if (!record || typeof record !== "object" || !record.readers) {
    throw new WorkerValidationError();
  }
  return {
    readers: record.readers as UploadReaders,
    ...(record.dates === undefined ? {} : { dates: parseDocumentDates(record.dates) }),
  };
}

/** A refusal the admin can act on: 409 with a message the screen shows as is. */
function refuse(message: string, requestId: string): Response {
  return json({ code: "CONFLICT", message, retryable: false, requestId }, requestId, 409);
}

/**
 * Why an admin can't change this document through the draft, or null when
 * they can: it must be in the live generation, not private and not synced. A
 * synced document's readers come from its connection, and the next sync would
 * bring a removed one back; once disconnected it's changed like an upload.
 * Unknown documents are 404.
 */
async function changeRefusal(
  corpus: SqlExecutor,
  activeId: string,
  documentId: string,
  change: DocumentChange,
): Promise<string | null> {
  const row = await corpus
    .prepare(
      `SELECT k.access_scope, k.allowed_roles, k.allowed_departments, k.effective_date, k.review_by,
              EXISTS (
                SELECT 1 FROM documents d JOIN synced_sources s ON s.source_id = d.source_id
                WHERE d.id = k.document_id AND s.connected = 1
              ) AS synced
       FROM document_catalog k WHERE k.generation_id = ? AND k.document_id = ?`,
    )
    .bind(activeId, documentId)
    .first<{ access_scope: string; allowed_roles: string; allowed_departments: string; synced: number } & DatesRow>();
  if (!row) {
    throw new WorkerNotFoundError();
  }
  if (row.access_scope === "private") {
    return "Private documents can't be changed here.";
  }
  if (row.synced === 1) {
    return "This document is synced. Change the original, then sync.";
  }
  if (
    change.kind === "readers" &&
    row.access_scope === change.acl.accessScope &&
    JSON.stringify((JSON.parse(row.allowed_roles) as string[]).slice().sort()) === JSON.stringify(change.acl.allowedRoles) &&
    JSON.stringify((JSON.parse(row.allowed_departments) as string[]).slice().sort()) ===
      JSON.stringify(change.acl.allowedDepartments) &&
    (!change.dates ||
      (row.effective_date === change.dates.effectiveDate && row.review_by === change.dates.reviewBy))
  ) {
    return change.dates
      ? "This document already has these readers and dates."
      : "This document already has these readers.";
  }
  return null;
}

const DRAFT_CHANGED = "The draft changed since you opened this page. Look at it again first.";

/** The draft's revision the admin saw when they confirmed. */
function parseRevision(body: unknown): number {
  const revision = (body as { revision?: unknown } | null)?.revision;
  if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0) {
    throw new WorkerValidationError();
  }
  return revision;
}

/** The same day a year on, as YYYY-MM-DD. 29 February becomes 28 February. */
function yearFrom(now: number): string {
  const date = new Date(now);
  const month = date.getUTCMonth();
  date.setUTCFullYear(date.getUTCFullYear() + 1);
  if (date.getUTCMonth() !== month) {
    date.setUTCDate(0);
  }
  return date.toISOString().slice(0, 10);
}

/**
 * "Still correct": a document past its Review by date is due again in a year; its readers and Effective date stay.
 * Saying so takes reading it, so a document this admin can't read is unknown to them.
 */
async function reviewedChange(
  corpus: SqlExecutor,
  generationId: string,
  principal: DirectoryRecord,
  documentId: string,
  now: number,
): Promise<DocumentChange> {
  const readable = readableCatalogRow({ userId: principal.id, roles: principal.roles, departments: principal.departments });
  const row = await corpus
    .prepare(
      `SELECT c.access_scope, c.allowed_roles, c.allowed_departments, c.effective_date, c.review_by
       FROM document_catalog c WHERE c.generation_id = ? AND c.document_id = ? AND ${readable.sql}`,
    )
    .bind(generationId, documentId, ...readable.params)
    .first<{ access_scope: string; allowed_roles: string; allowed_departments: string } & DatesRow>();
  if (!row || row.access_scope === "private") {
    throw new WorkerNotFoundError();
  }
  if (!isReviewOverdue(row.review_by, now)) {
    throw new WorkerValidationError("This document isn't past its Review by date.");
  }
  return {
    kind: "readers",
    acl: {
      accessScope: row.access_scope as UploadAcl["accessScope"],
      allowedRoles: JSON.parse(row.allowed_roles) as string[],
      allowedDepartments: JSON.parse(row.allowed_departments) as string[],
    },
    dates: { effectiveDate: row.effective_date, reviewBy: yearFrom(now) },
  };
}

/** Ledger vectors sampled per rollback check: enough to tell a kept namespace from a purged one. */
const ROLLBACK_VECTOR_SAMPLE = 20;

/**
 * True when the generation's vectors are still in the index, so retrieval can
 * search it again. A generation that was never embedded (keyword-only) and an
 * environment with no index have nothing to check. Rollback only moves a
 * pointer: the vectors it relies on must be there already.
 */
async function vectorsRetained(corpus: SqlExecutor, env: SourcesEnv, generationId: string): Promise<boolean> {
  const vectors = env.VECTORIZE as Partial<VectorPort> | undefined;
  const embedded = await corpus
    .prepare(`SELECT 1 AS n FROM vector_mutations WHERE generation_id = ? AND mutation_id NOT LIKE 'seed-%' LIMIT 1`)
    .bind(generationId)
    .first<{ n: number }>();
  if (!embedded || !vectors?.getByIds) {
    return true;
  }
  const sample = await corpus
    .prepare(`SELECT vector_id FROM chunks WHERE generation_id = ? ORDER BY id LIMIT ?`)
    .bind(generationId, ROLLBACK_VECTOR_SAMPLE)
    .all<{ vector_id: string }>();
  if (sample.results.length === 0) {
    return true;
  }
  const namespace = await generationNamespace(generationId);
  const found = await vectors.getByIds(sample.results.map((row) => row.vector_id));
  const present = new Set(found.filter((vector) => vector.namespace === namespace).map((vector) => vector.id));
  return sample.results.every((row) => present.has(row.vector_id));
}

type NameLookup = {
  prepare(query: string): { bind(...values: unknown[]): { all<T>(): Promise<{ results: T[] }> } };
};

/** Replaces the principal ids of who promoted a past generation with their names, where known. */
async function withAdminNames(view: SourcesResponse, env: SourcesEnv): Promise<SourcesResponse> {
  const ids = [...new Set(view.pastGenerations.map((generation) => generation.promotedBy).filter((id) => id !== null))];
  const operations = env.OPERATIONS_DB as NameLookup | undefined;
  const names = new Map<string, string>();
  if (ids.length > 0 && operations) {
    const rows = await operations
      .prepare(`SELECT id, name FROM auth_users WHERE id IN (${ids.map(() => "?").join(", ")})`)
      .bind(...ids)
      .all<{ id: string; name: string }>();
    for (const row of rows.results) {
      names.set(row.id, row.name);
    }
  }
  return {
    ...view,
    // An id with no account (a service or the loopback operator) is not shown.
    pastGenerations: view.pastGenerations.map((generation) => ({
      ...generation,
      promotedBy: generation.promotedBy ? (names.get(generation.promotedBy) ?? null) : null,
    })),
  };
}

/**
 * Sources, uploads and the draft pipeline. Admin only: index.ts gates `/admin/`
 * before dispatch and every handler here asserts it again. Returns null for
 * paths it does not own.
 */
export async function handleAdminSourcesRoute(input: RouteInput): Promise<Response | null> {
  try {
    return await routeAdminSources(input);
  } catch (error) {
    if (error instanceof DraftRefusedError) {
      return refuse(error.message, input.requestId);
    }
    throw error;
  }
}

type RouteInput = {
  request: Request;
  path: string;
  env: SourcesEnv;
  principal: DirectoryRecord;
  requestId: string;
  started: number;
};

async function routeAdminSources(input: RouteInput): Promise<Response | null> {
  const { request, path, env, principal, requestId, started } = input;
  const method = request.method;
  const putFile = path.match(/^\/admin\/uploads\/([^/]+)\/files\/([^/]+)$/);
  const batchStatus = path.match(/^\/admin\/uploads\/([^/]+)$/);
  const draftAction = path.match(/^\/admin\/drafts\/([^/]+)\/(promote|discard|recheck)$/);
  const draftDocument = path.match(/^\/admin\/drafts\/([^/]+)\/documents\/([^/]+)$/);
  const documentAction = path.match(/^\/admin\/documents\/([^/]+)\/(remove|readers|reviewed)$/);
  const rollbackAction = path.match(/^\/admin\/generations\/([^/]+)\/rollback$/);
  const owned =
    (path === "/admin/uploads" && method === "POST") ||
    (putFile && method === "PUT") ||
    (batchStatus && method === "GET") ||
    ((path === "/admin/sources" || path === "/admin/sources/summary") && method === "GET") ||
    (draftAction && method === "POST") ||
    (draftDocument && method === "GET") ||
    (documentAction && method === "POST") ||
    (rollbackAction && method === "POST") ||
    (path === "/admin/reindex" && method === "POST");
  if (!owned) {
    return null;
  }
  requireAdmin(principal);
  const done = (operation: string) =>
    writeOperationalLog({
      requestId,
      principalKind: principal.kind,
      operation,
      status: "ok",
      durationMs: Date.now() - started,
    });
  const corpus = requireCorpus(env);
  const by: AdminChange = { adminPrincipalId: principal.id, requestId };

  if (path === "/admin/sources") {
    const view = await withAdminNames(await buildSourcesView(corpus), env);
    done("admin-sources");
    return json(view, requestId);
  }

  if (path === "/admin/sources/summary") {
    const summary = await buildSourcesSummary(corpus);
    done("admin-sources-summary");
    return json(summary, requestId);
  }

  if (draftDocument) {
    const reader = { userId: principal.id, roles: principal.roles, departments: principal.departments };
    const draftId = boundedId(draftDocument[1], "draft id");
    const response = await loadDraftDocument(corpus, draftId, reader, boundedId(draftDocument[2], "document id"));
    done("admin-draft-document");
    return json(response, requestId);
  }

  if (documentAction) {
    const documentId = boundedId(documentAction[1], "document id");
    const activeId = await activeGenerationId(corpus);
    if (!activeId) {
      throw new WorkerNotFoundError();
    }
    let change: DocumentChange = { kind: "remove" };
    if (documentAction[2] === "readers") {
      const { readers, dates } = parseReadersBody(await readJson(request));
      change = { kind: "readers", acl: readersToAcl(readers), ...(dates ? { dates } : {}) };
    }
    if (documentAction[2] === "reviewed") {
      change = await reviewedChange(corpus, activeId, principal, documentId, started);
    }
    const queue = requireQueue(env);
    const refusal = await changeRefusal(corpus, activeId, documentId, change);
    if (refusal) {
      return refuse(refusal, requestId);
    }
    const { draft } = await ensureOpenDraft(corpus, { kind: "upload", createdBy: principal.id });
    // Another draft went live in between: what was read above, readers included, may no longer be the document.
    if (draft.baseGenerationId !== activeId) {
      return refuse("The live documents changed just now. Try again.", requestId);
    }
    const outcome = await requestDocumentChange(corpus, {
      generationId: draft.generationId,
      documentId,
      change,
      by,
    });
    if (outcome.status === "refused") {
      return refuse(
        outcome.reason === "document_in_draft"
          ? "The open draft already changes this document. Promote or discard it first."
          : draft.kind === "reindex"
            ? "A re-index draft is open. Promote or discard it first."
            : "The draft just closed. Try again.",
        requestId,
      );
    }
    await publishPendingJobs(corpus, queue, draft.generationId, { requestId, started });
    done(`admin-document-${change.kind}`);
    return json(
      {
        ok: true,
        generationId: draft.generationId,
        actionId: outcome.actionId,
        ...(change.kind === "readers" && change.dates ? { dates: change.dates } : {}),
      } satisfies DocumentChangeResponse,
      requestId,
    );
  }

  if (rollbackAction) {
    const generationId = boundedId(rollbackAction[1], "generation id");
    const target = await getGeneration(corpus, generationId);
    if (!target) {
      throw new WorkerNotFoundError();
    }
    if (await draftIsOpen(corpus)) {
      return refuse("A draft is open. Promote or discard it before you roll back.", requestId);
    }
    if (target.state !== "archived") {
      return refuse("Only a past generation can be rolled back to.", requestId);
    }
    if (await generationIsEmptied(corpus, generationId)) {
      return refuse("This generation is too old: its documents were deleted to save space.", requestId);
    }
    if (!(await generationHasCurrentVectors(corpus, generationId))) {
      return refuse(
        "This generation was indexed with a search model the app no longer uses, so it can't go live again. To bring a document back, upload it again.",
        requestId,
      );
    }
    if (!(await vectorsRetained(corpus, env, generationId))) {
      return refuse("This generation's search index is gone, so it can't serve readers. Re-index instead.", requestId);
    }
    try {
      await rollbackGeneration(corpus, generationId, Date.now(), by);
    } catch (error) {
      if (error instanceof GenerationTransitionError) {
        return refuse("Sources changed while rolling back. Nothing was changed. Try again.", requestId);
      }
      throw error;
    }
    done("admin-generation-rollback");
    return json({ ok: true, generationId } satisfies RollbackResponse, requestId);
  }

  if (path === "/admin/uploads") {
    const body = parseUploadRequest(await readJson(request));
    const acl = readersToAcl(body.readers);
    const queue = requireQueue(env);
    const request_ = {
      createdBy: principal.id,
      acl,
      idempotencyKey: body.idempotencyKey,
      files: body.files,
      dates: body.dates,
      replacedDates: body.replacedDates,
    };
    // A replay is answered from what it created. It never opens a draft or
    // queues a job of its own; it only finishes a publish the first attempt lost.
    const replay = await resolveUploadReplay(corpus, request_);
    if (replay) {
      await publishPendingJobs(corpus, queue, replay.generationId, { requestId, started });
      done("admin-uploads-replay");
      return json({ batchId: replay.batchId, files: replay.files }, requestId);
    }
    let generationId: string;
    let batch: Awaited<ReturnType<typeof createUploadBatch>>;
    try {
      // Asked against the live generation first, so a question opens no draft; the store asks again against the draft's base.
      await assertReplacedDatesChosen(corpus, await activeGenerationId(corpus), request_);
      const { draft } = await ensureOpenDraft(corpus, { kind: "upload", createdBy: principal.id });
      assertAcceptsUploads(draft);
      generationId = draft.generationId;
      // Rows first, queue second: a job must never start before the files it waits for exist.
      batch = await createUploadBatch(corpus, { generationId, ...request_, requestId });
    } catch (error) {
      if (error instanceof UploadDatesNeededError) {
        done("admin-uploads-dates-needed");
        return json({ datesNeeded: error.datesNeeded } satisfies UploadDatesNeeded, requestId);
      }
      if (error instanceof UploadDocumentInDraftError) {
        // The one validation failure the admin can act on, so its message is shown.
        return json(
          { code: "VALIDATION_FAILED", reason: error.reason, message: error.message, retryable: false, requestId },
          requestId,
          400,
        );
      }
      throw error;
    }
    await publishPendingJobs(corpus, queue, generationId, { requestId, started });
    done("admin-uploads-create");
    return json(batch, requestId);
  }

  if (putFile) {
    const batchId = boundedId(putFile[1], "batch id");
    const fileId = boundedId(putFile[2], "file id");
    const file = await getUploadFile(corpus, fileId);
    const batch = file && file.batch_id === batchId ? await getUploadBatch(corpus, batchId) : null;
    if (!file || !batch) {
      throw new WorkerNotFoundError();
    }
    const declared = Number(request.headers.get("content-length") ?? "");
    if (
      !Number.isInteger(declared) ||
      declared !== file.byte_size ||
      declared < 1 ||
      declared > MAX_UPLOAD_BYTES ||
      !request.body ||
      file.stage !== "parsing" ||
      !(await draftAcceptsWrites(corpus, batch.generation_id))
    ) {
      throw new WorkerValidationError();
    }
    if (!env.SOURCES) {
      throw new Error("SOURCES is not bound");
    }
    const queue = requireQueue(env);
    const key = r2KeyFor(batch.generation_id, batchId, fileId);
    // A fixed-length stream gives R2 the length up front without buffering the
    // body, and errors if the body is shorter or longer than declared.
    const { readable, writable } = new FixedLengthStream(declared);
    const pump = request.body.pipeTo(writable);
    pump.catch(() => undefined);
    try {
      const stored = await env.SOURCES.put(key, readable, {
        httpMetadata: { contentType: "application/octet-stream" },
      });
      await pump;
      if (!stored || stored.size !== declared) {
        throw new WorkerValidationError();
      }
    } catch (error) {
      await env.SOURCES.delete(key).catch(() => undefined);
      throw error instanceof WorkerValidationError ? error : new WorkerValidationError();
    }
    if (!(await recordUploadedObject(corpus, fileId, key))) {
      // The file expired or its draft closed while the bytes were streaming.
      await env.SOURCES.delete(key).catch(() => undefined);
      throw new WorkerValidationError();
    }
    await publishPendingJobs(corpus, queue, batch.generation_id, { requestId, started });
    await enqueueJob(queue, fileId);
    done("admin-uploads-put");
    return json({ ok: true, stage: "parsing" } satisfies UploadFileAccepted, requestId);
  }

  if (batchStatus) {
    const status = await getUploadStatus(corpus, boundedId(batchStatus[1], "batch id"));
    done("admin-uploads-status");
    return json(status, requestId);
  }

  if (path === "/admin/reindex") {
    const queue = requireQueue(env);
    if (!(await activeGenerationId(corpus))) {
      throw new WorkerValidationError();
    }
    const { draft, created } = await ensureOpenDraft(corpus, {
      kind: "reindex",
      createdBy: principal.id,
      audit: { ...by, action: "draft.reindex" },
    });
    if (!created) {
      return refuse("A draft is open. Promote or discard it before you re-index.", requestId);
    }
    await publishPendingJobs(corpus, queue, draft.generationId, { requestId, started });
    done("admin-reindex");
    return json({ ok: true, generationId: draft.generationId } satisfies ReindexResponse, requestId);
  }

  // /admin/drafts/:id/(promote|discard|recheck)
  const generationId = boundedId(draftAction![1], "draft id");
  const draft = await getDraft(corpus, generationId);
  if (!draft) {
    throw new WorkerNotFoundError();
  }
  const generation = await getGeneration(corpus, generationId);

  if (draftAction![2] === "recheck") {
    const queue = requireQueue(env);
    const now = Date.now();
    // Its search check can't pass, however often it runs.
    if (!(await generationHasCurrentVectors(corpus, generationId))) {
      return refuse(OLD_MODEL_DRAFT, requestId);
    }
    const outcome = await requestRecheck(corpus, {
      generationId,
      by,
      budget: { since: startOfUtcDay(now), limit: draftChecksPerDay(parseRuntimeEnv(env.RUNTIME_ENV)) },
      now,
    });
    if (outcome.status === "refused") {
      return refuse(
        outcome.reason === "budget"
          ? "Today's checks are used up. Try again tomorrow."
          : "Only checks that failed because search wasn't ready can run again.",
        requestId,
      );
    }
    await publishPendingJobs(corpus, queue, generationId, { requestId, started });
    done("admin-draft-recheck");
    return json({ ok: true, generationId } satisfies DraftActionResponse, requestId);
  }

  // An admin confirms the draft they saw. Someone may have added to it since, and its checks passed again.
  const revision = parseRevision(await readJson(request));
  const changedSince = async () => (await draftRevision(corpus, generationId)) !== revision;

  if (draftAction![2] === "promote") {
    if (generation?.state === "active") {
      // A previous promote landed but the draft row was not closed yet.
      await closeDraft(corpus, generationId);
      await settleFixes(env, corpus, requestId);
      return json({ ok: true, generationId } satisfies DraftActionResponse, requestId);
    }
    if (await changedSince()) {
      return refuse(DRAFT_CHANGED, requestId);
    }
    const checks = await corpus
      .prepare(`SELECT status, reconciled, acl_leaks FROM draft_checks WHERE generation_id = ?`)
      .bind(generationId)
      .first<{ status: string; reconciled: number; acl_leaks: number | null }>();
    if (
      draft.closedAt !== null ||
      generation?.state !== "ready" ||
      checks?.status !== "passed" ||
      checks.reconciled !== 1 ||
      checks.acl_leaks !== 0
    ) {
      throw new WorkerValidationError("This draft hasn't passed its checks.");
    }
    if (!(await generationHasCurrentVectors(corpus, generationId))) {
      return refuse(OLD_MODEL_DRAFT, requestId);
    }
    try {
      await promoteGeneration(corpus, generationId, Date.now(), by, null, draftAtRevision(generationId, revision));
    } catch (error) {
      if (error instanceof GenerationTransitionError) {
        throw new WorkerValidationError("This draft hasn't passed its checks.");
      }
      throw error;
    }
    if (await changedSince()) {
      return refuse(DRAFT_CHANGED, requestId);
    }
    // The promotion is conditional on the draft still being ready, so a discard
    // that landed first leaves it a no-op. Only report success if it took effect.
    if ((await activeGenerationId(corpus)) !== generationId) {
      throw new WorkerValidationError("This draft hasn't passed its checks.");
    }
    await closeDraft(corpus, generationId);
    await settleFixes(env, corpus, requestId);
    done("admin-draft-promote");
    return json({ ok: true, generationId } satisfies DraftActionResponse, requestId);
  }

  // discard: claim the draft atomically, then remove what it holds. Nothing is
  // deleted unless the claim succeeded, so a promotion that wins the race (or a
  // live generation) is never touched. The claim also stops further writes.
  if (!(await claimDiscard(corpus, generationId, Date.now(), by, revision))) {
    if (await changedSince()) {
      return refuse(DRAFT_CHANGED, requestId);
    }
    throw new WorkerValidationError();
  }
  await settleFixes(env, corpus, requestId);
  // Rows and vectors go now. The vector ids stay as tombstones until the
  // scheduled maintenance deletes them once more, after any writer that was in
  // flight at the claim can no longer upsert one.
  await purgeDiscardedDraft(vectorContext(corpus, env), generationId, { deleteVectorsNow: true });
  done("admin-draft-discard");
  return json({ ok: true, generationId } satisfies DraftActionResponse, requestId);
}
