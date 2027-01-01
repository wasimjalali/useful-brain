/**
 * The Drive sync job: one shared folder into a draft it opens itself
 * (docs/decisions/0017-google-drive-sync.md).
 *
 * list -> fetch what changed into R2 -> list again -> open the draft -> index
 * -> take stale documents out -> succeed -> checks. Drive has no commit to pin,
 * so the second listing is what makes it one version of the folder: the draft
 * opens only when both listings match, and otherwise the round starts again
 * from the newer one. Until then nothing is written but originals in R2, each
 * under its own version. Every step re-reads the sync and the folder before it
 * acts, and no step returns a token, a header or a Drive body.
 */

import type { WorkflowStep, WorkflowStepContext } from "cloudflare:workers";
import { NonRetryableError } from "cloudflare:workflows";

import { driveFileUrl, DriveClient, DriveClientError, parseServiceAccountKey } from "../../../src/lib/connectors/drive-client";
import {
  isPermanentIssue,
  leaveOut,
  listDriveFolder,
  planDriveSync,
  type DriveFile,
  type DriveIssue,
  type DriveIssueCode,
  type DrivePlan,
  type ListingFailure,
  type PlannedFile,
} from "../../../src/lib/connectors/drive-listing";
import { planRateLimitWait } from "../../../src/lib/connectors/github-rate-limit";
import { errorCause, writeOperationalLog } from "../../../src/lib/cf/operational-log";
import type { RuntimeEnv } from "../../../src/lib/auth/identity-mode";
import { hasRereadBudget } from "../../../src/lib/ingest/draft-checks";
import { codeOf, isUploadErrorCode, UploadFailure } from "../../../src/lib/ingest/error-codes";
import { isPdf } from "../../../src/lib/ingest/pdf-reader";
import { MAX_UPLOAD_BYTES } from "../../../src/lib/ingest/upload-validation";
import {
  DRIVE_LEDGER,
  endSyncNothingChanged,
  finishSync,
  insertSyncedFile,
  SYNC_DEADLINE_MS,
  syncDocumentId,
  syncedObjectKey,
  syncFileId,
  type SyncStatus,
} from "../../../src/lib/store/connector-syncs";
import { activeGenerationId } from "../../../src/lib/store/corpus-d1";
import { requestDocumentChange } from "../../../src/lib/store/draft-actions";
import { getOpenDraft, markJobPublished } from "../../../src/lib/store/drafts";
import {
  driveDocuments,
  driveFileIssues,
  drivePdfReads,
  failDriveSync,
  getDriveSync,
  liveBody,
  otherFolderIds,
  recordDriveResult,
  recordFailedPdfTry,
  renameDriveFolder,
  tidyDriveSyncs,
  type DriveSync,
  type RecordedChange,
} from "../../../src/lib/store/drive-folders";
import {
  filesSettled,
  openSyncDraft,
  removeFromDraft,
  REMOVE_PAGE,
  startJob,
  STEP_CONFIG,
  SyncStop,
  waitPoll,
  type SyncDraftHost,
  type WaitState,
} from "./sync-draft";

/** Files fetched per step, one request at a time. Each can be 25 MB. */
export const DRIVE_FETCH_PAGE = 5;
const INSERT_PAGE = 25;
/** Rounds of list, fetch and list again before a folder that keeps changing is left for the next check. */
const MAX_ROUNDS = 3;

export type DriveSyncHost = SyncDraftHost & {
  serviceAccountKey: unknown;
  runtimeEnv: RuntimeEnv;
  /** The text of a stored original. A file that can't be read throws UploadFailure. */
  readFile(r2Key: string, fileName: string): Promise<{ text: string }>;
};

/** The codes a Drive sync fails with (driveSyncErrorMessage says each). A thrown error's message is one of them, never free text. */
const SYNC_ERROR_CODES = new Set([
  "SYNC_CLOSED",
  "PAUSED",
  "DISCONNECTED",
  "KEY_UNAVAILABLE",
  "FOLDER_NOT_SHARED",
  "FOLDER_TRASHED",
  "SUBFOLDER_CLOSED",
  "LISTING_INCOMPLETE",
  "TOO_MANY_FILES",
  "FOLDER_CHANGING",
  "RATE_LIMITED",
  "DRIVE_UNAVAILABLE",
  "TIMED_OUT",
  "DRAFT_BUSY",
  "BASE_CHANGED",
  "DRAFT_CLOSED",
]);

