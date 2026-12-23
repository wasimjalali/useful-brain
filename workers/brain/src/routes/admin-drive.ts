import { ADMIN_ROLE, requireAdmin } from "../../../../src/lib/auth/admin";
import type { DirectoryRecord } from "../../../../src/lib/auth/principal";
import { BoundedIdError, parseBoundedId, parseMutatingIdempotencyKey } from "../../../../src/lib/cf/bounded-id";
import { writeOperationalLog } from "../../../../src/lib/cf/operational-log";
import { withRequestId } from "../../../../src/lib/cf/request-id";
import { WorkerNotFoundError, WorkerValidationError } from "../../../../src/lib/cf/worker-errors";
import type { DriveAccessPort, DriveFolderCheck } from "../../../../src/lib/connectors/drive-access";
import { parseFolderLink } from "../../../../src/lib/connectors/drive-client";
import {
  DRIVE_COPY,
  type DriveConnectorResponse,
  type DriveFolderAction,
  type DriveFolderMutation,
  type DriveFolderStatus,
} from "../../../../src/lib/contracts/drive-connector";
import type { UploadReaders } from "../../../../src/lib/contracts/sources";
import { readersToAcl, type UploadAcl } from "../../../../src/lib/ingest/upload-validation";
import { DRIVE_LEDGER, markSyncPublished, reapExpiredSyncs, unpublishedSyncIds } from "../../../../src/lib/store/connector-syncs";
import type { AdminChange, SqlExecutor } from "../../../../src/lib/store/corpus-d1";
import {
  autoPublishers,
  connectDriveFolder,
  dueDriveFolders,
  getDriveFolder,
  listDriveFolders,
  markAutoPublisher,
  requestDriveSync,
  setDriveAutoPublish,
  setDriveFolderState,
  setDriveReaders,
  type DriveFolderRow,
  type FolderEditOutcome,
} from "../../../../src/lib/store/drive-folders";
import { driveFolderStatus } from "../../../../src/lib/store/drive-view";

type QueueLike = { send(message: { jobId: string; idempotencyKey: string }): Promise<void> };
type Operations = {
  prepare(query: string): { bind(...values: unknown[]): { all<T>(): Promise<{ results: T[] }> } };
};

export type DriveEnv = {
  CORPUS_DB?: unknown;
  OPERATIONS_DB?: unknown;
  INGEST_QUEUE?: QueueLike;
  /** Ingestion's private entrypoint. It alone holds the Drive key. */
  DRIVE_ACCESS?: DriveAccessPort;
};

const BASE = "/admin/connectors/drive";
const MAX_BODY_CHARS = 16 * 1024;

/** A refusal with a fixed code and copy. Never carries the request body or Google's answer. */
class DriveRouteError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const invalid = (field: "link" | "readers" | "revision" | "syncKey" | "notAFolder") =>
  new DriveRouteError(400, "VALIDATION_FAILED", DRIVE_COPY[field]);

/** What a folder that didn't pass the check tells the admin. Nothing is stored on any of them. */
function checkError(code: Extract<DriveFolderCheck, { ok: false }>["code"]): DriveRouteError {
  switch (code) {
    case "NOT_A_FOLDER":
      return invalid("notAFolder");
    case "TRASHED":
      return new DriveRouteError(400, "FOLDER_TRASHED", DRIVE_COPY.trashed);
    case "NOT_SHARED":
      return new DriveRouteError(400, "FOLDER_NOT_SHARED", DRIVE_COPY.notShared);
    case "RATE_LIMITED":
      return new DriveRouteError(429, "RATE_LIMITED", DRIVE_COPY.rateLimited);
    case "KEY_UNAVAILABLE":
      return new DriveRouteError(503, "KEY_UNAVAILABLE", DRIVE_COPY.notSetUp);
    default:
      return new DriveRouteError(503, "DRIVE_UNAVAILABLE", DRIVE_COPY.unavailable);
  }
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (text.length > MAX_BODY_CHARS) {
    throw new WorkerValidationError();
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new WorkerValidationError();
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new WorkerValidationError();
  }
  return body as Record<string, unknown>;
}

function parseReaders(value: unknown): UploadAcl {
  try {
    return readersToAcl(value as UploadReaders);
  } catch {
    throw invalid("readers");
  }
}

function parseRevision(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw invalid("revision");
  }
  return value;
}

function operationsOf(env: DriveEnv): Operations {
  if (!env.OPERATIONS_DB) {
    throw new Error("OPERATIONS_DB is not bound");
  }
  return env.OPERATIONS_DB as Operations;
}

/**
 * Publishing by itself needs an active admin behind it. Only Brain can see who
 * is one, so it keeps the folders' flag current: when someone's role or account
 * changes, on every maintenance run and whenever an admin looks. Anyone it
 * can't confirm counts as not active.
 */
