import { writeOperationalLog } from "../../../src/lib/cf/operational-log";
import type { DocumentDates } from "../../../src/lib/contracts/library";
import type { UploadAcl } from "../../../src/lib/ingest/upload-validation";
import type { SqlExecutor } from "../../../src/lib/store/corpus-d1";
import {
  ensureOpenDraft,
  failDraft,
  markJobPublished,
  unpublishedJobIds,
} from "../../../src/lib/store/drafts";
import { createUploadBatch, getUploadFile, recordUploadedObject, resolveUploadReplay } from "../../../src/lib/store/uploads";

export type QueueLike = { send(message: { jobId: string; idempotencyKey: string }): Promise<void> };
export type BucketLike = {
  put(key: string, value: ReadableStream | Uint8Array, options?: unknown): Promise<{ size: number } | null>;
  delete(key: string): Promise<void>;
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

export type DraftFile = { generationId: string; batchId: string; fileId: string; documentId: string };

export type NewDraftFile = {
  createdBy: string;
  name: string;
  size: number;
  acl: UploadAcl;
  dates?: DocumentDates;
  /** The live document it's a new version of. It keeps its dates. */
  replaces?: string;
  idempotencyKey: string;
  /** The admin's request, for the audit row. */
  requestId: string;
};

/**
 * Makes room for one file in the open draft, opening one when there's none: the same rows as an uploaded file. The same
 * key again gives the same file.
 */
export async function openDraftFile(corpus: SqlExecutor, input: NewDraftFile): Promise<DraftFile> {
  const { name, size, replaces, requestId, ...rest } = input;
  const request = {
    ...rest,
    files: [{ name, size }],
    ...(replaces === undefined ? {} : { replaces, replacedDates: "keep" as const }),
  };
  let created = await resolveUploadReplay(corpus, request);
  if (!created) {
    const { draft } = await ensureOpenDraft(corpus, { kind: "upload", createdBy: input.createdBy });
    if (draft.kind !== "upload") {
      throw new DraftRefusedError("A re-index draft is open. Promote or discard it first.");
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

/** Stores the text of a file written in the app and starts its indexing. Safe to run again after a lost answer. */
export async function storeTextFile(
  env: { corpus: SqlExecutor; queue: QueueLike; bucket: BucketLike },
  { generationId, batchId, fileId }: DraftFile,
  bytes: Uint8Array,
  log: RequestLog,
): Promise<void> {
  const { corpus, queue, bucket } = env;
  const row = await getUploadFile(corpus, fileId);
  if (row?.r2_key === null) {
    const key = r2KeyFor(generationId, batchId, fileId);
    await bucket.put(key, bytes, { httpMetadata: { contentType: "application/octet-stream" } });
    if (!(await recordUploadedObject(corpus, fileId, key))) {
      await bucket.delete(key).catch(() => undefined);
      throw new DraftRefusedError("The draft just closed. Try again.");
    }
  }
  await publishPendingJobs(corpus, queue, generationId, log);
  await enqueueJob(queue, fileId);
}
