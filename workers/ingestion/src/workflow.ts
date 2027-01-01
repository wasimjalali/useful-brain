import {
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
  type WorkflowStepConfig,
} from "cloudflare:workers";
import { NonRetryableError } from "cloudflare:workflows";

import questionFixture from "../../../content/brightwell/questions.json";
import { parseRuntimeEnv } from "../../../src/lib/auth/identity-mode";
import { parseBoundedId, parseMutatingIdempotencyKey } from "../../../src/lib/cf/bounded-id";
import { codeOf, errorSummary, ReadFailure, UploadFailure } from "../../../src/lib/ingest/error-codes";
import type { DocumentDates } from "../../../src/lib/contracts/library";
import type { UploadErrorCode } from "../../../src/lib/contracts/sources";
import {
  aclParityProbe,
  aggregateRecall,
  decideChecks,
  draftChecksPerDay,
  finishCheckRun,
  reconcileDraft,
  sanitizedErrorName,
  type ReconcileOutcome,
  MutationPendingError,
  reserveCheckRun,
  RETRIEVAL_BATCH,
  runRetrievalBatch,
  type AclProbeDocument,
  type EvalFixture,
  type RetrievalBatchResult,
} from "../../../src/lib/ingest/draft-checks";
import { isMalformedReaders, wholeDraftAclCheck } from "../../../src/lib/ingest/draft-acl-check";
import { probeDraftSearch } from "../../../src/lib/ingest/draft-search-probe";
import {
  copyBaseChunkPage,
  copyBaseDocuments,
  embedChunkRange,
  EMBED_RANGE,
  finalizeDocument,
  indexPort,
  removeDocumentFromDraft,
  repairDraftVectorReaders,
  setDocumentReadersInDraft,
  UPLOADS_SOURCE_ID,
  writeDocumentChunks,
  type DocumentToIndex,
  type IndexContext,
  type VectorPort,
} from "../../../src/lib/ingest/draft-index";
import { createWorkersAiConflictModel } from "../../../src/lib/conflicts/workers-ai";
import type { WorkersAiRunner } from "../../../src/lib/embeddings/workers-ai-embed";
import { modelRunner } from "../../../src/lib/models/model-backend";
import { waitingOutLimits, waitOutLimit } from "../../../src/lib/models/openrouter";
import { sha256Hex } from "../../../src/lib/ingest/digests";
import { extractUploadText, type ExtractedUpload } from "../../../src/lib/ingest/extract";
import { isImageFile, pipeTables } from "../../../src/lib/ingest/pipe-tables";
import { draftChanges, syncedSourceAclCheck } from "../../../src/lib/ingest/synced-source-checks";
import { isPdf, PDF_READER } from "../../../src/lib/ingest/pdf-reader";
import { MAX_UPLOAD_BYTES, uploadSourcePath, type UploadAcl } from "../../../src/lib/ingest/upload-validation";
import { acknowledgeIngestJob } from "../../../src/lib/ingest/queue-message";
import { inventoryFromSettings, type InventorySettings } from "../../../src/lib/ingest/vector-inventory";
import { UnknownVectorError, type VectorizeIndex } from "../../../src/lib/retrieve/cloudflare-pipeline";
import { holdsSampleCompany } from "../../../src/lib/sample-company";
import type { SqlExecutor } from "../../../src/lib/store/corpus-d1";
import { blobShaOfSyncedObject, getConnectorSync } from "../../../src/lib/store/connector-syncs";
import { changedReaders, datesOfAction, finishDraftAction, getDraftAction } from "../../../src/lib/store/draft-actions";
import { datesMetadata } from "../../../src/lib/store/document-catalog";
import { draftAcceptsWrites, failDraft, getDraft, markBaseCopied } from "../../../src/lib/store/drafts";
import { autoPromoteDraft, getDriveSync } from "../../../src/lib/store/drive-folders";
import { checksOwner, claimFinalize, markDraftReady, RERUNNABLE_FAILURES, startIndexing } from "../../../src/lib/store/draft-state";
import { originalKeySql } from "../../../src/lib/store/originals";
import {
  advanceStage,
  batchAcl,
  expireUndeliveredFiles,
  failUploadFile,
  getUploadBatch,
  getUploadFile,
  markFileReady,
  setChunksEmbedded,
  setChunksTotal,
  UPLOAD_DELIVERY_TTL_MS,
  uploadedDocumentDates,
  type UploadBatchRow,
  type UploadFileRow,
} from "../../../src/lib/store/uploads";
import { getConflictScan, type ConflictScan } from "../../../src/lib/store/conflicts";
import { runConflictJob, type ConflictHost } from "./conflict-job";
import { holdForUpload } from "./memory";
import { runDriveSyncJob, type DriveSyncHost } from "./drive-sync-job";
import { runSyncJob, type SyncHost } from "./sync-job";

export type IngestionWorkflowParams = {
  jobId: string;
  idempotencyKey: string;
};

const fixture = questionFixture as unknown as EvalFixture;

const STEP_CONFIG = {
  retries: { limit: 3, delay: "5 seconds", backoff: "exponential" },
  timeout: "10 minutes",
} as const;
/**
 * Seconds to wait before each further reconcile attempt while the index
 * catches up with the draft's writes, which takes 2 to 4 minutes on staging
 * (evals/system-evals/2026-12-24-draft-check-time.md): 15 s apart until then, so a
 * draft hardly waits on an index that's ready, backing off to 3 min after,
 * 18 min 45 s in all. Each attempt and each wait is its own durable step, so a replay
 * resumes where it was. After the last wait one more attempt runs, and then
 * the final recorded attempt.
 */
export const RECONCILE_WAITS_S = [
  5, 10, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 30, 30, 60, 60, 90, 120, 120, 180, 180,
] as const;
/** The stated bound on the wait: the sum of RECONCILE_WAITS_S stays under it. */
export const RECONCILE_MAX_WAIT_MS = 20 * 60 * 1000;

type ReconcileRunner = (missingIsPending: boolean) => Promise<ReconcileOutcome>;

/**
 * Runs idempotent work, waiting with the reconcile backoff while the index is
 * behind D1: it hasn't shown the vectors the work needs (MutationPendingError)
 * or still returns a deleted one (UnknownVectorError). Each attempt and wait is
 * its own durable step, named after `name`. Any other error, or the wait
 * running out (INDEX_UNAVAILABLE), is thrown to the caller.
 */