/** A pause, a disconnect or the deadline, met inside a step whose other failures don't end the sync. */
const STOPS_SYNC = new Set(["SYNC_CLOSED", "PAUSED", "DISCONNECTED", "TIMED_OUT"]);

/**
 * What a file's index job ends with when that file, not the sync, may be the trouble. INDEX_UNAVAILABLE (search is
 * down) and DRAFT_CLOSED are about the whole sync, and so is MODELS_UNAVAILABLE the first time a file ends with it.
 */
const SKIPPABLE = new Set(["TIMED_OUT", "READ_FAILED", "NOT_RECEIVED", "INTERNAL", "MODELS_UNAVAILABLE"]);

/** The step that failed and its code. Never a file's name or anything in it. */
function logFileFailure(operation: string, errorCode: string, cause?: string) {
  writeOperationalLog({ requestId: crypto.randomUUID(), operation, status: "error", durationMs: 0, errorCode, cause });
}

/**
 * One file failing can be its own fault. When every file read failed, and more than one of them wasn't already skipped
 * last time, it's an outage: nothing changes.
 */
// `skippedBefore` is missing from a listing stored before this shipped.
function isOutage(failed: readonly string[], attempted: number, skippedBefore: readonly string[] | undefined): boolean {
  return failed.length === attempted && failed.filter((fileId) => !skippedBefore?.includes(fileId)).length > 1;
}

function syncErrorCode(error: unknown): string {
  const message = (error instanceof Error ? error.message : "").replace(/^(?:[A-Za-z]*Error: )+/, "");
  return SYNC_ERROR_CODES.has(message) || isUploadErrorCode(message) ? message : "INTERNAL";
}

/** Rate-limit waits so far, and whether the step has no retry left. */
type DriveAttempt = { waits: number; lastAttempt: boolean };

type RateLimited = { rateLimitedUntil: number; nowMs: number };

function isRateLimited(value: object): value is RateLimited {
  return "rateLimitedUntil" in value;
}

/** Re-reads the sync and its folder inside a step, before it does anything. */
async function guard(
  host: DriveSyncHost,
  syncId: string,
  allowed: SyncStatus[],
  generationId: string | null = null,
): Promise<DriveSync> {
  const sync = await getDriveSync(host.db, syncId);
  if (!sync || !allowed.includes(sync.status) || (generationId !== null && sync.generationId !== generationId)) {
    throw new NonRetryableError("SYNC_CLOSED");
  }
  if (Date.now() > sync.deadlineAt) {
    throw new NonRetryableError("TIMED_OUT");
  }
  if (sync.folder.state !== "connected") {
    throw new NonRetryableError(sync.folder.state === "paused" ? "PAUSED" : "DISCONNECTED");
  }
  return sync;
}

/** The key is read, and its access token lives, only inside the step that calls this. */
function openClient(host: DriveSyncHost): DriveClient {
  try {
    return new DriveClient(parseServiceAccountKey(host.serviceAccountKey));
  } catch {
    throw new NonRetryableError("KEY_UNAVAILABLE");
  }
}

/**
 * A Drive failure inside a step. A rate limit becomes a value the workflow
 * waits on, doubling from 16 to 64 seconds with up to a second of jitter as
 * Google asks, or longer when Drive says so. Anything else throws its code.
 */
function driveFailure(error: unknown, waitsSoFar: number): RateLimited {
  if (!(error instanceof DriveClientError)) {
    throw error;
  }
  switch (error.code) {
    case "RATE_LIMITED": {
      const nowMs = Date.now();
      const seconds = Math.max(Math.min(2 ** (4 + waitsSoFar), 64), error.retryAfterS ?? 0);
      return { rateLimitedUntil: nowMs + seconds * 1000 + Math.floor(Math.random() * 1000), nowMs };
    }
    case "KEY_UNAVAILABLE":
      throw new NonRetryableError("KEY_UNAVAILABLE");
    case "RESPONSE_INVALID":
      throw new Error("LISTING_INCOMPLETE");
    default:
      throw new Error("DRIVE_UNAVAILABLE");
  }
}

