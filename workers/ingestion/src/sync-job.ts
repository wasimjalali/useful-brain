/**
 * The `sync` job: one GitHub sync into a draft it opens itself (plan
 * docs/plans/2026-12-10-github-connector.md §3 and §5).
 *
 * list -> open (base check, atomic link) -> fetch pages -> wait for files ->
 * stale removal -> succeed -> finalize. Every step re-reads the sync and the
 * connector row before it acts, a token is decrypted only inside a step that
 * calls GitHub, and no step returns a token, a header or a GitHub body. Any
 * failure fails the sync, and its draft once it linked one.
 */

import type { WorkflowStep } from "cloudflare:workers";
import { NonRetryableError } from "cloudflare:workflows";

import { GithubClient, GithubClientError } from "../../../src/lib/connectors/github-client";
import {
  planRateLimitWait,
  throttleBeforeFetch,
  type RateLimitState,
} from "../../../src/lib/connectors/github-rate-limit";
import {
  canDeleteStale,
  isPermanentFileFailure,
  planSync,
  planOpensDraft,
  staleRemovals,
  type FileOutcome,
  type ListedFile,
  type SyncPlan,
} from "../../../src/lib/connectors/github-tree";
import { openToken, TokenEnvelopeError, type SealedToken } from "../../../src/lib/connectors/token-envelope";
import { writeOperationalLog } from "../../../src/lib/cf/operational-log";
import { isUploadErrorCode } from "../../../src/lib/ingest/error-codes";
import { isWorkflowAlreadyExists } from "../../../src/lib/ingest/workflow-id";
import { activeGenerationId, type SqlExecutor } from "../../../src/lib/store/corpus-d1";
import {
  connectorCatalog,
  failSync,
  endSyncNothingChanged,
  finishSync,
  getConnectorSync,
  insertSyncedFile,
  linkSyncToDraft,
  recordSyncCommit,
  syncBatchId,
  syncDocumentId,
  syncedFileStage,
  syncedObjectKey,
  syncFileId,
  type ConnectorSync,
  type SyncStatus,
} from "../../../src/lib/store/connector-syncs";
import { getConnector, markConnectorNeedsToken, readSealedToken } from "../../../src/lib/store/connectors";
import { draftAcceptsWrites, ensureOpenDraft, getDraft, getOpenDraft, markJobPublished } from "../../../src/lib/store/drafts";

const STEP_CONFIG = {
  retries: { limit: 3, delay: "5 seconds", backoff: "exponential" },
  timeout: "10 minutes",
} as const;
/** One request at a time, 10 files a step. */
export const FETCH_PAGE = 10;
const REMOVE_PAGE = 20;
const WAIT_POLL = "30 seconds";

export type SyncHost = {
  db: SqlExecutor;
  sources: { put(key: string, value: Uint8Array): Promise<unknown> };
  workflow: { create(options: { id: string; params: { jobId: string; idempotencyKey: string } }): Promise<unknown> };
  privateKey: unknown;
  removeDocument(generationId: string, documentId: string): Promise<void>;
  finalizeDraft(step: WorkflowStep, generationId: string, owner: string): Promise<void>;
};

/** The codes a sync fails with. A thrown error's message is one of them, never free text. */
const SYNC_ERROR_CODES = new Set([
  "SYNC_CLOSED",
  "CONNECTOR_REVOKED",
  "KEY_UNAVAILABLE",
  "TOKEN_UNREADABLE",
  "TOKEN_REJECTED",
  "BRANCH_NOT_FOUND",
  "REPOSITORY_MOVED",
  "GITHUB_UNAVAILABLE",
  "RATE_LIMITED",
  "TIMED_OUT",
  "DRAFT_BUSY",
  "BASE_CHANGED",
  "DRAFT_CLOSED",
  "TREE_TRUNCATED",
  "LISTING_INVALID",
  "SYNC_TOO_LARGE",
  "INTERNAL",
]);

/** A stop outside a step. Inside one, `NonRetryableError` with the code does the same. */
class SyncStop extends Error {
  constructor(code: string) {
    super(code);
    this.name = "SyncStop";
  }
}

