import type { Principal } from "../../../../src/lib/acl/access";
import type { CitedRetrievalResult } from "../../../../src/lib/answer/contract";
import { requireAdmin } from "../../../../src/lib/auth/admin";
import type { DirectoryRecord } from "../../../../src/lib/auth/principal";
import { parseBoundedId } from "../../../../src/lib/cf/bounded-id";
import { writeOperationalLog } from "../../../../src/lib/cf/operational-log";
import { withRequestId } from "../../../../src/lib/cf/request-id";
import { WorkerNotFoundError, WorkerValidationError } from "../../../../src/lib/cf/worker-errors";
import { REQUEST_WORDING_MAX_CHARS } from "../../../../src/lib/contracts/document-requests";
import type { DocumentReaders } from "../../../../src/lib/contracts/library";
import type { QuestionLimit } from "../../../../src/lib/contracts/question-limits";
import { UPLOAD_MAX_BYTES, type UploadReaders } from "../../../../src/lib/contracts/sources";
import {
  ANSWER_BODY_MAX,
  ANSWER_TITLE_MAX,
  fixMax,
  type AddAnswerBody,
  type AddFixBody,
  type DraftAnswerBody,
  type DraftAnswerResponse,
  type ConflictSideView,
  type FixAddedResponse,
  type FixSource,
  type MarkFixedResponse,
  type NotAConflictResponse,
  type RecentChangesResponse,
  type ReplacementBody,
  type ReplacementResponse,
  type SuggestFixBody,
  type StartCheckResponse,
  type SuggestFixResponse,
  type ToFixConflict,
} from "../../../../src/lib/contracts/to-fix";
import type { WorkersAiRunner } from "../../../../src/lib/embeddings/workers-ai-embed";
import { newBlanks } from "../../../../src/lib/fix/blanks";
import { draftAnswer, emptyDraft, withoutLabels } from "../../../../src/lib/fix/draft-answer";
import { newFileName } from "../../../../src/lib/fix/file-name";
import { findPassages, loadFoundDocuments, type FoundDocument } from "../../../../src/lib/fix/find-passages";
import { reachesPast } from "../../../../src/lib/fix/readers";
import { badAnswer, disagreement, suggestFix, unchangedFix, type FixPassage } from "../../../../src/lib/fix/suggest-fix";
import { loadTargetDocument, type TargetDocument } from "../../../../src/lib/fix/target-document";
import { parseDocumentDates, parseUploadFile, readersToAcl } from "../../../../src/lib/ingest/upload-validation";
import { withAiHealth } from "../../../../src/lib/models/ai-health-wrap";
import { answerModel } from "../../../../src/lib/models/answer-model";
import { createJsonChat } from "../../../../src/lib/models/json-chat";
import { modelRunner, type ModelBackendEnv } from "../../../../src/lib/models/model-backend";
import type { CorpusSql, VectorizeIndex } from "../../../../src/lib/retrieve/cloudflare-pipeline";
import type { OperationsDatabase } from "../../../../src/lib/store/conversations";
import { activeGenerationId, type SqlExecutor } from "../../../../src/lib/store/corpus-d1";
import { normalizeRequestQuestion } from "../../../../src/lib/store/document-requests";
import { checkViewOf, draftTarget, finishConflictScan, pairIdOf, startConflictScan, type ScanTarget } from "../../../../src/lib/store/conflicts";
import { getOpenDraft } from "../../../../src/lib/store/drafts";
import { loadRecentChanges, markQuestionFixed } from "../../../../src/lib/store/recent-changes";
import { dismissConflict, loadAskers, loadConflictItems, loadReasons, recordQuestionFix } from "../../../../src/lib/store/to-fix";
import { UploadDocumentInDraftError, UploadNameTakenError } from "../../../../src/lib/store/uploads";
import {
  DOCUMENT_CHANGED,
  DraftRefusedError,
  enqueueJob,
  openDraftFile,
  publishPendingJobs,
  storeTextFile,
  type BucketLike,
  type NewDraftFile,
  type QueueLike,
  type RequestLog,
} from "../draft-files";
import { limitsHold, refusedBy } from "../../../../src/lib/store/question-counts";
import { settleFixes } from "./admin-sources";

