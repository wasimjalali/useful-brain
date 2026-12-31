import { writeOperationalLog } from "../../../src/lib/cf/operational-log";
import { WorkerValidationError } from "../../../src/lib/cf/worker-errors";
import type { DocumentDates } from "../../../src/lib/contracts/library";
import { sha256Hex } from "../../../src/lib/ingest/digests";
import type { UploadAcl } from "../../../src/lib/ingest/upload-validation";
import type { SqlExecutor } from "../../../src/lib/store/corpus-d1";
import {
  ensureOpenDraft,
  failDraft,
  markJobPublished,
  unpublishedJobIds,
} from "../../../src/lib/store/drafts";
import {
  createUploadBatch,
  getUploadFile,
  recordUploadedObject,
  releaseFailedKey,
  resolveUploadReplay,
  unreadFileIds,
} from "../../../src/lib/store/uploads";

export type QueueLike = { send(message: { jobId: string; idempotencyKey: string }): Promise<void> };
export type BucketLike = {
  put(key: string, value: ReadableStream | Uint8Array, options?: unknown): Promise<{ size: number } | null>;
  head(key: string): Promise<{ customMetadata?: Record<string, string> } | null>;
  delete(keys: string | string[]): Promise<void>;
};

export type RequestLog = { requestId: string; started: number };

/** Queue messages carry identifiers only; the id is also the deterministic workflow instance id. */
export async function enqueueJob(queue: QueueLike, id: string): Promise<void> {
  await queue.send({ jobId: id, idempotencyKey: id });
}

/**
 * Publishes the jobs of a draft that never reached the queue. The rows exist
 * before anything is published and a job is marked only after the queue took it,
 * so a crash between the two leaves the intent for the next request, or the
 * scheduled maintenance, to finish. On a request the draft job is mandatory: if
 * it cannot be queued the draft is failed so the admin sees it at once. A
 * batch's expiry job is only a safety net for files that never arrive, so a
 * failure there is logged and left for the scheduled maintenance, which
 * republishes every outstanding intent and never fails a draft for a queue blip.
 * Publishing twice is harmless: the workflow instance id is the job id.
 */
export async function publishPendingJobs(
  corpus: SqlExecutor,
  queue: QueueLike,
  generationId: string,
  log: RequestLog,
  mode: "request" | "maintenance" = "request",
): Promise<void> {
  for (const jobId of await unpublishedJobIds(corpus, generationId)) {
    try {
      await enqueueJob(queue, jobId);
    } catch (error) {
      if (jobId === generationId && mode === "request") {
        await failDraft(corpus, generationId, "ENQUEUE_FAILED");
        throw error;
      }
      writeOperationalLog({
        requestId: log.requestId,
        operation: jobId === generationId ? "admin-uploads-draft-enqueue" : "admin-uploads-expiry-enqueue",
        status: "error",
        durationMs: Date.now() - log.started,
        errorCode: "ENQUEUE_FAILED",
      });
      continue;
    }
    await markJobPublished(corpus, generationId, jobId);
  }
}

/** A file whose text arrived this long ago and still isn't read has probably lost its job. */
const FILE_JOB_LOST_MS = 10 * 60 * 1000;

/**
 * Queues the job of a file again when its text arrived but nothing started reading it: a crash or a queue fault after
 * the text was stored would otherwise hold the draft for ever. The workflow instance id is the file id, so a file whose
 * job is only waiting its turn isn't read twice.
 */
export async function republishFileJobs(
  corpus: SqlExecutor,
  queue: QueueLike,
  generationId: string,
  log: RequestLog,
): Promise<void> {
  for (const fileId of await unreadFileIds(corpus, generationId, log.started - FILE_JOB_LOST_MS)) {
    try {
      await enqueueJob(queue, fileId);
    } catch {
      writeOperationalLog({
        requestId: log.requestId,
        operation: "admin-uploads-file-enqueue",
        status: "error",
        durationMs: Date.now() - log.started,
        errorCode: "ENQUEUE_FAILED",
      });
    }
  }
}

export function r2KeyFor(generationId: string, batchId: string, fileId: string): string {
  return `uploads/${generationId}/${batchId}/${fileId}`;
}