/** A failed step rejects with the step's error, its name sometimes folded into the message. */
function syncErrorCode(error: unknown): string {
  const message = (error instanceof Error ? error.message : "").replace(/^(?:[A-Za-z]*Error: )+/, "");
  return SYNC_ERROR_CODES.has(message) || isUploadErrorCode(message) ? message : "INTERNAL";
}

type RateLimited = { rateLimitedUntil: number; nowMs: number };
type Throttle = { rate: RateLimitState; nowMs: number };

function isRateLimited(value: object): value is RateLimited {
  return "rateLimitedUntil" in value;
}

/**
 * Re-reads the sync and the connector inside a step. A sync no longer in an
 * expected status (or on another draft), past its deadline, or whose connector
 * is revoked or has no token stops here, before any GitHub call.
 */
async function guard(
  host: SyncHost,
  syncId: string,
  allowed: SyncStatus[],
  generationId: string | null = null,
): Promise<{ sync: ConnectorSync; sealed: SealedToken }> {
  const sync = await getConnectorSync(host.db, syncId);
  if (!sync || !allowed.includes(sync.status) || (generationId !== null && sync.generationId !== generationId)) {
    throw new NonRetryableError("SYNC_CLOSED");
  }
  if (Date.now() > sync.deadlineAt) {
    throw new NonRetryableError("TIMED_OUT");
  }
  const connector = await readSealedToken(host.db, sync.connectorId);
  if (!connector || connector.status === "revoked" || !connector.sealed) {
    throw new NonRetryableError("CONNECTOR_REVOKED");
  }
  if (connector.status === "needs_token") {
    throw new NonRetryableError("TOKEN_REJECTED");
  }
  return { sync, sealed: connector.sealed };
}

/** The decrypted token stays inside the step that calls this. */
async function openClient(host: SyncHost, sync: ConnectorSync, sealed: SealedToken): Promise<GithubClient> {
  try {
    return new GithubClient(await openToken(sealed, sync.connectorId, host.privateKey));
  } catch (error) {
    if (error instanceof TokenEnvelopeError) {
      throw new NonRetryableError(error.code);
    }
    throw error;
  }
}

/**
 * A GitHub failure inside a step: a rate limit becomes a value the workflow
 * waits on; a refused token flags the connector and stops the sync; anything
 * transient throws a retryable code. Only codes leave, never the body.
 */
async function githubFailure(
  host: SyncHost,
  error: unknown,
  sync: ConnectorSync,
  ciphertext: string,
): Promise<RateLimited> {
  if (!(error instanceof GithubClientError)) {
    throw error;
  }
  switch (error.code) {
    case "RATE_LIMITED": {
      const nowMs = error.atMs ?? Date.now();
      return { rateLimitedUntil: error.retryAtMs ?? nowMs, nowMs };
    }
    case "TOKEN_REJECTED":
      await markConnectorNeedsToken(host.db, { id: sync.connectorId, ciphertext });
      throw new NonRetryableError("TOKEN_REJECTED");
    case "BRANCH_NOT_FOUND":
      throw new NonRetryableError("BRANCH_NOT_FOUND");
    case "REDIRECT_REFUSED":
      throw new NonRetryableError("REPOSITORY_MOVED");
    case "RESPONSE_INVALID":
    case "REQUEST_REFUSED":
      throw new NonRetryableError("LISTING_INVALID");
    default:
      throw new Error("GITHUB_UNAVAILABLE");
  }
}

type Listed = {
  activeGenerationId: string | null;
  connectorId: string;
  sourceId: string;
  plan: SyncPlan;
} & Throttle;