export type FixesEnv = ModelBackendEnv & {
  OPERATIONS_DB: unknown;
  CORPUS_DB?: unknown;
  VECTORIZE?: unknown;
  SOURCES?: BucketLike;
  DEMO_MODE?: string;
  IDENTITY_MODE?: string;
  INGEST_QUEUE?: QueueLike;
};

function json(body: unknown, requestId: string, status = 200): Response {
  const response = Response.json(body, { status, headers: withRequestId(new Headers(), requestId) });
  response.headers.set("cache-control", "no-store");
  return response;
}

type Body = Record<string, unknown>;

async function readBody(request: Request): Promise<Body> {
  const body: unknown = await request.json().catch(() => null);
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    throw new WorkerValidationError();
  }
  return body as Body;
}

function parseQuestion(value: unknown): string {
  if (typeof value !== "string" || value.length > REQUEST_WORDING_MAX_CHARS || !normalizeRequestQuestion(value)) {
    throw new WorkerValidationError();
  }
  return value.trim();
}

function parseKey(value: unknown): string {
  return parseBoundedId(value, "idempotency key");
}

const parseVersion = (value: unknown): string => parseBoundedId(value, "document version");

/** `before` is the wording being replaced: a blank a document already has, like a template's, may stay. */
function refuseBlanks(texts: string[], before = ""): void {
  if (texts.some((text) => newBlanks(text, before).length > 0)) {
    throw new WorkerValidationError("Fill in or remove every blank first.");
  }
}

function parseDraftBody(body: Body): DraftAnswerBody {
  return {
    question: parseQuestion(body.question),
    askedAfter: body.askedAfter === null ? null : parseQuestion(body.askedAfter),
  };
}

function parseAnswerBody(body: Body): AddAnswerBody {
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
  refuseBlanks([heading, content]);
  return {
    question: parseQuestion(body.question),
    title: heading,
    body: content,
    readers: body.readers as UploadReaders,
    dates: parseDocumentDates(body.dates),
    idempotencyKey: parseKey(body.idempotencyKey),
  };
}

function parseSuggestBody(body: Body): SuggestFixBody {
  const documentId = parseBoundedId(body.documentId, "document id");
  if ((body.question === null) === (body.conflictId === null)) {
    throw new WorkerValidationError();
  }
  return body.question === null
    ? { documentId, question: null, conflictId: parseBoundedId(body.conflictId, "conflict id") }
    : { documentId, question: parseQuestion(body.question), conflictId: null };
}

function parseFixBody(body: Body): AddFixBody {
  const { at, before, after } = body;
  if (
    typeof at !== "number" ||
    !Number.isSafeInteger(at) ||
    at < 0 ||
    typeof before !== "string" ||
    before.length === 0 ||
    // With no passage to point at, `before` is the whole document, so only an upload's own limit bounds it.
    before.length > UPLOAD_MAX_BYTES ||
    typeof after !== "string" ||
    after.length > fixMax(before)
  ) {
    throw new WorkerValidationError();
  }
  refuseBlanks([after], before);
  if (after.trim() === before.trim()) {
    throw new WorkerValidationError("Change the wording first.");
  }
  return { ...parseSuggestBody(body), version: parseVersion(body.version), at, before, after, idempotencyKey: parseKey(body.idempotencyKey) };
}

function parseReplacementBody(body: Body): ReplacementBody {
  return {
    ...parseSuggestBody(body),
    version: parseVersion(body.version),
    file: parseUploadFile(body.file),
    idempotencyKey: parseKey(body.idempotencyKey),
  };
}

function bound<T>(value: T | undefined, name: string): T {
  if (!value) {
    throw new Error(`${name} is not bound`);
  }
  return value;
}

/** What every route here works with. */
type Work = {
  env: FixesEnv;
  /** Null when the admin writes alone. */
  models: WorkersAiRunner | null;
  operations: OperationsDatabase;
  corpus: SqlExecutor;
  admin: Principal;
  log: RequestLog;
  signal: AbortSignal;
};

const NAME_TRIES = 5;
const NOTHING_WAITS = "Nobody is waiting on this question any more.";
const CHANGED_AT_SOURCE = "This document comes from a connected source. Change it there, then sync.";