/** A complete listing compared with the live documents. Unchanged files stay out of workflow state. */
type Listed = {
  ok: true;
  digest: string;
  base: string | null;
  plan: DrivePlan;
  /** Files the last sync left out for a reason that may pass. */
  skippedBefore: string[];
};

async function listStep(host: DriveSyncHost, syncId: string, waits: number): Promise<Listed | ListingFailure | RateLimited> {
  const sync = await guard(host, syncId, ["queued"]);
  if (await getOpenDraft(host.db)) {
    throw new NonRetryableError("DRAFT_BUSY");
  }
  const { folder } = sync;
  let listing;
  try {
    listing = await listDriveFolder(openClient(host), folder.folderId, await otherFolderIds(host.db, folder.id));
  } catch (error) {
    return driveFailure(error, waits);
  }
  if (!listing.ok) {
    return listing;
  }
  if (listing.name !== folder.name) {
    await renameDriveFolder(host.db, folder, listing.name);
  }
  const base = await activeGenerationId(host.db);
  const known = await driveFileIssues(host.db, folder.id);
  const plan = planDriveSync({
    listing,
    acl: sync.acl,
    documents: base ? await driveDocuments(host.db, base, folder.sourceId) : [],
    known,
    read: await drivePdfReads(host.db, folder.id),
    retry: sync.trigger === "manual",
  });
  // Decided before a draft opens: one paused for want of a check run would hold up an admin's upload.
  if (plan.reread.length > 0 && !(await hasRereadBudget(host.db, host.runtimeEnv))) {
    for (const { previous, issue } of plan.reread.splice(0)) {
      if (issue) leaveOut(plan, issue, previous);
    }
  }
  const skippedBefore = known.filter(({ code }) => !isPermanentIssue(code)).map(({ fileId }) => fileId);
  return { ok: true, digest: listing.digest, base, plan, skippedBefore };
}

function hex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The bytes are the listed version's. A Google file has no checksum: the second listing vouches for it. */
async function isListedVersion(file: DriveFile, bytes: Uint8Array): Promise<boolean> {
  if (file.sha256 !== null) {
    return hex(await crypto.subtle.digest("SHA-256", bytes as BufferSource)) === file.sha256;
  }
  return file.md5 === null || hex(await crypto.subtle.digest("MD5", bytes as BufferSource)) === file.md5;
}

type Fetched = {
  /** Files that can't come in, each with why. */
  failed: Array<{ fileId: string; code: DriveIssueCode }>;
  /** Files that weren't there, or weren't the listed bytes: they changed or went away, so another round is needed. */
  moved: string[];
};

/**
 * One page of originals into R2, each under its version. One stored by an earlier round, sync or attempt isn't fetched
 * again. A file Drive still doesn't deliver on the last attempt is left out by name, so it can't hold up the others.
 */
async function fetchStep(
  host: DriveSyncHost,
  syncId: string,
  files: DriveFile[],
  { waits, lastAttempt }: DriveAttempt,
): Promise<Fetched | RateLimited> {
  const { folder } = await guard(host, syncId, ["queued"]);
  const client = openClient(host);
  const result: Fetched = { failed: [], moved: [] };
  for (const file of files) {
    const key = syncedObjectKey(folder.id, file.version);
    if (await host.sources.head(key)) {
      continue;
    }
    let bytes: Uint8Array | null;
    try {
      bytes = file.exportAs
        ? await client.export(file.fileId, file.exportAs, MAX_UPLOAD_BYTES)
        : await client.download(file.fileId, MAX_UPLOAD_BYTES);
    } catch (error) {
      if (error instanceof DriveClientError && (error.code === "EXPORT_TOO_LARGE" || error.code === "DOWNLOAD_BLOCKED")) {
        result.failed.push({ fileId: file.fileId, code: error.code });
        continue;
      }
      if (error instanceof DriveClientError && error.code === "NOT_FOUND") {
        result.moved.push(file.fileId);
        continue;
      }
      if (lastAttempt && error instanceof DriveClientError && error.code === "UNAVAILABLE") {
        logFileFailure("drive-file-fetch", "NOT_DELIVERED", error.code);
        result.failed.push({ fileId: file.fileId, code: "NOT_DELIVERED" });
        continue;
      }
      return driveFailure(error, waits);
    }
    if (bytes === null) {
      result.failed.push({ fileId: file.fileId, code: "FILE_TOO_LARGE" });
    } else if (await isListedVersion(file, bytes)) {
      await host.sources.put(key, bytes);
    } else {
      result.moved.push(file.fileId);
    }
  }
  return result;
}

