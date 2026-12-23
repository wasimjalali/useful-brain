/**
 * The half every synced source shares once its files are known: open a draft
 * for this sync alone, wait for its files and take the stale documents out.
 * sync-job.ts (GitHub) and drive-sync-job.ts add what's theirs.
 */

import type { WorkflowStep } from "cloudflare:workers";
import { NonRetryableError } from "cloudflare:workflows";

import type { FileOutcome } from "../../../src/lib/connectors/github-tree";
import { isUploadErrorCode } from "../../../src/lib/ingest/error-codes";
import { isWorkflowAlreadyExists } from "../../../src/lib/ingest/workflow-id";
import { linkSyncToDraft, syncBatchId, type SyncLedger, type SyncStatus } from "../../../src/lib/store/connector-syncs";
import { activeGenerationId, type SqlExecutor } from "../../../src/lib/store/corpus-d1";
import { draftAcceptsWrites, ensureOpenDraft, getDraft, markJobPublished } from "../../../src/lib/store/drafts";

export const STEP_CONFIG = {
  retries: { limit: 3, delay: "5 seconds", backoff: "exponential" },
  timeout: "10 minutes",
} as const;
export const REMOVE_PAGE = 20;
/** Close together while the base copy (about 20 s) and the files' own jobs likely run, then further apart. */
export const waitPoll = (poll: number) => (poll < 20 ? ("3 seconds" as const) : ("30 seconds" as const));

export type SyncDraftHost = {
  db: SqlExecutor;
  sources: {
    put(key: string, value: Uint8Array): Promise<unknown>;
    head(key: string): Promise<unknown>;
  };
  workflow: { create(options: { id: string; params: { jobId: string; idempotencyKey: string } }): Promise<unknown> };
  removeDocument(generationId: string, documentId: string): Promise<void>;
  finalizeDraft(step: WorkflowStep, generationId: string, owner: string): Promise<void>;
};

/** A stop outside a step. Inside one, `NonRetryableError` with the code does the same. */
export class SyncStop extends Error {
  constructor(code: string) {
    super(code);
    this.name = "SyncStop";
  }
}

export async function startJob(host: SyncDraftHost, id: string): Promise<void> {
  try {
    await host.workflow.create({ id, params: { jobId: id, idempotencyKey: id } });
  } catch (error) {
    if (!isWorkflowAlreadyExists(error)) {
      throw error;
    }
  }
}

/** The draft's own job: created once the draft exists, so it's never orphaned, and marked so maintenance doesn't republish it. */
async function startDraftJob(host: SyncDraftHost, generationId: string): Promise<void> {
  await startJob(host, generationId);
  await markJobPublished(host.db, generationId, generationId);
}

/**
 * Opens a draft and links the sync to it (GitHub connector plan §3 step 4).
 * Nothing is written unless the base is still the generation the listing was
 * compared with and this sync created the draft.
 */
export async function openSyncDraft(
  host: SyncDraftHost,
  input: {
    sync: { id: string; status: SyncStatus; generationId: string | null; requestedBy: string };
    expectedBase: string | null;
  },
  ledger?: SyncLedger,
): Promise<{ generationId: string }> {
  const { sync, expectedBase } = input;
  if (sync.status === "running" && sync.generationId) {
    // A re-run after the link committed and the answer was lost.
    if (await linkSyncToDraft(host.db, { syncId: sync.id, generationId: sync.generationId }, ledger)) {
      await startDraftJob(host, sync.generationId);
      return { generationId: sync.generationId };
    }
    throw new NonRetryableError("SYNC_CLOSED");
  }
  if ((await activeGenerationId(host.db)) !== expectedBase) {
    throw new NonRetryableError("BASE_CHANGED");
  }
  const { draft, created } = await ensureOpenDraft(host.db, { kind: "upload", createdBy: sync.requestedBy });
  if (!created) {
    throw new NonRetryableError("DRAFT_BUSY");
  }
  if (draft.baseGenerationId !== expectedBase) {
    // A promotion landed in between. The draft still gets its job, so it ends like any draft that added nothing.
    await startDraftJob(host, draft.generationId);
    throw new NonRetryableError("BASE_CHANGED");
  }
  const linked = await linkSyncToDraft(host.db, { syncId: sync.id, generationId: draft.generationId }, ledger);
  await startDraftJob(host, draft.generationId);
  if (!linked) {
    throw new NonRetryableError("DRAFT_BUSY");
  }
  return { generationId: draft.generationId };
}

export type WaitState = { done: false } | { done: true; outcomes: FileOutcome[] };

/** Base copy done and every file of the sync's batch terminal. */
export async function filesSettled(db: SqlExecutor, ctx: { syncId: string; generationId: string }): Promise<WaitState> {
  const draft = await getDraft(db, ctx.generationId);
  if (!draft || draft.closedAt !== null) {
    throw new NonRetryableError("DRAFT_CLOSED");
  }
  const rows = await db
    .prepare(`SELECT source_path, stage, error_code FROM upload_files WHERE batch_id = ? ORDER BY source_path`)
    .bind(syncBatchId(ctx.syncId))
    .all<{ source_path: string; stage: string; error_code: string | null }>();
  if (draft.baseCopiedAt === null || rows.results.some((row) => row.stage !== "ready" && row.stage !== "failed")) {
    return { done: false };
  }
  return {
    done: true,
    outcomes: rows.results.map((row): FileOutcome =>
      row.stage === "ready"
        ? { path: row.source_path, status: "ready" }
        : { path: row.source_path, status: "failed", code: isUploadErrorCode(row.error_code) ? row.error_code : "INTERNAL" },
    ),
  };
}

export async function removeFromDraft(
  host: SyncDraftHost,
  generationId: string,
  documentIds: string[],
): Promise<{ removed: number }> {
  if (!(await draftAcceptsWrites(host.db, generationId))) {
    throw new NonRetryableError("DRAFT_CLOSED");
  }
  for (const documentId of documentIds) {
    await host.removeDocument(generationId, documentId);
  }
  return { removed: documentIds.length };
}