async function listStep(host: SyncHost, syncId: string): Promise<Listed | RateLimited> {
  const { sync, sealed } = await guard(host, syncId, ["queued"]);
  if (await getOpenDraft(host.db)) {
    throw new NonRetryableError("DRAFT_BUSY");
  }
  const connector = await getConnector(host.db, sync.connectorId);
  if (!connector) {
    throw new NonRetryableError("CONNECTOR_REVOKED");
  }
  const client = await openClient(host, sync, sealed);
  let tree;
  let commitSha;
  try {
    await client.getRepository(sync.owner, sync.repo);
    ({ commitSha } = await client.getBranch(sync.owner, sync.repo, sync.branch));
    tree = await client.getTree(sync.owner, sync.repo, commitSha);
  } catch (error) {
    return githubFailure(host, error, sync, sealed.ciphertext);
  }
  const active = await activeGenerationId(host.db);
  const catalog = active ? await connectorCatalog(host.db, active, connector.sourceId) : [];
  const plan = planSync({ tree, pathPrefix: sync.pathPrefix, sourceId: connector.sourceId, snapshotAcl: sync.acl, catalog });
  await recordSyncCommit(host.db, syncId, commitSha);
  // Only what later steps read: the full listing and the unchanged files stay out of workflow state.
  const kept: SyncPlan = plan.ok ? { ...plan, files: [], unchanged: [] } : plan;
  return {
    activeGenerationId: active,
    connectorId: sync.connectorId,
    sourceId: connector.sourceId,
    plan: kept,
    rate: client.lastRateLimit,
    nowMs: Date.now(),
  };
}

async function startJob(host: SyncHost, id: string): Promise<void> {
  try {
    await host.workflow.create({ id, params: { jobId: id, idempotencyKey: id } });
  } catch (error) {
    if (!isWorkflowAlreadyExists(error)) {
      throw error;
    }
  }
}

/** The draft's own job: created once the draft exists, so it's never orphaned, and marked so maintenance doesn't republish it. */
async function startDraftJob(host: SyncHost, generationId: string): Promise<void> {
  await startJob(host, generationId);
  await markJobPublished(host.db, generationId, generationId);
}

/**
 * Opens a draft and links the sync to it (plan §3 step 4). Nothing is written
 * unless the base is still the generation the listing diffed against and this
 * sync created the draft.
 */
async function openStep(host: SyncHost, syncId: string, listed: Listed): Promise<{ generationId: string }> {
  const { sync } = await guard(host, syncId, ["queued", "running"]);
  if (sync.status === "running" && sync.generationId) {
    // A re-run after the link committed and the answer was lost.
    if (await linkSyncToDraft(host.db, { syncId, generationId: sync.generationId })) {
      await startDraftJob(host, sync.generationId);
      return { generationId: sync.generationId };
    }
    throw new NonRetryableError("SYNC_CLOSED");
  }
  if ((await activeGenerationId(host.db)) !== listed.activeGenerationId) {
    throw new NonRetryableError("BASE_CHANGED");
  }
  const { draft, created } = await ensureOpenDraft(host.db, { kind: "upload", createdBy: sync.requestedBy });
  if (!created) {
    throw new NonRetryableError("DRAFT_BUSY");
  }
  if (draft.baseGenerationId !== listed.activeGenerationId) {
    // A promotion landed in between. The draft still gets its job, so it ends like any draft that added nothing.
    await startDraftJob(host, draft.generationId);
    throw new NonRetryableError("BASE_CHANGED");
  }
  const linked = await linkSyncToDraft(host.db, { syncId, generationId: draft.generationId });
  await startDraftJob(host, draft.generationId);
  if (!linked) {
    throw new NonRetryableError("DRAFT_BUSY");
  }
  return { generationId: draft.generationId };
}

type Ctx = { syncId: string; generationId: string; connectorId: string; sourceId: string };

/** Files listed but over the per-file budget: a failed `FILE_TOO_LARGE` row each, never fetched. */
async function tooLargeStep(host: SyncHost, ctx: Ctx, files: ListedFile[]): Promise<{ rows: number }> {
  await guard(host, ctx.syncId, ["running"], ctx.generationId);
  for (const file of files) {
    const stage = await insertSyncedFile(host.db, {
      ...ctx,
      fileId: await syncFileId(ctx.syncId, file.path),
      path: file.path,
      size: file.size,
      documentId: await syncDocumentId(ctx.sourceId, file.path),
      r2Key: null,
      failedCode: "FILE_TOO_LARGE",
    });
    if (stage === null) {
      throw new NonRetryableError("SYNC_CLOSED");
    }
  }
  return { rows: files.length };
}

/**
 * One fetch page: blob by SHA, content-addressed R2 put, guarded row insert,
 * then the file's own workflow instance. A re-run skips rows that exist and
 * writes the same keys. A rate limit stops the page; the workflow waits and
 * runs it again.
 */