export async function withIndexWait<T extends Record<string, number>>(
  step: Pick<WorkflowStep, "do" | "sleep">,
  name: string,
  run: () => Promise<T>,
  waits: readonly number[] = RECONCILE_WAITS_S,
): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    const result = await step.do(`${name}-${attempt}`, STEP_CONFIG, async (): Promise<{ found: Record<string, number> | null }> => {
      try {
        return { found: await run() };
      } catch (error) {
        if (error instanceof MutationPendingError || error instanceof UnknownVectorError) {
          return { found: null };
        }
        throw error;
      }
    });
    if (result.found) {
      return result.found as T;
    }
    if (attempt >= waits.length) {
      throw new UploadFailure("INDEX_UNAVAILABLE");
    }
    await step.sleep(`${name}-wait-${attempt}`, `${waits[attempt]} seconds`);
  }
}
type ReconcileAttempt = { outcome: ReconcileOutcome } | { pending: string };

/**
 * Seconds before a draft's checks run again by themselves after they failed because a service didn't answer: search
 * couldn't be tried, or the index couldn't be compared. Nothing is recorded meanwhile, so the draft stays "checking".
 * Only the first round waits for the index too, so all rounds' waits come to about 2 hours, before health calls the draft
 * stuck (STUCK_AFTER_MS).
 */
export const CHECK_AGAIN_WAITS_S = [5 * 60, 15 * 60, 60 * 60] as const;

type ChecksStep = Pick<WorkflowStep, "do" | "sleep">;

/** The same steps under other names: a step that ran once under a name only replays its result. */
function stepsOfRound(step: ChecksStep, round: number): ChecksStep {
  if (round === 0) {
    return step;
  }
  const named = (name: string) => `${name}-round-${round}`;
  return {
    do: (name: string, config: WorkflowStepConfig, run: () => Promise<Rpc.Serializable<unknown>>) => step.do(named(name), config, run),
    sleep: (name: string, duration: WorkflowSleepDuration) => step.sleep(named(name), duration),
  } as ChecksStep;
}

/**
 * Reconcile with missing vectors treated as ingestion lag: an attempt that
 * finds them pending (or can't read the index) waits and tries again, up to
 * RECONCILE_MAX_WAIT_MS. Then a final step records the audit with missing
 * vectors counted as a real gap, and records a partial audit if the index
 * cannot be read. If even that throws (D1 down), the outcome is a synthetic
 * failure with an unknown ledger count, so the draft always ends with a
 * recorded RECONCILIATION_FAILED check and never stays in reconciling. An
 * admin can then re-run the checks (draft_actions `recheck`) once the index
 * caught up. `mode` names the reconcile mode the run would have used.
 */
export async function reconcileWithFinalRecord(
  step: Pick<WorkflowStep, "do" | "sleep">,
  run: ReconcileRunner,
  mode: ReconcileOutcome["mode"],
  waits: readonly number[] = RECONCILE_WAITS_S,
): Promise<ReconcileOutcome> {
  for (let attempt = 0; ; attempt += 1) {
    const result = await step.do(`reconcile-${attempt}`, STEP_CONFIG, async (): Promise<ReconcileAttempt> => {
      try {
        return { outcome: await run(true) };
      } catch (error) {
        // Lag, or an index read that failed for a moment: wait and look again.
        return { pending: sanitizedErrorName(error) };
      }
    });
    if ("outcome" in result) {
      return result.outcome;
    }
    if (attempt >= waits.length) {
      console.error("reconcile wait ended", result.pending);
      break;
    }
    await step.sleep(`reconcile-wait-${attempt}`, `${waits[attempt]} seconds`);
  }
  try {
    return await step.do("reconcile-final", STEP_CONFIG, async () => run(false));
  } catch (error) {
    console.error("reconcile-final failed", sanitizedErrorName(error));
    return {
      mode,
      reconciled: false,
      status: "partial",
      missing: 0,
      expected: null,
      reason: "reconcile could not record an audit",
      inventoryChecked: false,
      orphanVectors: null,
      orphanVectorsInDraft: null,
    };
  }
}
/** Looks for the base copy, about 15 s of work, before giving up: about 30 minutes in all. */
const WAIT_BASE_ITERATIONS = 80;
/** Close together while the copy is likely running, then further apart. */
const waitBaseSeconds = (attempt: number) => (attempt < 20 ? 3 : 30);
/** A paused draft waits at most this many UTC days for budget before it stays paused for an operator. */
const MAX_BUDGET_WINDOWS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/** What the draft's own documents showed: who may read them, and whether search finds them. */
type DocumentCheck = {
  leaks: number;
  parityErrors: number;
  titleSearch: { searched: number; missed: number } | null;
  /** False when any part of it couldn't run: the draft then fails. */
  available: boolean;
};
/** What the Brightwell questions found. "not_applicable" on a company's own install, where they aren't asked. */
type QuestionCheck = { leaks: number; liveRecall: number | null | "not_applicable"; questionsRun: number; available: boolean };
const NOT_ASKED: QuestionCheck = { leaks: 0, liveRecall: "not_applicable", questionsRun: 0, available: true };
type Failure = { failure: UploadErrorCode };
/** Where a synced file came from: the document is written under its source and path. */
type SyncedFrom = {
  sourceId: string;
  /** `documents.path`: unique in its source, and its last segment is the file's name. */
  documentPath: string;
  /** What the next sync matches the document by, and the link to its original. */
  metadata: { source_path: string; source_url?: string };
};
type FileJob = {
  kind: "file";
  fileId: string;
  generationId: string;
  documentId: string;
  fileName: string;
  r2Key: string | null;
  baseGenerationId: string | null;
  title: string;
  synced: SyncedFrom | null;
};
type DraftJob = { kind: "draft"; generationId: string; draftKind: "upload" | "reindex"; baseGenerationId: string | null };
/** Expires the files of one batch that never arrived, then lets the draft finish. */
type SweepJob = { kind: "sweep"; batchId: string; generationId: string; createdAt: number };
/** One GitHub or Drive sync; the job id is the sync id. */
type SyncJob = { kind: "sync" | "drive-sync"; syncId: string };
/** An admin's removal or reader change of one document in the draft; the job id is the action id. */
type ChangeJob = {
  kind: "change";
  actionId: string;
  generationId: string;
  documentId: string;
  readers: UploadAcl | null;
  /** The dates a reader change also sets; null when it leaves them. */
  dates: DocumentDates | null;
};
/** An admin's re-run of a draft's checks; the job id is the action id. */
type RecheckJob = { kind: "recheck"; actionId: string; generationId: string };
/** A check for documents that disagree; the job id is the scan id. */
type ConflictJob = { kind: "conflicts"; scan: ConflictScan };
type Job =
  | FileJob
  | DraftJob
  | SweepJob
  | SyncJob
  | ChangeJob
  | RecheckJob
  | ConflictJob
  | { kind: "unknown" }
  | { kind: "closed" };