const HANDLERS = {
  "/admin/to-fix/draft": async (work: Work, body: Body): Promise<DraftAnswerResponse> => {
    const { question, askedAfter } = parseDraftBody(body);
    const [askers, drafted] = await Promise.all([
      loadAskers(work.operations, question, work.log.started),
      withinLimits(work, (allowed) => draftFor(allowed, question, askedAfter)),
    ]);
    return { ...drafted, askers };
  },

  "/admin/to-fix/answer": async (work: Work, body: Body): Promise<FixAddedResponse> => {
    const { question, title, body: text, readers, dates, idempotencyKey } = parseAnswerBody(body);
    const acl = readersToAcl(readers);
    for (let tries = 1; ; tries += 1) {
      const name = await newFileName(work.corpus, title, idempotencyKey);
      try {
        return await addText(work, question, `# ${title}\n\n${text}\n`, { name, acl, dates, idempotencyKey });
      } catch (error) {
        // Another document took the name since. A new one never replaces it, so it gets the next number.
        if (!(error instanceof UploadNameTakenError) || tries === NAME_TRIES) {
          throw error;
        }
      }
    }
  },

  "/admin/to-fix/suggest": async (work: Work, body: Body): Promise<SuggestFixResponse> => {
    const { question, conflictId, documentId } = parseSuggestBody(body);
    const target = await loadTarget(work, documentId);
    return withinLimits(work, (allowed) =>
      question === null ? settleConflict(allowed, conflictId, target) : suggestFor(allowed, question, target),
    );
  },

  "/admin/to-fix/fix": async (work: Work, body: Body): Promise<FixAddedResponse> => {
    const { question, documentId, version, at, before, after, idempotencyKey } = parseFixBody(body);
    const target = await loadTarget(work, documentId);
    if (target.route !== "edit") {
      throw new DraftRefusedError(target.route === "source" ? CHANGED_AT_SOURCE : "This document needs a corrected file.");
    }
    const end = at + before.length;
    if (target.version !== version || target.body.slice(at, end) !== before) {
      throw new DraftRefusedError(DOCUMENT_CHANGED);
    }
    const text = `${target.body.slice(0, at)}${after}${target.body.slice(end)}\n`;
    return addText(work, question, text, { name: target.fileName, acl: target.acl, replaces: { documentId, generationId: target.generationId }, idempotencyKey });
  },

  "/admin/to-fix/replacement": async (work: Work, body: Body): Promise<ReplacementResponse> => {
    const { question, documentId, version, file, idempotencyKey } = parseReplacementBody(body);
    const target = await loadTarget(work, documentId);
    if (target.route === "source") {
      throw new DraftRefusedError(CHANGED_AT_SOURCE);
    }
    if (target.version !== version) {
      throw new DraftRefusedError(DOCUMENT_CHANGED);
    }
    const queue = bound(work.env.INGEST_QUEUE, "INGEST_QUEUE");
    const opened = await openFile(work, question, { ...file, acl: target.acl, replaces: { documentId, generationId: target.generationId }, idempotencyKey });
    await publishPendingJobs(work.corpus, queue, opened.generationId, work.log);
    return { ok: true, ...opened };
  },

  "/admin/to-fix/changes": async (work: Work, body: Body): Promise<RecentChangesResponse> => {
    const { people, changes } = await changesFor(work, parseQuestion(body.question));
    return { people, changes: changes.map(({ generationId: _, ...change }) => change) };
  },

  "/admin/to-fix/fixed": async (work: Work, body: Body): Promise<MarkFixedResponse> => {
    const { env, operations, corpus, admin, log } = work;
    const fileId = parseBoundedId(body.fileId, "file id");
    const { key, changes } = await changesFor(work, parseQuestion(body.question));
    const change = changes.find((item) => item.fileId === fileId);
    if (!change) {
      throw new DraftRefusedError("That document changed again, or someone asked since. Pick it again.");
    }
    if (change.readable === 0) {
      throw new DraftRefusedError("Nobody who asked can read this document.");
    }
    await markQuestionFixed(operations, {
      key,
      change,
      by: { adminPrincipalId: admin.userId, requestId: log.requestId },
      now: log.started,
    });
    if (change.liveAt === null) {
      return { ok: true, live: false };
    }
    await settleFixes(env, corpus, log.requestId);
    return { ok: true, live: true };
  },

  "/admin/to-fix/check": async (work: Work, body: Body): Promise<StartCheckResponse> => {
    const draftId = body.draftId === null ? null : parseBoundedId(body.draftId, "draft id");
    const { corpus, admin, log } = work;
    const target = await checkTarget(corpus, draftId);
    const queue = bound(work.env.INGEST_QUEUE, "INGEST_QUEUE");
    const start = await startConflictScan(corpus, { target, principal: admin, now: log.started });
    if (start.status === "busy" || start.status === "budget") {
      throw new DraftRefusedError(
        start.status === "busy" ? "A check is already running. Try again in a few minutes." : "Today's checks are used up. Try again tomorrow.",
      );
    }
    if (start.status === "started") {
      try {
        await enqueueJob(queue, start.scan.id);
      } catch (error) {
        await finishConflictScan(corpus, start.scan.id, { status: "failed", unchecked: 0, overLimit: 0 });
        throw error;
      }
    }
    return { check: checkViewOf(start.scan) };
  },

  "/admin/to-fix/not-a-conflict": async (work: Work, body: Body): Promise<NotAConflictResponse> => {
    const { conflict } = await findConflict(work, parseBoundedId(body.id, "conflict id"));
    const { operations, admin, log } = work;
    await dismissConflict(operations, {
      // The two passages, so every clash between them goes, one a later check finds included.
      id: pairIdOf(conflict.id),
      by: { adminPrincipalId: admin.userId, requestId: log.requestId },
      now: log.started,
    });
    return { ok: true };
  },
};