/** What today's reader makes of a PDF an older one read: a changed document, the text that's live already, or why it failed. */
type Reread = "changed" | "same" | DriveIssueCode;

async function rereadStep(host: DriveSyncHost, syncId: string, base: string | null, { file, previous }: PlannedFile): Promise<Reread | null> {
  const { folder, deadlineAt } = await guard(host, syncId, ["queued"]);
  // Half the time is for the folder's own changes and the draft: what isn't read by then waits for the next sync.
  if (Date.now() > deadlineAt - SYNC_DEADLINE_MS / 2) {
    return null;
  }
  let part = "drive-reread-read";
  try {
    const { text } = await host.readFile(syncedObjectKey(folder.id, file.version), file.name);
    part = "drive-reread-compare";
    const isLive = base !== null && previous?.sameVersion === true;
    return isLive && (await liveBody(host.db, base, previous.documentId)) === text ? "same" : "changed";
  } catch (error) {
    if (error instanceof UploadFailure && isPermanentIssue(error.code)) {
      return error.code;
    }
    logFileFailure(part, codeOf(error) ?? "INTERNAL", errorCause(error));
    throw error;
  }
}

type Ctx = { syncId: string; generationId: string; connectorId: string; sourceId: string };

/** A row and a job for each file whose original is stored. */
async function indexStep(host: DriveSyncHost, ctx: Ctx, files: DriveFile[]): Promise<{ started: number }> {
  await guard(host, ctx.syncId, ["running"], ctx.generationId);
  for (const file of files) {
    const fileId = await syncFileId(ctx.syncId, file.fileId);
    const stage = await insertSyncedFile(
      host.db,
      {
        syncId: ctx.syncId,
        generationId: ctx.generationId,
        fileId,
        path: file.fileId,
        fileName: file.name,
        sourceUrl: driveFileUrl(file.fileId),
        size: file.size,
        documentId: await syncDocumentId(ctx.sourceId, file.fileId, "gd"),
        r2Key: syncedObjectKey(ctx.connectorId, file.version),
        failedCode: null,
      },
      DRIVE_LEDGER,
    );
    if (stage === null) {
      throw new NonRetryableError("SYNC_CLOSED");
    }
    if (stage !== "failed") {
      await startJob(host, fileId);
    }
  }
  return { started: files.length };
}

/**
 * Gives documents whose file can't be read the folder's readers, as the reader change an admin makes in Sources: the
 * same job rewrites the chunks and vectors, the draft waits for it, and its checks hold the document to these readers.
 */
async function readersStep(host: DriveSyncHost, ctx: Ctx, documentIds: string[]): Promise<{ changed: number }> {
  const sync = await guard(host, ctx.syncId, ["running"], ctx.generationId);
  for (const documentId of documentIds) {
    const change = await requestDocumentChange(host.db, {
      generationId: ctx.generationId,
      documentId,
      change: { kind: "readers", acl: sync.acl },
      by: { adminPrincipalId: sync.requestedBy, requestId: sync.id },
    });
    if (change.status === "refused") {
      // The draft would keep the old readers, so it fails and the next sync starts over.
      throw new NonRetryableError("DRAFT_CLOSED");
    }
    await startJob(host, change.actionId);
    await markJobPublished(host.db, ctx.generationId, change.actionId);
  }
  return { changed: documentIds.length };
}