async function fetchStep(host: SyncHost, ctx: Ctx, files: ListedFile[]): Promise<Throttle | RateLimited> {
  const { sync, sealed } = await guard(host, ctx.syncId, ["running"], ctx.generationId);
  const client = await openClient(host, sync, sealed);
  for (const file of files) {
    const fileId = await syncFileId(ctx.syncId, file.path);
    let stage = await syncedFileStage(host.db, ctx.syncId, ctx.generationId, fileId);
    if (stage === null) {
      let bytes: Uint8Array | null;
      try {
        bytes = await client.getBlob(sync.owner, sync.repo, file.sha);
      } catch (error) {
        return githubFailure(host, error, sync, sealed.ciphertext);
      }
      const r2Key = bytes === null ? null : syncedObjectKey(ctx.connectorId, file.sha);
      if (bytes !== null && r2Key !== null) {
        await host.sources.put(r2Key, bytes);
      }
      stage = await insertSyncedFile(host.db, {
        ...ctx,
        fileId,
        path: file.path,
        size: file.size,
        documentId: await syncDocumentId(ctx.sourceId, file.path),
        r2Key,
        failedCode: bytes === null ? "FILE_TOO_LARGE" : null,
      });
    }
    if (stage === null) {
      throw new NonRetryableError("SYNC_CLOSED");
    }
    if (stage !== "failed") {
      await startJob(host, fileId);
    }
  }
  return { rate: client.lastRateLimit, nowMs: Date.now() };
}

type WaitState = { done: false } | { done: true; outcomes: FileOutcome[] };