async function changesFor({ operations, corpus, admin, log }: Work, question: string) {
  const found = await loadRecentChanges({ operations, corpus, principal: admin, question, now: log.started });
  if (!found) {
    throw new DraftRefusedError(NOTHING_WAITS);
  }
  return found;
}

/** What a check compares: the live library, or the open draft once its checks passed. */
async function checkTarget(corpus: SqlExecutor, draftId: string | null): Promise<ScanTarget> {
  if (draftId === null) {
    const generationId = await activeGenerationId(corpus);
    if (!generationId) {
      throw new WorkerNotFoundError();
    }
    return { scope: "library", generationId };
  }
  const target = await draftTarget(corpus, draftId);
  if (!target) {
    throw new DraftRefusedError("This draft hasn't passed its checks.");
  }
  return target;
}

/**
 * Writing what the knowledge is missing and correcting what it has wrong. A draft or a suggestion is made only from
 * passages this admin can read, and what an admin accepts joins the open draft like an uploaded file: nothing reaches
 * readers before a person promotes it. Returns null for paths it does not own.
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
  if (request.method !== "POST" || !Object.hasOwn(HANDLERS, path)) {
    return null;
  }
  requireAdmin(principal);
  const work: Work = {
    env,
    models: modelRunner(env) ?? null,
    operations: env.OPERATIONS_DB as OperationsDatabase,
    corpus: bound(env.CORPUS_DB, "CORPUS_DB") as SqlExecutor,
    admin: { userId: principal.id, roles: principal.roles, departments: principal.departments },
    log: { requestId, started },
    signal: request.signal,
  };
  let response: unknown;
  try {
    response = await HANDLERS[path as keyof typeof HANDLERS](work, await readBody(request));
  } catch (error) {
    if (error instanceof DraftRefusedError) {
      return json({ code: "CONFLICT", message: error.message, retryable: false, requestId }, requestId, 409);
    }
    throw error;
  }
  writeOperationalLog({
    requestId,
    principalKind: principal.kind,
    operation: path.slice(1).replaceAll("/", "-"),
    status: "ok",
    durationMs: Date.now() - started,
  });
  return json(response, requestId);
}

type FileInput = Omit<NewDraftFile, "createdBy" | "requestId">;

/** Opens a file in the draft and notes which question it answers, if any, before anything can index it. */
async function openFile({ corpus, operations, admin, log }: Work, question: string | null, file: FileInput) {
  const createdBy = admin.userId;
  const opened = await openDraftFile(corpus, { ...file, createdBy, requestId: log.requestId }).catch((error: unknown) => {
    throw error instanceof UploadDocumentInDraftError
      ? new DraftRefusedError("The open draft already changes this document. Promote or discard it first.")
      : error;
  });
  const { fileId: id, generationId, documentId } = opened;
  if (question !== null) {
    await recordQuestionFix(operations, { id, question, generationId, documentId, createdBy, now: log.started });
  }
  return opened;
}