/** Moves the files that couldn't be read out of the plan, with what becomes of their documents. */
function leaveOutFailed(plan: DrivePlan, failures: ReadonlyMap<string, DriveIssueCode>): DrivePlan {
  const without = <T extends PlannedFile>(planned: T[]) => planned.filter(({ file }) => !failures.has(file.fileId));
  const next: DrivePlan = {
    fetch: without(plan.fetch),
    reread: without(plan.reread),
    readers: [...plan.readers],
    remove: [...plan.remove],
    issues: [...plan.issues],
    read: [...plan.read],
  };
  for (const { file, previous } of [...plan.fetch, ...plan.reread]) {
    const code = failures.get(file.fileId);
    if (code === undefined) {
      continue;
    }
    const { fileId, name, version } = file;
    leaveOut(next, { fileId, name, version, code }, previous);
    // A failure that may pass is no answer: that file is tried again.
    if (isPdf(name) && isPermanentIssue(code)) {
      next.read.push({ fileId, version });
    }
  }
  return next;
}

const changesNothing = (plan: DrivePlan) => plan.fetch.length + plan.readers.length + plan.remove.length === 0;

const rereadKey = ({ fileId, version }: DriveFile) => `${fileId} ${version}`;

/** The plan once its PDFs were read again: the changed ones are indexed, the rest leave the live documents alone. */
function settleRereads(plan: DrivePlan, rereads: ReadonlyMap<string, Reread | null>): DrivePlan {
  const withResult = (result: Reread | null) => plan.reread.filter(({ file }) => (rereads.get(rereadKey(file)) ?? null) === result);
  return {
    ...plan,
    fetch: [...plan.fetch, ...withResult("changed")],
    reread: [],
    // One that couldn't be read this time is still what it was before.
    issues: [...plan.issues, ...withResult(null).flatMap(({ issue }) => (issue ? [issue] : []))],
    read: [...plan.read, ...withResult("same").map(({ file }) => ({ fileId: file.fileId, version: file.version }))],
  };
}

function pages<T>(items: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, page) => items.slice(page * size, (page + 1) * size));
}

/**
 * Runs one sync. Rate-limit waits are planned from step outputs only (no wall
 * clock outside a step), count toward the deadline and never start when they
 * would end after it.
 */