/** Why a file didn't join the draft, in words the screen shows as they are. */
export class DraftRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DraftRefusedError";
  }
}

/** Another version went live since the admin read it. Saving over it would undo that change unseen. */
export const DOCUMENT_CHANGED = "This document changed since. Reload the page and suggest a fix again.";

export type DraftFile = { generationId: string; batchId: string; fileId: string; documentId: string };

export type NewDraftFile = {
  createdBy: string;
  name: string;
  size: number;
  acl: UploadAcl;
  dates?: DocumentDates;
  /** The live document it's a new version of, and the generation it was read from. It keeps its dates. */
  replaces?: { documentId: string; generationId: string };
  idempotencyKey: string;
  /** The admin's request, for the audit row. */
  requestId: string;
};

const EARLIER_VERSION = "An earlier version of this is already in the draft. Promote or discard it first.";

/**
 * Makes room for one file in the open draft, opening one when there's none: the same rows as an uploaded file. The same
 * key again gives the same file, unless that one failed or its draft was discarded: then it starts over.
 */
export async function openDraftFile(corpus: SqlExecutor, input: NewDraftFile): Promise<DraftFile> {
  const { name, size, replaces, requestId, ...rest } = input;
  const request = {
    ...rest,
    files: [{ name, size }],
    ...(replaces === undefined ? { newDocuments: true } : { replaces: replaces.documentId, replacedDates: "keep" as const }),
  };
  await releaseFailedKey(corpus, input.idempotencyKey);
  let created = await resolveUploadReplay(corpus, request).catch((error: unknown) => {
    throw error instanceof WorkerValidationError ? new DraftRefusedError(EARLIER_VERSION) : error;
  });
  if (!created) {
    const { draft } = await ensureOpenDraft(corpus, { kind: "upload", createdBy: input.createdBy });
    if (draft.kind !== "upload") {
      throw new DraftRefusedError("A re-index draft is open. Promote or discard it first.");
    }
    if (replaces && draft.baseGenerationId !== replaces.generationId) {
      throw new DraftRefusedError(DOCUMENT_CHANGED);
    }
    const batch = await createUploadBatch(corpus, { generationId: draft.generationId, ...request, requestId });
    created = { ...batch, generationId: draft.generationId };
  }
  const row = await getUploadFile(corpus, created.files[0].id);
  if (!row) {
    throw new Error("the file's row is missing");
  }
  return { generationId: created.generationId, batchId: created.batchId, fileId: row.id, documentId: row.document_id };
}

/**
 * Stores the text of a file written in the app and starts its indexing. Safe to run again after a lost answer, with the
 * same text: other words under the same key are refused, never dropped.
 */
export async function storeTextFile(
  env: { corpus: SqlExecutor; queue: QueueLike; bucket: BucketLike },
  { generationId, batchId, fileId }: DraftFile,
  bytes: Uint8Array,
  log: RequestLog,
): Promise<void> {
  const { corpus, queue, bucket } = env;
  const sha256 = await sha256Hex(bytes);
  let winner = (await getUploadFile(corpus, fileId))?.r2_key ?? null;
  if (winner === null) {
    // Each try has its own object, so two at once can't write over each other: the first to attach its own wins.
    const own = `${r2KeyFor(generationId, batchId, fileId)}-${crypto.randomUUID()}`;
    await bucket.put(own, bytes, { httpMetadata: { contentType: "application/octet-stream" }, customMetadata: { sha256 } });
    if (!(await recordUploadedObject(corpus, fileId, own, Date.now(), true))) {
      await bucket.delete(own).catch(() => undefined);
      winner = (await getUploadFile(corpus, fileId))?.r2_key ?? null;
      if (winner === null) {
        throw new DraftRefusedError("The draft just closed. Try again.");
      }
    }
  }
  if (winner !== null && (await bucket.head(winner))?.customMetadata?.sha256 !== sha256) {
    throw new DraftRefusedError(EARLIER_VERSION);
  }
  await publishPendingJobs(corpus, queue, generationId, log);
  await enqueueJob(queue, fileId);
}
