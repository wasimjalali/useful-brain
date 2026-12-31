import type { DirectoryRecord } from "../../../../src/lib/auth/principal";
import {
  checkGithubAccess,
  GithubClient,
  GithubClientError,
  GithubInputError,
  parseBranch,
  parsePathPrefix,
  parseRepository,
  parseToken,
  type GithubInputField,
} from "../../../../src/lib/connectors/github-client";
import { BoundedIdError, parseMutatingIdempotencyKey } from "../../../../src/lib/cf/bounded-id";
import { sealToken, TokenEnvelopeError, validatePublicJwk } from "../../../../src/lib/connectors/token-envelope";
import { writeOperationalLog } from "../../../../src/lib/cf/operational-log";
import { withRequestId } from "../../../../src/lib/cf/request-id";
import { WorkerNotFoundError, WorkerValidationError } from "../../../../src/lib/cf/worker-errors";
import {
  GITHUB_COPY,
  type GithubConnectorMutation,
  type GithubConnectorResponse,
  type GithubRepositoriesResponse,
} from "../../../../src/lib/contracts/github-connector";
import { readersToAcl } from "../../../../src/lib/ingest/upload-validation";
import { markSyncPublished, requestConnectorSync } from "../../../../src/lib/store/connector-syncs";
import type { AdminChange, SqlExecutor } from "../../../../src/lib/store/corpus-d1";
import {
  createGithubConnector,
  getGithubConnector,
  replaceConnectorToken,
  revokeConnector,
  updateConnectorTarget,
  type CasResult,
  type ConnectorView,
  type GithubTarget,
} from "../../../../src/lib/store/connectors";
import { githubConnectorStatus as statusOf } from "../../../../src/lib/store/github-view";

type QueueLike = { send(message: { jobId: string; idempotencyKey: string }): Promise<void> };

export type GithubEnv = { CORPUS_DB?: unknown; CONNECTOR_TOKEN_PUBLIC_KEY?: string; INGEST_QUEUE?: QueueLike };

const BASE = "/admin/connectors/github";
const MAX_BODY_CHARS = 16 * 1024;

/** A refusal with a fixed code and copy. Never carries the request body, the token or GitHub's answer. */
class GithubRouteError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function invalid(field: GithubInputField | "readers" | "revision" | "syncKey"): GithubRouteError {
  return new GithubRouteError(400, "VALIDATION_FAILED", GITHUB_COPY[field]);
}