export async function refreshAutoPublishers(corpus: SqlExecutor, env: DriveEnv): Promise<void> {
  const ids = await autoPublishers(corpus);
  if (ids.length === 0) {
    return;
  }
  const active = await operationsOf(env)
    .prepare(
      `SELECT r.principal_id AS id FROM roles r JOIN principals p ON p.id = r.principal_id
       LEFT JOIN auth_users u ON u.id = r.principal_id
       WHERE r.role = '${ADMIN_ROLE}' AND u.disabled_at IS NULL AND r.principal_id IN (${ids.map(() => "?").join(", ")})`,
    )
    .bind(...ids)
    .all<{ id: string }>();
  const admins = new Set(active.results.map((row) => row.id));
  for (const id of ids) {
    await markAutoPublisher(corpus, id, admins.has(id));
  }
}

async function statuses(corpus: SqlExecutor, env: DriveEnv, folders: DriveFolderRow[]): Promise<DriveFolderStatus[]> {
  const ids = [...new Set(folders.flatMap((folder) => folder.autoPublishBy ?? []))];
  const names = new Map<string, string>();
  if (ids.length > 0) {
    const rows = await operationsOf(env)
      .prepare(`SELECT id, name FROM auth_users WHERE id IN (${ids.map(() => "?").join(", ")})`)
      .bind(...ids)
      .all<{ id: string; name: string }>();
    rows.results.forEach((row) => names.set(row.id, row.name));
  }
  return Promise.all(folders.map((folder) => driveFolderStatus(corpus, folder, names)));
}

/**
 * Queues a sync and its job. A job that didn't reach the queue is republished
 * by the scheduled maintenance, so the admin sees the sync as queued.
 */
async function startSync(
  corpus: SqlExecutor,
  env: DriveEnv,
  input: { id: string; idempotencyKey: string; trigger: "manual" | "schedule"; requestedBy: string; now?: number },
  onEnqueueFailed: () => void,
) {
  if (!env.INGEST_QUEUE) {
    throw new Error("INGEST_QUEUE is not bound");
  }
  const result = await requestDriveSync(corpus, input);
  if (result.outcome === "accepted" && result.publish) {
    try {
      await env.INGEST_QUEUE.send({ jobId: result.syncId, idempotencyKey: result.syncId });
    } catch {
      onEnqueueFailed();
      return result.outcome;
    }
    await markSyncPublished(corpus, result.syncId, input.now, DRIVE_LEDGER);
  }
  return result.outcome;
}

/**
 * The Drive part of the scheduled maintenance: ends syncs past their deadline,
 * republishes jobs that never reached the queue, checks who may still publish
 * without a click and starts the hourly checks that are due. With a draft open
 * none is due: they wait for it to close.
 */
export async function runDriveMaintenance(env: DriveEnv, now = Date.now()): Promise<void> {
  const corpus = env.CORPUS_DB as SqlExecutor;
  const failed = (operation: string, errorCode: string) =>
    writeOperationalLog({ requestId: crypto.randomUUID(), operation, status: "error", durationMs: Date.now() - now, errorCode });
  for (const _ of await reapExpiredSyncs(corpus, now, 20, DRIVE_LEDGER)) {
    failed("drive-sync-reap", "TIMED_OUT");
  }
  await refreshAutoPublishers(corpus, env);
  if (!env.INGEST_QUEUE) {
    return;
  }
  for (const syncId of await unpublishedSyncIds(corpus, now, 20, DRIVE_LEDGER)) {
    try {
      await env.INGEST_QUEUE.send({ jobId: syncId, idempotencyKey: syncId });
    } catch {
      failed("drive-sync-enqueue", "ENQUEUE_FAILED");
      continue;
    }
    await markSyncPublished(corpus, syncId, now, DRIVE_LEDGER);
  }
  for (const folder of await dueDriveFolders(corpus, now)) {
    await startSync(
      corpus,
      env,
      { id: folder.id, idempotencyKey: `${folder.id}-${folder.dueAt}`, trigger: "schedule", requestedBy: folder.by, now },
      () => failed("drive-sync-enqueue", "ENQUEUE_FAILED"),
    );
  }
}

/**
 * The Drive folders' admin routes. The `/admin/` gate in the router has already
 * required an admin. The demo makes no outbound calls, so there these routes
 * don't exist.
 */