export async function runDriveSyncJob(host: DriveSyncHost, step: WorkflowStep, syncId: string, owner: string): Promise<string> {
  let waits = 0;
  let deadlineAtMs = 0;
  let folderId = "";
  let errorItem: string | null = null;
  /** A Drive step, run again under a new name after each rate-limit wait. */
  const driveStep = async <T extends object>(name: string, run: (attempt: DriveAttempt) => Promise<T | RateLimited>): Promise<T> => {
    for (let attempt = 0; ; attempt += 1) {
      const waited = waits;
      // Both shapes are plain data; the cast only spares the step API's Serializable mapping over a generic.
      const result = (await step.do(attempt === 0 ? name : `${name}-after-wait-${attempt}`, STEP_CONFIG, ((ctx: WorkflowStepContext) =>
        run({ waits: waited, lastAttempt: ctx.attempt > STEP_CONFIG.retries.limit })) as unknown as () => Promise<RateLimited>)) as
        | T
        | RateLimited;
      if (!isRateLimited(result)) {
        return result;
      }
      const plan = planRateLimitWait({
        retryAtMs: result.rateLimitedUntil,
        nowMs: result.nowMs,
        deadlineAtMs,
        waitsSoFar: waits,
      });
      if (plan.kind === "fail") {
        throw new SyncStop("RATE_LIMITED");
      }
      waits += 1;
      await step.sleep(`rate-limit-sleep-${waits}`, plan.sleepMs);
    }
  };
  const list = async (round: number): Promise<Listed> => {
    const listed = await driveStep<Listed | ListingFailure>(`drive-list-${round}`, ({ waits: waited }) => listStep(host, syncId, waited));
    if (!listed.ok) {
      errorItem = listed.item;
      throw new SyncStop(listed.code);
    }
    return listed;
  };
  /**
   * Reads one PDF again, in a step of its own: one can take minutes and most of a Worker's memory. When it can't be read
   * this time, or time is short, the folder's own changes don't wait for it: it stays as it is, and a later sync tries again.
   */
  const reread = async (name: string, base: string | null, planned: PlannedFile): Promise<Reread | null> => {
    try {
      return await step.do(name, STEP_CONFIG, () => rereadStep(host, syncId, base, planned));
    } catch (error) {
      if (STOPS_SYNC.has(syncErrorCode(error))) {
        throw error;
      }
      const { fileId, version } = planned.file;
      await step.do(`${name}-failed`, STEP_CONFIG, async () => {
        await recordFailedPdfTry(host.db, { syncId, folderId, file: { fileId, version } });
        return { recorded: true };
      });
      return null;
    }
  };
  /** An outage changes nothing but this: its files are listed, so the next check knows them and goes on without them. */
  const recordOutage = async (planned: PlannedFile[], failed: ReadonlyMap<string, DriveIssueCode>) => {
    await step.do("drive-outage", STEP_CONFIG, async () => {
      const found = planned.flatMap(({ file: { fileId, name, version } }) => {
        const code = failed.get(fileId);
        return code ? [{ fileId, name, version, code }] : [];
      });
      const rest = (await driveFileIssues(host.db, folderId)).filter(({ fileId }) => !failed.has(fileId));
      await recordDriveResult(host.db, { syncId, folderId, changes: [], issues: [...rest, ...found], read: [] });
      return { recorded: found.length };
    });
  };
  const endWithoutChanges = async ({ issues, read }: DrivePlan): Promise<string> => {
    await step.do("drive-no-changes", STEP_CONFIG, async () => {
      if ((await getDriveSync(host.db, syncId))?.status !== "no_changes") {
        await guard(host, syncId, ["queued"]);
      }
      await recordDriveResult(host.db, { syncId, folderId, changes: [], issues, read });
      const ended = await finishSync(host.db, syncId, "no_changes", Date.now(), DRIVE_LEDGER);
      if (!ended && (await getDriveSync(host.db, syncId))?.status !== "no_changes") {
        throw new NonRetryableError("SYNC_CLOSED");
      }
      await tidyDriveSyncs(host.db, { id: syncId, folderId });
      return { status: "no_changes" };
    });
    return "no_changes";
  };

  try {
    const start = await step.do("drive-start", STEP_CONFIG, async () => {
      const sync = await getDriveSync(host.db, syncId);
      return { deadlineAtMs: sync?.deadlineAt ?? 0, folderId: sync?.folder.id ?? "", sourceId: sync?.folder.sourceId ?? "" };
    });
    ({ deadlineAtMs, folderId } = start);

    let listed = await list(0);
    let plan = listed.plan;
    /** Kept from round to round, so none is tried twice. */
    const rereads = new Map<string, Reread | null>();
    for (let round = 1; ; round += 1) {
      if (changesNothing(listed.plan) && listed.plan.reread.length === 0) {
        return await endWithoutChanges(listed.plan);
      }
      const failures = new Map<string, DriveIssueCode>();
      const moved = new Set<string>();
      for (const [page, files] of pages([...listed.plan.fetch, ...listed.plan.reread], DRIVE_FETCH_PAGE).entries()) {
        const fetched = await driveStep<Fetched>(`drive-fetch-${round}-${page}`, (attempt) =>
          fetchStep(host, syncId, files.map(({ file }) => file), attempt),
        );
        fetched.failed.forEach(({ fileId, code }) => failures.set(fileId, code));
        // A step stored before this shipped says only whether something moved.
        const stored = fetched.moved as string[] | boolean;
        for (const fileId of stored === true ? [""] : stored || []) moved.add(fileId);
      }
      for (const [index, planned] of listed.plan.reread.entries()) {
        const key = rereadKey(planned.file);
        // Before the last round, anything that moved means this round's work is done again.
        if ((moved.size > 0 && round < MAX_ROUNDS) || moved.has(planned.file.fileId) || failures.has(planned.file.fileId) || rereads.has(key)) {
          continue;
        }
        rereads.set(key, await reread(`drive-reread-${round}-${index}`, listed.base, planned));
      }
      const again = await list(round);
      const isSteady = again.digest === listed.digest && again.base === listed.base;
      // The folder lists the same and a file still doesn't come: that's the file's trouble, not the folder changing.
      const stuck = isSteady && round === MAX_ROUNDS ? [...moved] : [];
      if (stuck.length > 0) {
        await step.do("drive-not-delivered", STEP_CONFIG, async () => {
          stuck.forEach(() => logFileFailure("drive-file-fetch", "NOT_DELIVERED"));
          return { files: stuck.length };
        });
        stuck.forEach((fileId) => failures.set(fileId, "NOT_DELIVERED"));
        moved.clear();
      }
      const undelivered = [...failures].flatMap(([fileId, code]) => (code === "NOT_DELIVERED" ? [fileId] : []));
      const read = [...listed.plan.fetch, ...listed.plan.reread];
      if (isOutage(undelivered, read.length, listed.skippedBefore)) {
        await recordOutage(read, new Map(undelivered.map((fileId) => [fileId, "NOT_DELIVERED"])));
        // Drive answered for one it says isn't there: name it, so the message says what to do.
        errorItem = read.find(({ file }) => stuck.includes(file.fileId))?.file.name ?? null;
        throw new SyncStop("DRIVE_UNAVAILABLE");
      }
      if (moved.size === 0 && isSteady) {
        for (const { file } of listed.plan.reread) {
          const result = rereads.get(rereadKey(file));
          if (result && result !== "changed" && result !== "same") {
            failures.set(file.fileId, result);
          }
        }
        plan = settleRereads(leaveOutFailed(listed.plan, failures), rereads);
        break;
      }
      if (round === MAX_ROUNDS) {
        throw new SyncStop("FOLDER_CHANGING");
      }
      listed = again;
    }
    if (changesNothing(plan)) {
      return await endWithoutChanges(plan);
    }

    const { base } = listed;
    const opened = await step.do("drive-open", STEP_CONFIG, async () => {
      const sync = await guard(host, syncId, ["queued", "running"]);
      return openSyncDraft(host, { sync, expectedBase: base }, DRIVE_LEDGER);
    });
    const ctx: Ctx = { syncId, generationId: opened.generationId, connectorId: folderId, sourceId: start.sourceId };
    for (const [page, files] of pages(plan.fetch, INSERT_PAGE).entries()) {
      await step.do(`drive-index-${page}`, STEP_CONFIG, () => indexStep(host, ctx, files.map(({ file }) => file)));
    }
    let settled: WaitState = { done: false };
    for (let poll = 0; !settled.done; poll += 1) {
      settled = await step.do(`drive-wait-${poll}`, STEP_CONFIG, async () => {
        await guard(host, syncId, ["running"], ctx.generationId);
        return filesSettled(host.db, ctx);
      });
      if (!settled.done) {
        await step.sleep(`drive-wait-sleep-${poll}`, waitPoll(poll));
      }
    }
    const outcomes = new Map(settled.outcomes.map((outcome) => [outcome.path, outcome]));
    // No model answered: the sync stops and the next one takes these files again. One it happens to twice in a row is left
    // out of that sync instead, or a picture that no model can take would hold up the folder for good.
    const unanswered = plan.fetch.filter(({ file }) => {
      const outcome = outcomes.get(file.fileId);
      return outcome?.status === "failed" && outcome.code === "MODELS_UNAVAILABLE" && !listed.skippedBefore?.includes(file.fileId);
    });
    if (unanswered.length > 0) {
      await recordOutage(plan.fetch, new Map(unanswered.map(({ file }) => [file.fileId, "MODELS_UNAVAILABLE"])));
      errorItem = unanswered[0].file.name;
      throw new SyncStop("MODELS_UNAVAILABLE");
    }
    const failures = new Map<string, DriveIssueCode>();
    const skipped: Array<{ fileId: string; name: string; code: DriveIssueCode }> = [];
    for (const { file } of plan.fetch) {
      const outcome = outcomes.get(file.fileId);
      if (outcome?.status !== "ready") {
        const code = outcome?.code ?? "INTERNAL";
        if (!isPermanentIssue(code)) {
          if (!SKIPPABLE.has(code)) {
            errorItem = file.name;
            throw new SyncStop(code);
          }
          // Its file job put the draft back to the live version, so only this file waits for the next sync.
          skipped.push({ fileId: file.fileId, name: file.name, code });
        }
        failures.set(file.fileId, code);
      }
    }
    const [first] = skipped;
    if (first && isOutage(skipped.map(({ fileId }) => fileId), plan.fetch.length, listed.skippedBefore)) {
      await recordOutage(plan.fetch, new Map(skipped.map(({ fileId, code }) => [fileId, code])));
      errorItem = first.name;
      throw new SyncStop(first.code);
    }
    if (first) {
      await step.do("drive-skipped", STEP_CONFIG, async () => {
        skipped.forEach(({ code }) => logFileFailure("drive-file-index", code));
        return { skipped: skipped.length };
      });
    }
    const done = leaveOutFailed(plan, failures);
    if (changesNothing(done)) {
      const ended = await step.do("drive-nothing-changed", STEP_CONFIG, async () => {
        await recordDriveResult(host.db, { syncId, folderId, changes: [], issues: done.issues, read: done.read });
        return { ended: await endSyncNothingChanged(host.db, { syncId, generationId: ctx.generationId }, DRIVE_LEDGER) };
      });
      if (ended.ended) {
        return "no_changes";
      }
    }
    for (const [page, documents] of pages(done.readers, INSERT_PAGE).entries()) {
      await step.do(`drive-readers-${page}`, STEP_CONFIG, () => readersStep(host, ctx, documents.map(({ documentId }) => documentId)));
    }
    for (const [page, removals] of pages(done.remove, REMOVE_PAGE).entries()) {
      await step.do(`drive-remove-${page}`, STEP_CONFIG, async () => {
        await guard(host, syncId, ["running"], ctx.generationId);
        return removeFromDraft(host, ctx.generationId, removals.map(({ documentId }) => documentId));
      });
    }
    await step.do("drive-succeed", STEP_CONFIG, async () => {
      // A retry after it ended goes on to the checks; before that, a pause or a disconnect still stops it.
      if ((await getDriveSync(host.db, syncId))?.status !== "succeeded") {
        await guard(host, syncId, ["running"], ctx.generationId);
      }
      const changes: RecordedChange[] = [
        ...(await Promise.all(
          done.fetch.map(async ({ file, previous }: PlannedFile) => ({
            kind: previous ? ("changed" as const) : ("added" as const),
            name: file.name,
            documentId: await syncDocumentId(ctx.sourceId, file.fileId, "gd"),
          })),
        )),
        ...done.readers.map((document) => ({ kind: "changed" as const, ...document })),
        ...done.remove.map((document) => ({ kind: "removed" as const, ...document })),
      ];
      await recordDriveResult(host.db, { syncId, folderId, changes, issues: done.issues, read: done.read });
      const ended = await finishSync(host.db, syncId, "succeeded", Date.now(), DRIVE_LEDGER);
      if (!ended && (await getDriveSync(host.db, syncId))?.status !== "succeeded") {
        throw new NonRetryableError("SYNC_CLOSED");
      }
      writeOperationalLog({ requestId: crypto.randomUUID(), operation: "drive-sync", status: "ok", durationMs: 0 });
      return { status: "succeeded" };
    });
    await host.finalizeDraft(step, ctx.generationId, owner);
    return "succeeded";
  } catch (error) {
    const code = syncErrorCode(error);
    await step.do("drive-fail", STEP_CONFIG, async () => {
      await failDriveSync(host.db, { id: syncId, folderId }, code, errorItem);
      await tidyDriveSyncs(host.db, { id: syncId, folderId });
      writeOperationalLog({
        requestId: crypto.randomUUID(),
        operation: "drive-sync",
        status: "error",
        durationMs: 0,
        errorCode: code,
      });
      return { failed: code };
    });
    return "failed";
  }
}