export class IngestionWorkflow extends WorkflowEntrypoint<Env, IngestionWorkflowParams> {
  private db(): SqlExecutor {
    return this.env.CORPUS_DB as unknown as SqlExecutor;
  }

  /** What runs the models, or null on a developer's machine without a key. A step that fails runs again by itself. */
  private models(): WorkersAiRunner | null {
    const runner = modelRunner(this.env);
    return runner ? waitingOutLimits(runner) : null;
  }

  private context(): IndexContext {
    const index = this.env.VECTORIZE as unknown as VectorPort | undefined;
    return {
      db: this.db(),
      ai: this.models(),
      vectors: index ? indexPort(index) : null,
    };
  }

  /**
   * Full-index listing for draft reconciliation. Present only when the token,
   * the account id and the index name are all configured. None configured is
   * binding-only; some but not all fails closed in reconcileDraft. Secrets are
   * read here and nowhere else, and a warning names settings, never values.
   */
  private inventorySettings(): ReturnType<typeof inventoryFromSettings> {
    const result = inventoryFromSettings(this.env as unknown as InventorySettings);
    if (result.partlyConfigured) {
      console.warn("vectorize inventory partly configured, missing:", result.missing.join(", "));
    }
    return result;
  }

  private async assertOpen(generationId: string): Promise<void> {
    if (!(await draftAcceptsWrites(this.db(), generationId))) {
      throw new NonRetryableError("DRAFT_CLOSED");
    }
  }

  async run(event: WorkflowEvent<IngestionWorkflowParams>, step: WorkflowStep) {
    const jobId = parseBoundedId(event.payload.jobId, "job id");
    const idempotencyKey = parseMutatingIdempotencyKey(event.payload.idempotencyKey);
    const accepted = await step.do("accept-ingestion-job", async () =>
      acknowledgeIngestJob({ jobId, idempotencyKey }),
    );
    const job = await step.do("load-job", STEP_CONFIG, async (): Promise<Job> => this.loadJob(jobId));
    if (job.kind === "file") {
      await this.runFileJob(step, job, event.instanceId);
    } else if (job.kind === "draft") {
      await this.runDraftJob(step, job, event.instanceId);
    } else if (job.kind === "sweep") {
      await this.runSweepJob(step, job, event.instanceId);
    } else if (job.kind === "change") {
      await this.runChangeJob(step, job, event.instanceId);
    } else if (job.kind === "recheck") {
      await this.runRecheckJob(step, job);
    } else if (job.kind === "conflicts") {
      await runConflictJob(this.conflictHost(), step, job.scan);
    } else if (job.kind === "sync") {
      return { ...accepted, outcome: job.kind, sync: await runSyncJob(this.syncHost(), step, job.syncId, event.instanceId) };
    } else if (job.kind === "drive-sync") {
      return { ...accepted, outcome: job.kind, sync: await runDriveSyncJob(this.syncHost(), step, job.syncId, event.instanceId) };
    }
    return { ...accepted, outcome: job.kind };
  }

  private conflictHost(): ConflictHost {
    const models = this.models();
    if (!models) throw new NonRetryableError("OPENROUTER_API_KEY is missing");
    return {
      db: this.db(),
      model: createWorkersAiConflictModel(models),
      vectors: (this.env.VECTORIZE as unknown as ConflictHost["vectors"] | undefined) ?? null,
    };
  }

  private syncHost(): SyncHost & DriveSyncHost {
    return {
      db: this.db(),
      sources: this.env.SOURCES,
      readFile: (r2Key, fileName) => this.readFile(r2Key, fileName),
      workflow: this.env.INGESTION_WORKFLOW,
      privateKey: this.env.CONNECTOR_TOKEN_PRIVATE_KEY,
      serviceAccountKey: this.env.GOOGLE_DRIVE_SERVICE_ACCOUNT_KEY,
      runtimeEnv: parseRuntimeEnv(this.env.RUNTIME_ENV),
      removeDocument: (generationId, documentId) => removeDocumentFromDraft(this.context(), { generationId, documentId }),
      finalizeDraft: (step, generationId, owner) => this.finalizeDraft(step, generationId, owner),
    };
  }

  /** The source and path of a synced file, from the sync linked to its draft. Null for an upload. */
  private async syncedFrom(batch: UploadBatchRow, file: UploadFileRow): Promise<SyncedFrom | null> {
    if (batch.source_id === null) {
      return null;
    }
    if (file.source_path !== null && file.source_url !== null) {
      return {
        sourceId: batch.source_id,
        // Drive allows two files with one name in a folder, so the path carries the file's id too.
        documentPath: `google-drive/${file.source_path}/${file.file_name}`,
        metadata: { source_path: file.source_path, source_url: file.source_url },
      };
    }
    const sync = await this.db()
      .prepare(
        `SELECT s.owner, s.repo FROM connector_syncs s JOIN connectors c ON c.id = s.connector_id
         WHERE s.generation_id = ? AND c.source_id = ?`,
      )
      .bind(batch.generation_id, batch.source_id)
      .first<{ owner: string; repo: string }>();
    if (!sync || file.source_path === null) {
      throw new Error("a synced file has no sync on its draft");
    }
    return {
      sourceId: batch.source_id,
      documentPath: `${sync.owner}/${sync.repo}/${file.source_path}`,
      metadata: { source_path: file.source_path },
    };
  }

  private async loadJob(jobId: string): Promise<Job> {
    const db = this.db();
    const file = await getUploadFile(db, jobId);
    if (file) {
      const batch = await getUploadBatch(db, file.batch_id);
      const draft = batch ? await getDraft(db, batch.generation_id) : null;
      if (!batch || !draft || draft.closedAt !== null) {
        return { kind: "closed" };
      }
      return {
        kind: "file",
        fileId: file.id,
        generationId: batch.generation_id,
        documentId: file.document_id,
        fileName: file.file_name,
        r2Key: file.r2_key,
        baseGenerationId: draft.baseGenerationId,
        title: file.file_name,
        synced: await this.syncedFrom(batch, file),
      };
    }
    const batch = await getUploadBatch(db, jobId);
    if (batch) {
      const owner = await getDraft(db, batch.generation_id);
      if (!owner || owner.closedAt !== null) {
        return { kind: "closed" };
      }
      return { kind: "sweep", batchId: batch.id, generationId: batch.generation_id, createdAt: batch.created_at };
    }
    const draft = await getDraft(db, jobId);
    if (draft && draft.closedAt === null) {
      return {
        kind: "draft",
        generationId: draft.generationId,
        draftKind: draft.kind,
        baseGenerationId: draft.baseGenerationId,
      };
    }
    if (draft) {
      return { kind: "closed" };
    }
    const action = await getDraftAction(db, jobId);
    if (action) {
      const owner = await getDraft(db, action.generation_id);
      if (!owner || owner.closedAt !== null || action.status !== "pending") {
        return { kind: "closed" };
      }
      if (action.kind === "recheck") {
        return { kind: "recheck", actionId: action.id, generationId: action.generation_id };
      }
      return {
        kind: "change",
        actionId: action.id,
        generationId: action.generation_id,
        documentId: action.document_id!,
        readers:
          action.kind === "readers"
            ? {
                accessScope: action.access_scope!,
                allowedRoles: JSON.parse(action.allowed_roles!) as string[],
                allowedDepartments: JSON.parse(action.allowed_departments!) as string[],
              }
            : null,
        dates: datesOfAction(action),
      };
    }
    const scan = await getConflictScan(db, jobId);
    if (scan) {
      return scan.status === "running" ? { kind: "conflicts", scan } : { kind: "closed" };
    }
    if (await getDriveSync(db, jobId)) {
      return { kind: "drive-sync", syncId: jobId };
    }
    return (await getConnectorSync(db, jobId)) ? { kind: "sync", syncId: jobId } : { kind: "unknown" };
  }