export async function handleAdminDriveRoute(input: {
  request: Request;
  path: string;
  env: DriveEnv;
  demo: boolean;
  principal: DirectoryRecord;
  requestId: string;
  started: number;
}): Promise<Response | null> {
  const { request, path, env, principal, requestId, started } = input;
  if (input.demo || !env.CORPUS_DB || (path !== BASE && !path.startsWith(`${BASE}/`))) {
    return null;
  }
  requireAdmin(principal);
  const corpus = env.CORPUS_DB as SqlExecutor;
  const respond = (body: unknown, status = 200) => {
    const response = Response.json(body, { status, headers: withRequestId(new Headers(), requestId) });
    response.headers.set("cache-control", "no-store");
    return response;
  };
  if (request.method === "GET" && path === BASE) {
    await refreshAutoPublishers(corpus, env);
    const [shareAddress, folders] = await Promise.all([env.DRIVE_ACCESS?.shareAddress() ?? null, listDriveFolders(corpus)]);
    return respond({ shareAddress, folders: await statuses(corpus, env, folders) } satisfies DriveConnectorResponse);
  }
  const target = /^\/([^/]+)\/(sync|readers|auto-publish|pause|resume|disconnect)$/.exec(path.slice(BASE.length));
  if (request.method !== "POST" || (path !== BASE && !target)) {
    return null;
  }
  const operation = target ? `drive-${target[2]}` : "drive-connect";
  const log = (errorCode?: string) =>
    writeOperationalLog({
      requestId,
      principalKind: principal.kind,
      operation,
      status: errorCode ? "error" : "ok",
      durationMs: Date.now() - started,
      errorCode,
    });
  const by: AdminChange = { adminPrincipalId: principal.id, requestId };
  const enqueueFailed = () => log("ENQUEUE_FAILED");
  const answer = async (id: string, outcome: DriveFolderMutation["outcome"] = "updated") => {
    const folder = await getDriveFolder(corpus, id);
    if (!folder) {
      throw new WorkerNotFoundError();
    }
    const [status] = await statuses(corpus, env, [folder]);
    log(outcome === "stale" ? "STALE" : undefined);
    return respond({ outcome, folder: status! } satisfies DriveFolderMutation);
  };
  try {
    if (!target) {
      const body = await readBody(request);
      const link = parseFolderLink(body.link);
      if (link === null || link === "file") {
        throw invalid(link === "file" ? "notAFolder" : "link");
      }
      const acl = parseReaders(body.readers);
      if (!env.DRIVE_ACCESS) {
        throw checkError("KEY_UNAVAILABLE");
      }
      const check = await env.DRIVE_ACCESS.checkFolder(link.folderId);
      if (!check.ok) {
        throw checkError(check.code);
      }
      const connected = await connectDriveFolder(corpus, { folderId: link.folderId, name: check.name, acl, by });
      if (connected.outcome !== "connected") {
        const copy = {
          already_connected: DRIVE_COPY.alreadyConnected,
          sync_running: DRIVE_COPY.stopping,
          too_many: DRIVE_COPY.tooManyFolders,
        };
        throw new DriveRouteError(409, "CONFLICT", copy[connected.outcome]);
      }
      await startSync(
        corpus,
        env,
        { id: connected.id, idempotencyKey: `${connected.id}-${requestId}`, trigger: "manual", requestedBy: principal.id },
        enqueueFailed,
      );
      return await answer(connected.id);
    }

    let id: string;
    try {
      id = parseBoundedId(target[1], "folder id");
    } catch (error) {
      if (error instanceof BoundedIdError) {
        throw new WorkerNotFoundError();
      }
      throw error;
    }
    if (!(await getDriveFolder(corpus, id))) {
      throw new WorkerNotFoundError();
    }
    const action = target[2]!;
    if (action === "pause" || action === "resume" || action === "disconnect") {
      await setDriveFolderState(corpus, { id, action: action satisfies DriveFolderAction, by });
      return await answer(id);
    }
    const body = await readBody(request);
    if (action === "sync") {
      let idempotencyKey: string;
      try {
        idempotencyKey = parseMutatingIdempotencyKey(body.idempotencyKey);
      } catch (error) {
        if (error instanceof BoundedIdError) {
          throw invalid("syncKey");
        }
        throw error;
      }
      const outcome = await startSync(corpus, env, { id, idempotencyKey, trigger: "manual", requestedBy: principal.id }, enqueueFailed);
      if (outcome === "sync_running" || outcome === "paused" || outcome === "not_connected") {
        const copy = { sync_running: DRIVE_COPY.syncRunning, paused: DRIVE_COPY.paused, not_connected: DRIVE_COPY.notConnected };
        throw new DriveRouteError(409, "CONFLICT", copy[outcome]);
      }
      // `waiting` isn't a refusal: the folder's status says it starts once the open draft closes.
      return await answer(id);
    }
    const expectedRevision = parseRevision(body.revision);
    let outcome: FolderEditOutcome;
    if (action === "readers") {
      outcome = await setDriveReaders(corpus, { id, expectedRevision, acl: parseReaders(body.readers), by });
    } else {
      if (typeof body.on !== "boolean") {
        throw new WorkerValidationError();
      }
      outcome = await setDriveAutoPublish(corpus, { id, expectedRevision, on: body.on, by });
    }
    if (outcome === "sync_running") {
      throw new DriveRouteError(409, "CONFLICT", DRIVE_COPY.syncRunning);
    }
    return await answer(id, outcome);
  } catch (error) {
    if (error instanceof DriveRouteError) {
      log(error.code);
      return respond({ code: error.code, message: error.message, requestId }, error.status);
    }
    throw error;
  }
}