/** Base copy done and every file of the sync's batch terminal. */
async function waitStep(host: SyncHost, ctx: Ctx): Promise<WaitState> {
  await guard(host, ctx.syncId, ["running"], ctx.generationId);
  const draft = await getDraft(host.db, ctx.generationId);
  if (!draft || draft.closedAt !== null) {
    throw new NonRetryableError("DRAFT_CLOSED");
  }
  const rows = await host.db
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

async function removeStep(host: SyncHost, ctx: Ctx, documentIds: string[]): Promise<{ removed: number }> {
  await guard(host, ctx.syncId, ["running"], ctx.generationId);
  if (!(await draftAcceptsWrites(host.db, ctx.generationId))) {
    throw new NonRetryableError("DRAFT_CLOSED");
  }
  for (const documentId of documentIds) {
    await host.removeDocument(ctx.generationId, documentId);
  }
  return { removed: documentIds.length };
}

/**
 * Runs one sync. Rate-limit waits are planned from step outputs only (no
 * wall clock outside a step), count toward the deadline and never start when
 * they would end after it.
 */
export async function runSyncJob(host: SyncHost, step: WorkflowStep, syncId: string, owner: string): Promise<string> {
  let waits = 0;
  let deadlineAtMs = 0;
  const wait = async (untilMs: number, nowMs: number) => {
    const plan = planRateLimitWait({ retryAtMs: untilMs, nowMs, deadlineAtMs, waitsSoFar: waits });
    if (plan.kind === "fail") {
      throw new SyncStop("RATE_LIMITED");
    }
    waits += 1;
    await step.do(`rate-limit-wait-${waits}`, async () => ({ sleepMs: plan.sleepMs, untilMs: plan.untilMs }));
    await step.sleep(`rate-limit-sleep-${waits}`, plan.sleepMs);
  };
  /** A GitHub step, run again under a new name after each rate-limit wait. */
  const githubStep = async <T extends object>(name: string, run: () => Promise<T | RateLimited>): Promise<T> => {
    for (let attempt = 0; ; attempt += 1) {
      // Both shapes are plain data; the cast only spares the step API's Serializable mapping over a generic.
      const result = (await step.do(
        attempt === 0 ? name : `${name}-after-wait-${attempt}`,
        STEP_CONFIG,
        run as () => Promise<RateLimited>,
      )) as T | RateLimited;
      if (!isRateLimited(result)) {
        return result;
      }
      await wait(result.rateLimitedUntil, result.nowMs);
    }
  };

  try {
    const deadline = await step.do("sync-deadline", STEP_CONFIG, async () => {
      const sync = await getConnectorSync(host.db, syncId);
      return { deadlineAtMs: sync?.deadlineAt ?? 0 };
    });
    deadlineAtMs = deadline.deadlineAtMs;
    const listed = await githubStep<Listed>("sync-list", () => listStep(host, syncId));
    const { plan } = listed;
    if (!plan.ok) {
      throw new SyncStop(plan.code);
    }
    if (!planOpensDraft(plan)) {
      await step.do("sync-no-changes", STEP_CONFIG, async () => {
        if (!(await finishSync(host.db, syncId, "no_changes"))) {
          throw new NonRetryableError("SYNC_CLOSED");
        }
        return { status: "no_changes" };
      });
      return "no_changes";
    }

    const opened = await step.do("sync-open", STEP_CONFIG, () => openStep(host, syncId, listed));
    const ctx: Ctx = { syncId, generationId: opened.generationId, connectorId: listed.connectorId, sourceId: listed.sourceId };
    if (plan.tooLarge.length > 0) {
      await step.do("sync-too-large", STEP_CONFIG, () => tooLargeStep(host, ctx, plan.tooLarge));
    }
    let throttle: Throttle = listed;
    for (let page = 0; page * FETCH_PAGE < plan.fetch.length; page += 1) {
      const until = throttleBeforeFetch(throttle.rate, FETCH_PAGE, throttle.nowMs);
      if (until !== null) {
        await wait(until, throttle.nowMs);
      }
      const files = plan.fetch.slice(page * FETCH_PAGE, (page + 1) * FETCH_PAGE);
      throttle = await githubStep<Throttle>(`sync-fetch-${page}`, () => fetchStep(host, ctx, files));
      if (until !== null) {
        // The wait reached the reset, so the counter read before it is stale.
        throttle = { ...throttle, rate: { remaining: null, resetAtMs: null } };
      }
    }

    let outcomes: FileOutcome[] | null = null;
    for (let poll = 0; outcomes === null; poll += 1) {
      const state = await step.do(`sync-wait-${poll}`, STEP_CONFIG, () => waitStep(host, ctx));
      if (state.done) {
        outcomes = state.outcomes;
      } else {
        await step.sleep(`sync-wait-sleep-${poll}`, WAIT_POLL);
      }
    }
    if (!canDeleteStale(plan, outcomes)) {
      // A file failed in a way a retry could fix: never promote a mix of commits.
      const transient = outcomes.find((outcome) => outcome.status === "failed" && !isPermanentFileFailure(outcome.code));
      throw new SyncStop(transient?.status === "failed" ? transient.code : "INTERNAL");
    }
    const removals = staleRemovals(plan, outcomes).map((entry) => entry.documentId);
    if (removals.length === 0 && !outcomes.some((outcome) => outcome.status === "ready")) {
      const ended = await step.do("sync-nothing-changed", STEP_CONFIG, async () => ({
        ended: await endSyncNothingChanged(host.db, { syncId, generationId: ctx.generationId }),
      }));
      if (ended.ended) {
        return "no_changes";
      }
    }
    for (let page = 0; page * REMOVE_PAGE < removals.length; page += 1) {
      const ids = removals.slice(page * REMOVE_PAGE, (page + 1) * REMOVE_PAGE);
      await step.do(`sync-remove-${page}`, STEP_CONFIG, () => removeStep(host, ctx, ids));
    }
    await step.do("sync-succeed", STEP_CONFIG, async () => {
      if (!(await finishSync(host.db, syncId, "succeeded"))) {
        throw new NonRetryableError("SYNC_CLOSED");
      }
      writeOperationalLog({ requestId: crypto.randomUUID(), operation: "connector-sync", status: "ok", durationMs: 0 });
      return { status: "succeeded" };
    });
    await host.finalizeDraft(step, ctx.generationId, owner);
    return "succeeded";
  } catch (error) {
    const code = syncErrorCode(error);
    await step.do("sync-fail", STEP_CONFIG, async () => {
      await failSync(host.db, syncId, code);
      writeOperationalLog({
        requestId: crypto.randomUUID(),
        operation: "connector-sync",
        status: "error",
        durationMs: 0,
        errorCode: code,
      });
      return { failed: code };
    });
    return "failed";
  }
}