  // ---- an admin's change to one document -----------------------------------

  /**
   * Applies a removal or a reader change to the draft's own copy of the
   * document once the base copy is in, then lets the draft finish so the change
   * passes reconciliation and the ACL checks before anyone can promote it. A
   * change that can't be applied fails the draft: promoting it without the
   * change the admin asked for would be wrong.
   */
  private async runChangeJob(step: WorkflowStep, job: ChangeJob, owner: string): Promise<void> {
    try {
      await this.waitForBase(step, job.generationId);
      await withIndexWait(step, "apply-change", async () => {
        await this.assertOpen(job.generationId);
        const input = { generationId: job.generationId, documentId: job.documentId };
        if (job.readers) {
          await setDocumentReadersInDraft(this.context(), { ...input, acl: job.readers, dates: job.dates });
        } else {
          await removeDocumentFromDraft(this.context(), input);
        }
        await finishDraftAction(this.db(), job.actionId, null);
        return {};
      });
    } catch (error) {
      const code = this.failureCode(error, `change ${job.actionId}`);
      await step.do("fail-change", STEP_CONFIG, async () => {
        await finishDraftAction(this.db(), job.actionId, code);
        if (code !== "DRAFT_CLOSED") {
          await failDraft(this.db(), job.generationId, code);
        }
        return { failed: code };
      });
      return;
    }
    await this.finalizeDraft(step, job.generationId, owner);
  }

  /**
   * Runs the draft's checks again without building anything: no file is read
   * and no text embedded. The one write: a document an admin gave new readers
   * whose vectors don't carry them yet (the index hadn't shown them when the
   * change ran) gets them re-upserted, so reconciliation can pass. Brain
   * already set the check row back to running within today's budget.
   */
  private async runRecheckJob(step: WorkflowStep, job: RecheckJob): Promise<void> {
    const open = await step.do("recheck-open", STEP_CONFIG, async () => ({
      // Null once the draft closed, or was reopened for another change: that change brings its own checks.
      owner: await checksOwner(this.db(), job.generationId),
    }));
    if (open.owner !== null) {
      await step.do("recheck-repair-readers", STEP_CONFIG, async () => {
        let upserted = 0;
        for (const { documentId } of await changedReaders(this.db(), job.generationId)) {
          try {
            upserted += (await repairDraftVectorReaders(this.context(), { generationId: job.generationId, documentId }))
              .upserted;
          } catch (error) {
            // Nothing visible to take values from yet: the checks still run, and
            // reconciliation waits or records the gap. The check row never stays running.
            if (!(error instanceof MutationPendingError)) throw error;
          }
        }
        return { upserted };
      });
      await this.runChecks(step, job.generationId, open.owner);
    }
    await step.do("recheck-finish", STEP_CONFIG, async () => {
      await finishDraftAction(this.db(), job.actionId, open.owner !== null ? null : "DRAFT_CLOSED");
      return { finished: true };
    });
  }

  // ---- one uploaded file -------------------------------------------------

  private async runFileJob(step: WorkflowStep, job: FileJob, owner: string): Promise<void> {
    const failFile = async (code: UploadErrorCode) => {
      // Content the file already put into the draft must go before the file
      // is reported failed, or the draft could promote what the UI called failed.
      await this.dropFailedProjection(step, job);
      await step.do("mark-file-failed", STEP_CONFIG, async () => {
        await failUploadFile(this.db(), job.fileId, code);
        return { failed: code };
      });
    };
    try {
      const already = await step.do("check-file", STEP_CONFIG, async () => {
        const row = await getUploadFile(this.db(), job.fileId);
        return { terminal: row?.stage === "ready" || row?.stage === "failed" };
      });
      if (already.terminal) {
        return;
      }
      await this.waitForBase(step, job.generationId);
      const indexed = await step.do("index-document", STEP_CONFIG, async () =>
        this.indexUpload(job),
      );
      if ("failure" in indexed) {
        await failFile(indexed.failure);
      } else {
        const ranges = Math.ceil(indexed.chunkCount / EMBED_RANGE);
        for (let range = 0; range < ranges; range += 1) {
          await step.do(`embed-${range}`, STEP_CONFIG, async () => {
            await this.assertOpen(job.generationId);
            const from = range * EMBED_RANGE;
            const to = Math.min(indexed.chunkCount, from + EMBED_RANGE);
            await embedChunkRange(this.context(), {
              generationId: job.generationId,
              documentId: job.documentId,
              from,
              to,
              reuseFromGenerationId: job.baseGenerationId,
            });
            await setChunksEmbedded(this.db(), job.fileId, to);
            return { to };
          });
        }
        await step.do("finish-file", STEP_CONFIG, async () => {
          await markFileReady(this.db(), job.fileId);
          return { ready: true };
        });
      }
    } catch (error) {
      await failFile(this.failureCode(error, `file ${job.fileId}`));
    }
    await this.finalizeDraft(step, job.generationId, owner);
  }

