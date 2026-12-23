import { requireAdmin } from "../../../../src/lib/auth/admin";
import type { DirectoryRecord } from "../../../../src/lib/auth/principal";
import { BoundedIdError, parseBoundedId } from "../../../../src/lib/cf/bounded-id";
import { writeOperationalLog } from "../../../../src/lib/cf/operational-log";
import { withRequestId } from "../../../../src/lib/cf/request-id";
import { WorkerNotFoundError, WorkerValidationError } from "../../../../src/lib/cf/worker-errors";
import { setConnectorState } from "../../../../src/lib/store/connector-states";
import type { OperationsDatabase } from "../../../../src/lib/store/conversations";

/**
 * `POST /admin/connectors/state`: revoke or restore an action connector.
 * Admin only. A revoke takes effect at the next approval or resume, in the
 * same transaction as the effect it guards. Settings revokes and restores
 * Support desk through it.
 */
export async function handleAdminConnectorsRoute(input: {
  request: Request;
  path: string;
  env: { OPERATIONS_DB: unknown };
  principal: DirectoryRecord;
  requestId: string;
  started: number;
}): Promise<Response | null> {
  const { request, path, env, principal, requestId, started } = input;
  if (request.method !== "POST" || path !== "/admin/connectors/state") {
    return null;
  }
  requireAdmin(principal);
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new WorkerValidationError();
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new WorkerValidationError();
  }
  const { connectorId: rawId, status } = body as { connectorId?: unknown; status?: unknown };
  if (Object.keys(body).length !== 2 || (status !== "active" && status !== "revoked")) {
    throw new WorkerValidationError();
  }
  let connectorId: string;
  try {
    connectorId = parseBoundedId(rawId, "connector id");
  } catch (error) {
    if (error instanceof BoundedIdError) {
      throw new WorkerValidationError();
    }
    throw error;
  }
  const state = await setConnectorState(env.OPERATIONS_DB as OperationsDatabase, {
    connectorId,
    status,
    principalId: principal.id,
    requestId,
    now: Date.now(),
  });
  if (!state) {
    throw new WorkerNotFoundError();
  }
  writeOperationalLog({
    requestId,
    principalKind: principal.kind,
    operation: "admin-connector-state",
    status: "ok",
    durationMs: Date.now() - started,
  });
  const response = Response.json(state, { headers: withRequestId(new Headers(), requestId) });
  response.headers.set("cache-control", "no-store");
  return response;
}