async function addText(work: Work, question: string | null, text: string, file: Omit<FileInput, "size">): Promise<FixAddedResponse> {
  const { env, corpus, log } = work;
  const store = { corpus, queue: bound(env.INGEST_QUEUE, "INGEST_QUEUE"), bucket: bound(env.SOURCES, "SOURCES") };
  const bytes = new TextEncoder().encode(text);
  const opened = await openFile(work, question, { ...file, size: bytes.byteLength });
  await storeTextFile(store, opened, bytes, log);
  return { ok: true, generationId: opened.generationId, documentId: opened.documentId };
}

async function loadTarget({ corpus, admin }: Work, documentId: string): Promise<TargetDocument> {
  const generationId = await activeGenerationId(corpus);
  if (!generationId) {
    throw new WorkerNotFoundError();
  }
  return loadTargetDocument(corpus, generationId, admin, documentId);
}

/**
 * One draft or suggestion counts as one of the admin's questions. Over a daily limit it's made without the model, so the
 * admin can still write it alone, and says so.
 */
async function withinLimits<T extends object>(work: Work, write: (work: Work) => Promise<T>): Promise<T & { overLimit?: QuestionLimit }> {
  const overLimit =
    work.models && limitsHold(work.env)
      ? await refusedBy(work.operations, { principalId: work.admin.userId, now: work.log.started })
      : null;
  if (!overLimit) return write(work);
  return { ...(await write({ ...work, models: null })), overLimit };
}

/** Search and the answer model, or null with no library or no model: the admin then writes alone. */
async function writingTools({ env, models, operations, corpus, admin, signal }: Work) {
  const generationId = await activeGenerationId(corpus);
  if (!generationId || !models) {
    return null;
  }
  const ai = withAiHealth(operations, models);
  const { model, runner } = answerModel({ ai });
  const library = {
    corpus: corpus as unknown as CorpusSql,
    vectorize: (env.VECTORIZE as VectorizeIndex | undefined) ?? null,
    ai,
    generationId,
    principal: admin,
    signal,
  };
  return {
    chat: createJsonChat(runner, model.id),
    find: (query: string, documentId?: string) => findPassages({ ...library, query, documentId }),
  };
}

function sourceOf(passage: CitedRetrievalResult, documents: Map<string, FoundDocument>): FixSource {
  const { title, readers } = documents.get(passage.documentId!)!;
  return { documentId: passage.documentId!, title, section: passage.section, text: passage.text, readers };
}

/** The documents the model was given passages of, each once, the closest first. */
const readFor = (evidence: CitedRetrievalResult[], documents: Map<string, FoundDocument>) =>
  [...new Set(evidence.map(({ documentId }) => documentId!))].map((id) => {
    const { title, readers } = documents.get(id)!;
    return { title, readers };
  });

/** Those a document's own readers can't all read: new wording in it could give them away. */
const tooWideFor = ({ readers }: TargetDocument, read: { title: string; readers: DocumentReaders }[]) =>
  read.filter((document) => reachesPast(readers as UploadReaders, document.readers)).map(({ title }) => title);

async function draftFor(work: Work, question: string, askedAfter: string | null): Promise<Omit<DraftAnswerResponse, "askers">> {
  const tools = await writingTools(work);
  if (!tools) {
    return { ...emptyDraft(question), sources: [], restricted: [] };
  }
  const { evidence, documents } = await tools.find(askedAfter ? `${askedAfter}\n${question}` : question);
  const drafted = await draftAnswer(tools.chat, { question, askedAfter, evidence, signal: work.signal });
  const empty = emptyDraft(question);
  // With nothing of the model's in it, title or body, there's nothing it could give away.
  const untouched = drafted.title === empty.title && drafted.body === empty.body;
  return {
    ...drafted,
    sources: drafted.sources.map((source) => sourceOf(source, documents)),
    restricted: untouched ? [] : readFor(evidence, documents).filter(({ readers }) => readers.kind !== "everyone"),
  };
}

/** Words the text has in one place. Two sections that say the same can't be told apart, and the wrong one could change. */
const occursOnce = (body: string, text: string) => body.includes(text) && body.indexOf(text) === body.lastIndexOf(text);

/** Passages of the document shown to the model: the ones an answer to this question would use. */
const TARGET_PASSAGES = 4;