  /**
   * Removes a failing file's content from the draft once indexing began, and
   * puts the previous version of a document it was replacing back. If that
   * cannot be done the whole draft fails: a draft is never left holding content
   * of a file that failed. A file that is already ready, or never got as far as
   * writing, is left alone.
   */
  private async dropFailedProjection(step: WorkflowStep, job: FileJob): Promise<void> {
    try {
      const removed = await step.do("remove-file-projection", STEP_CONFIG, async () => {
        const row = await getUploadFile(this.db(), job.fileId);
        if (row?.stage !== "chunking" && row?.stage !== "embedding") {
          return { removed: false, restore: false };
        }
        // A closed draft is being (or was) cleared by whoever closed it; writing here would only leave strays.
        if (!(await draftAcceptsWrites(this.db(), job.generationId))) {
          return { removed: false, restore: false };
        }
        await removeDocumentFromDraft(this.context(), { generationId: job.generationId, documentId: job.documentId });
        if (!job.baseGenerationId) {
          return { removed: true, restore: false };
        }
        const base = await this.db()
          .prepare(`SELECT 1 AS found FROM document_catalog WHERE generation_id = ? AND document_id = ?`)
          .bind(job.baseGenerationId, job.documentId)
          .first<{ found: number }>();
        if (!base) {
          return { removed: true, restore: false };
        }
        await copyBaseDocuments(this.db(), {
          draftGenerationId: job.generationId,
          baseGenerationId: job.baseGenerationId,
          documentId: job.documentId,
        });
        return { removed: true, restore: true };
      });
      if (removed.restore && job.baseGenerationId) {
        let after = 0;
        for (let page = 0; ; page += 1) {
          const result = await step.do(`restore-base-${page}`, STEP_CONFIG, async () => {
            await this.assertOpen(job.generationId);
            return copyBaseChunkPage(this.context(), {
              draftGenerationId: job.generationId,
              baseGenerationId: job.baseGenerationId!,
              afterId: after,
              documentId: job.documentId,
            });
          });
          if (result.nextAfterId === null) {
            break;
          }
          after = result.nextAfterId;
        }
      }
    } catch (error) {
      const code = this.failureCode(error, `removing file ${job.fileId}`);
      await step.do("fail-draft-on-cleanup", STEP_CONFIG, async () => {
        await failDraft(this.db(), job.generationId, code);
        return { failed: true };
      });
    }
  }