/** What the connect check's failures tell the admin. Nothing is stored on any of them. */
function connectCheckError(error: GithubClientError): GithubRouteError {
  switch (error.code) {
    case "TOKEN_REJECTED":
      return new GithubRouteError(400, "TOKEN_REJECTED", GITHUB_COPY.tokenRejected);
    case "BRANCH_NOT_FOUND":
      return new GithubRouteError(400, "BRANCH_NOT_FOUND", GITHUB_COPY.branchNotFound);
    case "RATE_LIMITED":
      return new GithubRouteError(429, "RATE_LIMITED", GITHUB_COPY.rateLimited);
    case "REDIRECT_REFUSED":
      return new GithubRouteError(400, "REPOSITORY_MOVED", GITHUB_COPY.moved);
    default:
      return new GithubRouteError(503, "GITHUB_UNAVAILABLE", GITHUB_COPY.unavailable);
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

function text(body: Record<string, unknown>, key: GithubInputField): string {
  const value = body[key];
  if (typeof value !== "string") {
    throw invalid(key);
  }
  return value;
}

function revision(body: Record<string, unknown>): number {
  const value = body.revision;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw invalid("revision");
  }
  return value;
}

/** Repository, branch, prefix and readers, each validated before anything else runs. */
function parseTarget(body: Record<string, unknown>, allowBlankBranch: boolean): GithubTarget {
  const { owner, repo } = parseRepository(text(body, "repository"));
  const branch = parseBranch(text(body, "branch"), allowBlankBranch);
  const pathPrefix = parsePathPrefix(text(body, "pathPrefix"));
  let acl;
  try {
    acl = readersToAcl(body.readers as never);
  } catch {
    throw invalid("readers");
  }
  return { owner, repo, branch, pathPrefix, acl };
}

function publicKey(env: GithubEnv): unknown {
  validatePublicJwk(env.CONNECTOR_TOKEN_PUBLIC_KEY);
  return env.CONNECTOR_TOKEN_PUBLIC_KEY;
}

/** Whether a token can be stored here. Without it Settings says GitHub isn't set up instead of asking for one. */
function keyReady(env: GithubEnv): boolean {
  try {
    publicKey(env);
    return true;
  } catch (error) {
    if (error instanceof TokenEnvelopeError) {
      return false;
    }
    throw error;
  }
}

/** The connect check, then the branch it resolved. */
async function checkAccess(token: string, target: { owner: string; repo: string; branch: string }): Promise<string> {
  try {
    return (await checkGithubAccess(new GithubClient(token), target)).branch;
  } catch (error) {
    if (error instanceof GithubClientError) {
      throw connectCheckError(error);
    }
    throw error;
  }
}

/** What a token an admin just pasted can read, for the connect form's list. The token is used for this and dropped. */
async function repositories(body: Record<string, unknown>): Promise<GithubRepositoriesResponse> {
  const token = parseToken(body.token);
  try {
    const listed = await new GithubClient(token).listRepositories();
    return {
      repositories: listed.repositories.map((item) => ({
        repository: item.fullName,
        defaultBranch: item.defaultBranch,
        private: item.private,
      })),
      more: listed.more,
    };
  } catch (error) {
    if (error instanceof GithubClientError) {
      throw error.code === "TOKEN_REJECTED"
        ? new GithubRouteError(400, "TOKEN_REJECTED", GITHUB_COPY.tokenRefused)
        : connectCheckError(error);
    }
    throw error;
  }
}

async function mutation(db: SqlExecutor, result: CasResult): Promise<GithubConnectorMutation> {
  if (result.outcome === "sync_running") {
    throw new GithubRouteError(409, "CONFLICT", GITHUB_COPY.syncRunning);
  }
  return { outcome: result.outcome, connector: await statusOf(db, result.current) };
}

const stamp = (by: AdminChange) => ({ updatedBy: by.adminPrincipalId, requestId: by.requestId });

async function requireGithub(db: SqlExecutor): Promise<ConnectorView> {
  const view = await getGithubConnector(db);
  if (!view) {
    throw new WorkerNotFoundError();
  }
  return view;
}

/**
 * Connect, or reconnect a disconnected row (reused, so its source and
 * document ids stay stable). The token is checked against GitHub before
 * anything is sealed or stored. The first sync starts with it.
 */
async function connect(db: SqlExecutor, env: GithubEnv, body: Record<string, unknown>, by: AdminChange, onEnqueueFailed: () => void) {
  const target = parseTarget(body, true);
  const token = parseToken(body.token);
  const key = publicKey(env);
  const existing = await getGithubConnector(db);
  if (existing && existing.status !== "revoked") {
    throw new GithubRouteError(409, "CONFLICT", GITHUB_COPY.alreadyConnected);
  }
  if (existing && body.revision !== existing.revision) {
    return { outcome: "stale" as const, connector: await statusOf(db, existing) };
  }
  const resolved = { ...target, branch: await checkAccess(token, target) };
  if (!existing) {
    const id = `github-${crypto.randomUUID()}`;
    try {
      const view = await createGithubConnector(db, {
        id,
        sourceId: `source-${id}`,
        target: resolved,
        sealed: await sealToken(token, id, key),
        createdBy: by.adminPrincipalId,
        requestId: by.requestId,
      });
      return { outcome: "updated" as const, connector: await syncByItself(db, env, view, by, onEnqueueFailed) };
    } catch (error) {
      // Another connect won the one-per-deployment index first.
      const current = error instanceof Error && error.message.includes("UNIQUE") ? await getGithubConnector(db) : null;
      if (!current) {
        throw error;
      }
      return { outcome: "stale" as const, connector: await statusOf(db, current) };
    }
  }
  const result = await updateConnectorTarget(db, {
    id: existing.id,
    expectedRevision: existing.revision,
    target: resolved,
    reconnect: await sealToken(token, existing.id, key),
    ...stamp(by),
  });
  return result.outcome === "updated"
    ? { outcome: "updated" as const, connector: await syncByItself(db, env, result.current, by, onEnqueueFailed) }
    : mutation(db, result);
}

async function edit(db: SqlExecutor, body: Record<string, unknown>, by: AdminChange) {
  const target = parseTarget(body, false);
  const expectedRevision = revision(body);
  const existing = await requireGithub(db);
  return mutation(db, await updateConnectorTarget(db, { id: existing.id, expectedRevision, target, ...stamp(by) }));
}

/**
 * Always allowed, even mid-sync: the sync's next step reads whatever token the row holds then. When GitHub had refused
 * the old one, the sync that failed on it starts again.
 */
async function replaceToken(
  db: SqlExecutor,
  env: GithubEnv,
  body: Record<string, unknown>,
  by: AdminChange,
  onEnqueueFailed: () => void,
) {
  const token = parseToken(body.token);
  const expectedRevision = revision(body);
  const key = publicKey(env);
  const existing = await requireGithub(db);
  if (existing.revision !== expectedRevision) {
    return { outcome: "stale" as const, connector: await statusOf(db, existing) };
  }
  await checkAccess(token, existing);
  const sealed = await sealToken(token, existing.id, key);
  const result = await replaceConnectorToken(db, { id: existing.id, expectedRevision, sealed, ...stamp(by) });
  return result.outcome === "updated" && existing.status === "needs_token"
    ? { outcome: "updated" as const, connector: await syncByItself(db, env, result.current, by, onEnqueueFailed) }
    : mutation(db, result);
}

/** Always allowed and safe to repeat: it NULLs the token columns in one statement. */
async function disconnect(db: SqlExecutor, by: AdminChange) {
  const existing = await requireGithub(db);
  const view = await revokeConnector(db, { id: existing.id, revokedBy: by.adminPrincipalId, requestId: by.requestId });
  return { outcome: "updated" as const, connector: await statusOf(db, view) };
}

const SYNC_REFUSALS = {
  draft_busy: ["DRAFT_BUSY", GITHUB_COPY.draftBusy],
  sync_running: ["CONFLICT", GITHUB_COPY.syncRunning],
  needs_token: ["TOKEN_REJECTED", GITHUB_COPY.syncNeedsToken],
  not_connected: ["NOT_CONNECTED", GITHUB_COPY.notConnected],
} as const;

/**
 * A queued `connector_syncs` row with the connector's snapshot, then its job on
 * the queue. A replay of the same key returns the same sync and publishes only
 * a job that never reached the queue. A failed send leaves the row unpublished
 * for scheduled maintenance to republish before its deadline.
 */
async function startSync(
  db: SqlExecutor,
  env: GithubEnv,
  input: { connectorId: string; idempotencyKey: string; requestedBy: string },
  onEnqueueFailed: () => void,
) {
  if (!env.INGEST_QUEUE) {
    throw new Error("INGEST_QUEUE is not bound");
  }
  const result = await requestConnectorSync(db, input);
  if (result.outcome === "accepted" && result.publish) {
    let sent = true;
    try {
      await env.INGEST_QUEUE.send({ jobId: result.syncId, idempotencyKey: result.syncId });
    } catch {
      // Maintenance republishes it; the admin sees the sync as queued.
      sent = false;
      onEnqueueFailed();
    }
    if (sent) {
      await markSyncPublished(db, result.syncId);
    }
  }
  return result.outcome;
}

/**
 * The sync a connect or a new token brings with it. A refusal, such as an open draft, isn't an error here: the
 * change stands, and the status says what the sync waits for.
 */
async function syncByItself(db: SqlExecutor, env: GithubEnv, view: ConnectorView, by: AdminChange, onEnqueueFailed: () => void) {
  await startSync(
    db,
    env,
    { connectorId: view.id, idempotencyKey: `${view.id}-${by.requestId}`, requestedBy: by.adminPrincipalId },
    onEnqueueFailed,
  );
  return statusOf(db, await requireGithub(db));
}

/** Sync now, one per click's key. */
async function sync(db: SqlExecutor, env: GithubEnv, body: Record<string, unknown>, by: string, onEnqueueFailed: () => void) {
  let idempotencyKey: string;
  try {
    idempotencyKey = parseMutatingIdempotencyKey(body.idempotencyKey);
  } catch (error) {
    if (error instanceof BoundedIdError) {
      throw invalid("syncKey");
    }
    throw error;
  }
  const existing = await requireGithub(db);
  const outcome = await startSync(db, env, { connectorId: existing.id, idempotencyKey, requestedBy: by }, onEnqueueFailed);
  if (outcome !== "accepted") {
    const [code, message] = SYNC_REFUSALS[outcome];
    throw new GithubRouteError(409, code, message);
  }
  return { outcome: "updated" as const, connector: await statusOf(db, await requireGithub(db)) };
}

const OPERATIONS: Record<string, string> = {
  [BASE]: "github-connect",
  [`${BASE}/edit`]: "github-edit",
  [`${BASE}/token`]: "github-replace-token",
  [`${BASE}/disconnect`]: "github-disconnect",
  [`${BASE}/sync`]: "github-sync",
  [`${BASE}/repositories`]: "github-repositories",
};

/**
 * The GitHub connector's admin routes. The `/admin/` gate in the router has
 * already required an admin. The demo makes no outbound calls, so there these
 * routes don't exist.
 */
export async function handleAdminGithubRoute(input: {
  request: Request;
  path: string;
  env: GithubEnv;
  demo: boolean;
  principal: DirectoryRecord;
  requestId: string;
  started: number;
}): Promise<Response | null> {
  const { request, path, env, principal, requestId, started } = input;
  if (input.demo || !env.CORPUS_DB || (path !== BASE && !path.startsWith(`${BASE}/`))) {
    return null;
  }
  const db = env.CORPUS_DB as SqlExecutor;
  const respond = (body: unknown, status = 200) => {
    const response = Response.json(body, { status, headers: withRequestId(new Headers(), requestId) });
    response.headers.set("cache-control", "no-store");
    return response;
  };
  if (request.method === "GET" && path === BASE) {
    const view = await getGithubConnector(db);
    return respond({ connector: view ? await statusOf(db, view) : null, keyReady: keyReady(env) } satisfies GithubConnectorResponse);
  }
  const operation = OPERATIONS[path];
  if (request.method !== "POST" || !operation) {
    return null;
  }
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
  const enqueueFailed = () =>
    writeOperationalLog({
      requestId,
      principalKind: principal.kind,
      operation: "connector-sync-enqueue",
      status: "error",
      durationMs: Date.now() - started,
      errorCode: "ENQUEUE_FAILED",
    });
  try {
    const body = path === `${BASE}/disconnect` ? {} : await readBody(request);
    if (path === `${BASE}/repositories`) {
      const listed = await repositories(body);
      log();
      return respond(listed);
    }
    const result =
      path === BASE
        ? await connect(db, env, body, by, enqueueFailed)
        : path === `${BASE}/edit`
          ? await edit(db, body, by)
          : path === `${BASE}/token`
            ? await replaceToken(db, env, body, by, enqueueFailed)
            : path === `${BASE}/sync`
              ? await sync(db, env, body, principal.id, enqueueFailed)
              : await disconnect(db, by);
    log(result.outcome === "stale" ? "STALE" : undefined);
    return respond(result);
  } catch (caught) {
    let error = caught;
    if (error instanceof GithubInputError) {
      error = invalid(error.field);
    } else if (error instanceof TokenEnvelopeError) {
      error = new GithubRouteError(503, "KEY_UNAVAILABLE", GITHUB_COPY.keyUnavailable);
    }
    if (error instanceof GithubRouteError) {
      log(error.code);
      return respond({ code: error.code, message: error.message, requestId }, error.status);
    }
    throw error;
  }
}