async function suggestFor(work: Work, question: string, target: TargetDocument): Promise<SuggestFixResponse> {
  const { id: documentId, title, fileName, version, body, route } = target;
  const describe = (passage: FixPassage, start: number) => ({
    document: { id: documentId, title, fileName },
    version,
    route,
    section: passage.section,
    at: body.indexOf(passage.text) + start,
  });
  const tools = await writingTools(work);
  const own = tools ? (await tools.find(question, documentId)).evidence.filter(({ text }) => occursOnce(body, text)) : [];
  if (!tools || own.length === 0) {
    // With no passage to point at, the whole text is there to edit.
    const { passage, before, start, after } = unchangedFix([{ section: title, text: body }]);
    return { ...describe(passage, start), before, after, sources: [], tooWide: [] };
  }
  const [first, ...others] = own.slice(0, TARGET_PASSAGES);
  const shown = new Set([first, ...others].map(({ chunkId }) => chunkId));
  const [{ evidence, documents }, reasons] = await Promise.all([
    tools.find(question),
    loadReasons(work.operations, question, work.log.started),
  ]);
  const related = evidence.filter(({ chunkId }) => !shown.has(chunkId));
  const fix = await suggestFix(tools.chat, {
    problem: badAnswer(question, reasons),
    title,
    passages: [first, ...others],
    evidence: related.map((item) => ({ item, ...documents.get(item.documentId!)! })),
    signal: work.signal,
  });
  return {
    ...describe(fix.passage, fix.start),
    before: fix.before,
    after: fix.after,
    sources: fix.sources.map((source) => sourceOf(source, documents)),
    tooWide: fix.after === fix.before ? [] : tooWideFor(target, readFor(related, documents)),
  };
}

/**
 * A disagreement this admin can see, in the live library or the open draft, and the generation it's in. One between
 * documents they can't both read doesn't exist for them.
 */
async function findConflict(
  { operations, corpus, admin: principal }: Work,
  id: string,
): Promise<{ conflict: ToFixConflict; generationId: string }> {
  const [active, draft] = await Promise.all([activeGenerationId(corpus), getOpenDraft(corpus)]);
  for (const generationId of [active, draft?.generationId]) {
    const conflicts = generationId ? await loadConflictItems({ operations, corpus, principal, generationId }) : [];
    const conflict = conflicts.find((item) => item.id === id);
    if (generationId && conflict) {
      return { conflict, generationId };
    }
  }
  throw new WorkerNotFoundError();
}

/** New wording for the side the admin says is wrong, so that it agrees with the other. */
async function settleConflict(work: Work, id: string, target: TargetDocument): Promise<SuggestFixResponse> {
  const { conflict, generationId } = await findConflict(work, id);
  const own = [conflict.a, conflict.b].find((side) => side.document.id === target.id);
  if (!own || !target.body.includes(own.text)) {
    throw new WorkerNotFoundError();
  }
  const other = own === conflict.a ? conflict.b : conflict.a;
  const evidence = evidenceOf(other);
  const once = occursOnce(target.body, own.text);
  // Said twice in the document: the whole text is there to edit, so the admin picks the place.
  const passages: [FixPassage] = [once ? { section: own.section, text: own.text } : { section: target.title, text: target.body }];
  const [documents, tools] = await Promise.all([
    loadFoundDocuments(work.corpus, generationId, work.admin, [other.document.id]),
    writingTools(work),
  ]);
  const fix = tools && once
    ? await suggestFix(tools.chat, {
        problem: disagreement(conflict.difference),
        title: target.title,
        passages,
        evidence: [{ item: evidence, title: other.document.title, effectiveDate: other.effectiveDate, disagrees: true }],
        signal: work.signal,
      })
    : unchangedFix(passages);
  return {
    document: { id: target.id, title: target.title, fileName: target.fileName },
    version: target.version,
    route: target.route,
    section: fix.passage.section,
    at: target.body.indexOf(fix.passage.text) + fix.start,
    before: fix.before,
    after: fix.after,
    // The other side is why it changes, whatever the model made of it.
    sources: [{ ...sourceOf(evidence, documents), ...(other.document.inDraft ? { inDraft: true as const } : {}) }],
    tooWide: tooWideFor(target, readFor([evidence], documents)),
  };
}

const evidenceOf = ({ document, section, text }: ConflictSideView): CitedRetrievalResult => ({
  rank: 1,
  score: 1,
  chunkId: document.id,
  source: document.fileName,
  section,
  text,
  tokenEstimate: Math.ceil(text.length / 4),
  documentId: document.id,
  citationLabel: "[1]",
});