  /** Why `what` failed. Each failure is logged, with the ids to find it by. */
  private failureCode(error: unknown, what: string): UploadErrorCode {
    console.error("ingestion failed", what, errorSummary(error));
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("DRAFT_CLOSED")) {
      return "DRAFT_CLOSED";
    }
    return codeOf(error) ?? "INTERNAL";
  }

  private async waitForBase(step: WorkflowStep, generationId: string): Promise<void> {
    for (let attempt = 0; attempt < WAIT_BASE_ITERATIONS; attempt += 1) {
      const state = await step.do(`check-base-${attempt}`, STEP_CONFIG, async () => {
        const draft = await getDraft(this.db(), generationId);
        return { ready: draft?.baseCopiedAt != null, closed: !draft || draft.closedAt !== null };
      });
      if (state.closed) {
        throw new NonRetryableError("DRAFT_CLOSED");
      }
      if (state.ready) {
        return;
      }
      await step.sleep(`wait-base-${attempt}`, `${waitBaseSeconds(attempt)} seconds`);
    }
    throw new UploadFailure("TIMED_OUT");
  }

  /** A stored original's text, and the hash of its bytes. A bad file throws UploadFailure. Never beside a chat's file. */
  private async readFile(r2Key: string, fileName: string): Promise<ExtractedUpload & { contentSha: string }> {
    const release = await holdForUpload();
    let failed: unknown;
    try {
      const object = await this.env.SOURCES.get(r2Key);
      if (!object) {
        throw new UploadFailure("INTERNAL", "the stored original is missing");
      }
      if (object.size > MAX_UPLOAD_BYTES) {
        throw new UploadFailure("FILE_TOO_LARGE");
      }
      const bytes = new Uint8Array(await object.arrayBuffer());
      const contentSha = await sha256Hex(bytes);
      return { ...(await extractUploadText(fileName, bytes, modelRunner(this.env) ?? null)), contentSha };
    } catch (error) {
      failed = error;
      throw error;
    } finally {
      release();
      // Chats' files are read meanwhile.
      await waitOutLimit(failed);
    }
  }

  /** Like `readFile`, but an error nobody planned for says that it was reading that failed. */
  private async readUpload(r2Key: string, fileName: string) {
    try {
      return await this.readFile(r2Key, fileName);
    } catch (error) {
      throw codeOf(error) ? error : new ReadFailure(error);
    }
  }

  /** Parse, chunk and write one upload into the draft. A bad file returns a failure, never throws. */
  private async indexUpload(job: FileJob): Promise<{ chunkCount: number } | Failure> {
    await this.assertOpen(job.generationId);
    const db = this.db();
    const file = await getUploadFile(db, job.fileId);
    const batch = file ? await getUploadBatch(db, file.batch_id) : null;
    if (!file || !batch) {
      console.error("file refused", job.fileId, "its row is missing");
      return { failure: "INTERNAL" };
    }
    try {
      if (!file.r2_key) {
        throw new UploadFailure("INTERNAL", "the file has no stored original");
      }
      const extracted = await this.readUpload(
        file.r2_key,
        // A Drive file's name carries its subfolders, which don't belong in a title.
        file.source_url === null ? file.file_name : file.file_name.slice(file.file_name.lastIndexOf("/") + 1),
      );
      await advanceStage(db, job.fileId, "chunking");
      const acl = batchAcl(batch);
      const synced = job.synced;
      const sourceSha = synced ? blobShaOfSyncedObject(file.r2_key) : null;
      if (synced && !sourceSha) {
        throw new UploadFailure("INTERNAL", "the synced file has no version");
      }
      const replaced = batch.replaces_document === 1 ? await this.replacedDocument(job) : null;
      const doc: DocumentToIndex = replaced
        ? { ...replaced.doc, r2Key: file.r2_key }
        : {
            documentId: job.documentId,
            title: extracted.title,
            sourcePath: synced ? synced.documentPath : uploadSourcePath(file.file_name),
            sourceName: file.file_name,
            accessScope: acl.accessScope,
            allowedRoles: acl.allowedRoles,
            allowedDepartments: acl.allowedDepartments,
            // A synced document records its path or Drive id, its version and what read a PDF: the next sync compares them.
            // The hash of its bytes tells a file that was only renamed or moved from a changed one (changed-sources.ts).
            metadata: synced
              ? {
                  ...synced.metadata,
                  source_sha: sourceSha,
                  content_sha: extracted.contentSha,
                  ...(isPdf(file.file_name) ? { pdf_reader: PDF_READER } : {}),
                }
              : datesMetadata(await uploadedDocumentDates(db, batch, job.baseGenerationId, job.documentId)),
            r2Key: file.r2_key,
            ...(synced ? { fileName: file.file_name } : {}),
          };
      const context = this.context();
      const written = await writeDocumentChunks(context, {
        generationId: job.generationId,
        doc,
        body: extracted.text,
        // A replaced document stays under the source it came from.
        documentSourceId: synced ? synced.sourceId : replaced ? null : UPLOADS_SOURCE_ID,
      });
      // Text with nothing but headings gives search nothing to find.
      if (written.chunkCount === 0) {
        throw new UploadFailure("NO_TEXT");
      }
      await finalizeDocument(context, {
        generationId: job.generationId,
        doc,
        body: extracted.text,
        department: replaced?.department ?? null,
      });
      await setChunksTotal(db, job.fileId, written.chunkCount);
      await advanceStage(db, job.fileId, "embedding");
      return { chunkCount: written.chunkCount };
    } catch (error) {
      if (error instanceof UploadFailure) {
        if (error.cause) console.error("file refused", job.fileId, errorSummary(error));
        return { failure: error.code };
      }
      throw error;
    }
  }

  // ---- the draft itself --------------------------------------------------

  private async runDraftJob(step: WorkflowStep, job: DraftJob, owner: string): Promise<void> {
    await step.do("start-indexing", STEP_CONFIG, async () => {
      await startIndexing(this.db(), job.generationId);
      return { started: true };
    });
    try {
      if (job.draftKind === "upload") {
        await this.copyBase(step, job);
      } else {
        await this.reindexAll(step, job);
      }
    } catch (error) {
      const code = this.failureCode(error, `draft ${job.generationId}`);
      await step.do("fail-draft", STEP_CONFIG, async () => {
        await failDraft(this.db(), job.generationId, code);
        return { failed: true };
      });
      return;
    }
    await step.do("mark-base-copied", STEP_CONFIG, async () => {
      await markBaseCopied(this.db(), job.generationId);
      return { copied: true };
    });
    await this.finalizeDraft(step, job.generationId, owner);
  }

  // ---- files that never arrived ------------------------------------------

  /**
   * Waits out the delivery window of one batch, fails the files whose bytes
   * never came, and lets the draft finish if nothing else holds it. Without
   * this a half-uploaded batch would keep the draft building for ever.
   */
  private async runSweepJob(step: WorkflowStep, job: SweepJob, owner: string): Promise<void> {
    const wait = await step.do("sweep-deadline", STEP_CONFIG, async () => ({
      ms: Math.max(0, job.createdAt + UPLOAD_DELIVERY_TTL_MS - Date.now()),
    }));
    if (wait.ms > 0) {
      await step.sleep("wait-for-uploads", wait.ms);
    }
    const open = await step.do("expire-undelivered", STEP_CONFIG, async () => {
      if (!(await draftAcceptsWrites(this.db(), job.generationId))) {
        return { open: false };
      }
      await expireUndeliveredFiles(this.db(), job.batchId);
      return { open: true };
    });
    if (open.open) {
      await this.finalizeDraft(step, job.generationId, owner);
    }
  }

  private async copyBase(step: WorkflowStep, job: DraftJob): Promise<void> {
    const base = job.baseGenerationId;
    if (!base) {
      return;
    }
    await step.do("copy-base-documents", STEP_CONFIG, async () => {
      await this.assertOpen(job.generationId);
      await copyBaseDocuments(this.db(), { draftGenerationId: job.generationId, baseGenerationId: base });
      return { copied: true };
    });
    // One page after another: side by side, their upserts are refused as too many requests.
    let after = 0;
    for (let page = 0; ; page += 1) {
      const result = await step.do(`copy-chunks-${page}`, STEP_CONFIG, async () => {
        await this.assertOpen(job.generationId);
        return copyBaseChunkPage(this.context(), {
          draftGenerationId: job.generationId,
          baseGenerationId: base,
          afterId: after,
        });
      });
      if (result.nextAfterId === null) {
        break;
      }
      after = result.nextAfterId;
    }
  }

  /** Re-chunks and re-embeds every base document into the draft. No embedding is reused. */
  private async reindexAll(step: WorkflowStep, job: DraftJob): Promise<void> {
    const base = job.baseGenerationId;
    if (!base) {
      throw new UploadFailure("INTERNAL", "there is no live generation to re-index");
    }
    const ids = await step.do("list-base-documents", STEP_CONFIG, async () => {
      const rows = await this.db()
        .prepare(`SELECT document_id FROM document_catalog WHERE generation_id = ? ORDER BY document_id`)
        .bind(base)
        .all<{ document_id: string }>();
      return rows.results.map((row) => row.document_id);
    });
    for (const [index, documentId] of ids.entries()) {
      await step.do(`reindex-${index}`, STEP_CONFIG, async () => {
        await this.assertOpen(job.generationId);
        return this.reindexDocument(job.generationId, base, documentId);
      });
    }
  }

  /** One document as a generation holds it: what a new version keeps, whatever its text or file become. */
  private async storedDocument(generationId: string, documentId: string) {
    const original = originalKeySql(generationId, documentId);
    const row = await this.db()
      .prepare(
        `SELECT k.title, k.department, k.access_scope, k.allowed_roles, k.allowed_departments,
                k.metadata, k.file_name, b.body, d.path, ${original.sql} AS original_key
         FROM document_catalog k
         JOIN document_bodies b ON b.document_id = k.document_id AND b.generation_id = k.generation_id
         JOIN documents d ON d.id = k.document_id
         WHERE k.generation_id = ? AND k.document_id = ?`,
      )
      .bind(...original.params, generationId, documentId)
      .first<{
        title: string;
        department: string | null;
        access_scope: "public" | "role" | "department" | "private";
        allowed_roles: string;
        allowed_departments: string;
        metadata: string;
        file_name: string;
        body: string;
        path: string;
        original_key: string | null;
      }>();
    if (!row) {
      throw new UploadFailure("INTERNAL", "the document isn't in its generation");
    }
    const metadata = JSON.parse(row.metadata) as Record<string, unknown>;
    const doc: Omit<DocumentToIndex, "r2Key"> = {
      documentId,
      title: row.title,
      sourcePath: row.path,
      sourceName: typeof metadata.source_name === "string" ? metadata.source_name : row.file_name,
      accessScope: row.access_scope,
      allowedRoles: JSON.parse(row.allowed_roles) as string[],
      allowedDepartments: JSON.parse(row.allowed_departments) as string[],
      metadata,
      fileName: row.file_name,
    };
    return { doc, department: row.department, body: row.body, originalKey: row.original_key };
  }

  /** The live document a replacement file is a new version of. */
  private async replacedDocument(job: FileJob) {
    if (!job.baseGenerationId) {
      throw new UploadFailure("INTERNAL", "the file replaces nothing live");
    }
    const { doc, ...stored } = await this.storedDocument(job.baseGenerationId, job.documentId);
    const { source_url: _original, content_sha: _bytes, ...metadata } = doc.metadata as Record<string, unknown>;
    // Once synced, now corrected here: it's no longer the file at the original's link, nor its bytes or the version a sync knows.
    return { ...stored, doc: { ...doc, metadata: "source_sha" in metadata ? { ...metadata, source_sha: "" } : metadata } };
  }

  private async reindexDocument(generationId: string, base: string, documentId: string): Promise<{ chunks: number }> {
    const db = this.db();
    const stored = await this.storedDocument(base, documentId);
    // The file it came from, so it can still be downloaded. A seeded document has none.
    const doc: DocumentToIndex = { ...stored.doc, r2Key: stored.originalKey ?? `corpus/${generationId}/${documentId}.md` };
    // A re-index reads the stored text, not the file: text read from a picture gets its tables written here too.
    const body = isImageFile(doc.fileName ?? "") ? pipeTables(stored.body).text : stored.body;
    const context = this.context();
    const written = await writeDocumentChunks(context, {
      generationId,
      doc,
      body,
      documentSourceId: null,
    });
    for (let from = 0; from < written.chunkCount; from += EMBED_RANGE) {
      await embedChunkRange(context, {
        generationId,
        documentId,
        from,
        to: Math.min(written.chunkCount, from + EMBED_RANGE),
        reuseFromGenerationId: null,
      });
    }
    await finalizeDocument(context, { generationId, doc, body, department: stored.department });
    return { chunks: written.chunkCount };
  }

  // ---- reconcile and checks ----------------------------------------------

  /**
   * Runs exactly once per draft: the instance that wins the claim does the
   * reconcile and the checks. The claim belongs to this workflow instance, so a
   * retried claim step resumes it instead of abandoning the draft.
   */
  private async finalizeDraft(step: WorkflowStep, generationId: string, owner: string): Promise<void> {
    const claimed = await step.do("claim-finalize", STEP_CONFIG, async () => ({
      claimed: await claimFinalize(this.db(), generationId, owner),
    }));
    if (!claimed.claimed) {
      return;
    }
    if (!(await this.reserveWithinBudget(step, generationId, owner))) {
      return;
    }
    await this.runChecks(step, generationId, owner);
  }

  /**
   * Reconcile, the ACL parity probe, the retrieval and ACL guard (over the
   * draft's own documents, and outside production the Brightwell questions too),
   * then the recorded verdict. `owner` holds the draft's finalize claim: if the draft was
   * reopened for another change since, the verdict is dropped.
   *
   * A failure that may only be a service that didn't answer starts them all over after a wait, a few times
   * (CHECK_AGAIN_WAITS_S). A verdict always comes from one whole round.
   */
  private async runChecks(step: WorkflowStep, generationId: string, owner: string): Promise<void> {
    for (let round = 0; ; round += 1) {
      const status = await this.runCheckRound(stepsOfRound(step, round), generationId, owner, round);
      if (status !== "again") {
        return;
      }
      await step.sleep(`check-again-${round}`, `${CHECK_AGAIN_WAITS_S[round]} seconds`);
    }
  }

  private async runCheckRound(
    step: ChecksStep,
    generationId: string,
    owner: string,
    round: number,
  ): Promise<"passed" | "failed" | "superseded" | "again"> {
    const context = this.context();
    const { inventory, partlyConfigured } = this.inventorySettings();
    // Waiting can't bring a missing setting.
    const mayRecover = context.ai !== null && !partlyConfigured && round < CHECK_AGAIN_WAITS_S.length;
    // A MutationPendingError is thrown on purpose: the step retries until every
    // ledger vector is visible in the index.
    // The first round waits for the index to catch up with the draft's writes. There are none after that.
    const indexWaits = round === 0 ? RECONCILE_WAITS_S : [];
    const reconciled = await reconcileWithFinalRecord(
      step,
      (missingIsPending) =>
        reconcileDraft({
          db: context.db,
          vectors: context.vectors,
          inventory,
          inventoryPartlyConfigured: partlyConfigured,
          generationId,
          owner,
          missingIsPending,
        }),
      context.vectors ? "ledger_getbyids" : "keyword_only",
      indexWaits,
    );
    const probe = await step.do("acl-parity", STEP_CONFIG, async () => {
      const documents = await this.probedAclDocuments(generationId);
      return aclParityProbe(this.db(), generationId, documents);
    });
    const documents = await this.checkDocuments(step, generationId, reconciled.reconciled, indexWaits);
    const questions =
      holdsSampleCompany({ RUNTIME_ENV: parseRuntimeEnv(this.env.RUNTIME_ENV) })
        ? await this.askSampleQuestions(step, generationId, reconciled.reconciled)
        : NOT_ASKED;
    const verdict = await step.do("finish-checks", STEP_CONFIG, async () => {
      const draft = await getDraft(this.db(), generationId);
      // Synced documents must carry their sync's ACL snapshot; a mismatch is a leak.
      const synced = await syncedSourceAclCheck(this.db(), generationId);
      const changes = draft?.kind === "upload" ? await draftChanges(this.db(), draft) : null;
      const aclLeaks = probe.leaks + documents.leaks + questions.leaks + synced.aclMismatches;
      const decision = decideChecks({
        reconciled: reconciled.reconciled,
        aclLeaks,
        parityErrors: probe.parityErrors + documents.parityErrors,
        liveRecall: questions.liveRecall,
        retrievalAvailable: documents.available && questions.available,
        // A reader change is a change to the draft, like an added file.
        documentsAdded: changes ? changes.added + changes.readersChanged : null,
        documentsRemoved: changes?.removed ?? null,
      });
      const { errorCode, status } = decision;
      if (mayRecover && errorCode !== null && RERUNNABLE_FAILURES.includes(errorCode)) {
        // Discarded, or reopened for a change that brings its own checks: nothing to come back for.
        return { status: (await checksOwner(this.db(), generationId)) === owner ? ("again" as const) : ("superseded" as const) };
      }
      const recorded = await finishCheckRun(this.db(), generationId, owner, {
        status,
        reconciled: reconciled.reconciled,
        mode: reconciled.mode,
        inventoryChecked: reconciled.inventoryChecked,
        orphanVectors: reconciled.orphanVectors,
        orphanVectorsInDraft: reconciled.orphanVectorsInDraft,
        aclLeaks,
        liveRecall: questions.liveRecall === "not_applicable" ? null : questions.liveRecall,
        questionsRun: questions.questionsRun,
        titleSearch: documents.titleSearch,
        errorCode,
      });
      if (!recorded) {
        return { status: "superseded" as const };
      }
      if (status === "passed") {
        await markDraftReady(this.db(), generationId, owner);
      }
      return { status };
    });
    if (verdict.status === "passed") {
      // Only a Drive folder's own draft, and only where an admin turned that on; every other draft waits for a click.
      await step.do("auto-publish", STEP_CONFIG, async () => ({ published: await autoPromoteDraft(this.db(), generationId) }));
    }
    return verdict.status;
  }

  /**
   * The guard every draft passes, whatever documents it holds (decision 0029): who may read every chunk of it, then
   * real searches for some of its documents. Either one that can't run fails the draft, and a leak the other found
   * still counts. The search waits while the index still returns a document the draft no longer has: reconciliation
   * only sees those where it can list the whole index.
   */
  private async checkDocuments(
    step: ChecksStep,
    generationId: string,
    reconciled: boolean,
    indexWaits: readonly number[],
  ): Promise<DocumentCheck> {
    const { db, ai } = this.context();
    const orNull = async <T>(what: string, run: Promise<T>): Promise<T | null> => {
      try {
        return await run;
      } catch (error) {
        console.error("draft check failed", what, generationId, errorSummary(error));
        return null;
      }
    };
    const readers = await orNull(
      "readers",
      step.do("acl-whole-draft", STEP_CONFIG, async () => {
        try {
          return await wholeDraftAclCheck(db, generationId);
        } catch (error) {
          if (!isMalformedReaders(error)) {
            throw error;
          }
          // Running it again can't help, so it isn't told as an outage: the stored readers match no rule.
          console.error("draft readers can't be parsed", generationId, errorSummary(error));
          return { leaks: 0, parityErrors: 1, chunks: 0 };
        }
      }),
    );
    const found =
      ai && reconciled
        ? await orNull(
            "search",
            withIndexWait(
              step,
              "search-probe",
              async () =>
                probeDraftSearch({
                  db,
                  ai,
                  vectorize: (this.env.VECTORIZE as unknown as VectorizeIndex | undefined) ?? null,
                  generationId,
                }),
              indexWaits,
            ),
          )
        : null;
    return {
      leaks: (readers?.leaks ?? 0) + (found?.leaks ?? 0),
      parityErrors: readers?.parityErrors ?? 0,
      titleSearch: found && { searched: found.searched, missed: found.missed },
      available: readers !== null && found !== null,
    };
  }

  /** What our own corpus adds: the locked Brightwell questions, asked of the draft. */
  private async askSampleQuestions(step: ChecksStep, generationId: string, reconciled: boolean): Promise<QuestionCheck> {
    const { db, ai } = this.context();
    if (!ai || !reconciled) {
      return { ...aggregateRecall([]), available: false };
    }
    const starts = Array.from({ length: Math.ceil(fixture.questions.length / RETRIEVAL_BATCH) }, (_, i) => i * RETRIEVAL_BATCH);
    // Each batch asks its questions one after another, and the batches run side by side.
    const settled = await Promise.allSettled(
      starts.map((from) =>
        step.do(`retrieval-${from / RETRIEVAL_BATCH}`, STEP_CONFIG, async () =>
          runRetrievalBatch({
            db,
            ai,
            vectorize: (this.env.VECTORIZE as unknown as VectorizeIndex | undefined) ?? null,
            generationId,
            fixture,
            from,
            to: Math.min(fixture.questions.length, from + RETRIEVAL_BATCH),
          }),
        ),
      ),
    );
    const batches = settled.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
    return { ...aggregateRecall(batches), available: batches.length === starts.length };
  }

  /**
   * Reserves a check run. When the daily budget is spent the owner keeps
   * waiting: it sleeps to the start of the next UTC day and tries again in a new
   * durable step, so a paused draft resumes by itself. Gives up (draft stays
   * paused for an operator) after MAX_BUDGET_WINDOWS days, or as soon as the
   * draft is no longer open or was reopened for another change.
   */
  private async reserveWithinBudget(step: WorkflowStep, generationId: string, owner: string): Promise<boolean> {
    const limit = draftChecksPerDay(parseRuntimeEnv(this.env.RUNTIME_ENV));
    const first = await step.do("reserve-checks", STEP_CONFIG, async () => ({
      outcome: await reserveCheckRun(this.db(), generationId, owner, Date.now(), limit),
    }));
    let outcome: "started" | "paused" | "existing" | "superseded" | "closed" = first.outcome;
    for (let window = 0; outcome === "paused"; window += 1) {
      if (window >= MAX_BUDGET_WINDOWS) {
        return false;
      }
      const next = await step.do(`budget-window-${window}`, STEP_CONFIG, async () => {
        const now = Date.now();
        const at = (Math.floor(now / DAY_MS) + 1) * DAY_MS;
        return { at, ms: at - now };
      });
      await step.sleep(`wait-for-budget-${window}`, next.ms);
      const retry = await step.do(`reserve-checks-${window + 1}`, STEP_CONFIG, async () => {
        if (!(await draftAcceptsWrites(this.db(), generationId))) {
          return { outcome: "closed" as const };
        }
        // The window opened at `next.at`; count the day from there even if the wake-up was early.
        return { outcome: await reserveCheckRun(this.db(), generationId, owner, Math.max(Date.now(), next.at), limit) };
      });
      outcome = retry.outcome;
    }
    return outcome !== "closed" && outcome !== "superseded";
  }

  /**
   * Every document the draft's readers were chosen for: its ready uploads and
   * the documents an admin gave new readers. Each must carry exactly those
   * readers, or the probe counts a leak and the draft can't be promoted.
   */
  private async probedAclDocuments(generationId: string): Promise<AclProbeDocument[]> {
    const changed = await changedReaders(this.db(), generationId);
    return [
      ...(await this.uploadedAclDocuments(generationId)),
      ...changed.map(({ documentId, acl }) => ({ documentId, ...acl })),
    ];
  }

  private async uploadedAclDocuments(generationId: string): Promise<AclProbeDocument[]> {
    const rows = await this.db()
      .prepare(
        `SELECT DISTINCT f.document_id, b.access_scope, b.allowed_roles, b.allowed_departments
         FROM upload_files f JOIN upload_batches b ON b.id = f.batch_id
         WHERE b.generation_id = ? AND f.stage = 'ready'`,
      )
      .bind(generationId)
      .all<{
        document_id: string;
        access_scope: "public" | "department" | "role";
        allowed_roles: string;
        allowed_departments: string;
      }>();
    return rows.results.map((row) => ({
      documentId: row.document_id,
      accessScope: row.access_scope,
      allowedRoles: JSON.parse(row.allowed_roles) as string[],
      allowedDepartments: JSON.parse(row.allowed_departments) as string[],
    }));
  }
}
