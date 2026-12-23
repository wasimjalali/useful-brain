import { requireAdmin } from "../../../../src/lib/auth/admin";
import type { DirectoryRecord } from "../../../../src/lib/auth/principal";
import { BoundedIdError, parseBoundedId } from "../../../../src/lib/cf/bounded-id";
import { writeOperationalLog } from "../../../../src/lib/cf/operational-log";
import { withRequestId } from "../../../../src/lib/cf/request-id";
import { WorkerValidationError } from "../../../../src/lib/cf/worker-errors";
import { CHANGE_KINDS } from "../../../../src/lib/contracts/admin-changes";
import { loadAdminChanges } from "../../../../src/lib/store/admin-changes";
import { parseActivityCursor } from "../../../../src/lib/store/admin-metrics";
import type { OperationsDatabase } from "../../../../src/lib/store/conversations";
import type { SqlExecutor } from "../../../../src/lib/store/corpus-d1";

/** A query value through its parser; missing or blank means not filtered, anything the parser refuses is a 400. */
function optional<T>(url: URL, name: string, parse: (value: string) => T | null | undefined): T | null {
  const value = url.searchParams.get(name);
  if (!value) {
    return null;
  }
  const parsed = parse(value);
  if (parsed === null || parsed === undefined) {
    throw new WorkerValidationError();
  }
  return parsed;
}

function principalId(value: string): string {
  try {
    return parseBoundedId(value, "person id");
  } catch (error) {
    if (error instanceof BoundedIdError) {
      throw new WorkerValidationError();
    }
    throw error;
  }
}

/**
 * `GET /admin/changes`: the admin change log, read-only. Admin only (the /admin gate runs first; this checks again).
 * The admin role grants no read rights, so the store names a document only if this admin can read it.
 */
export async function handleAdminChangesRoute(input: {
  request: Request;
  path: string;
  env: { CORPUS_DB?: unknown; OPERATIONS_DB: unknown };
  principal: DirectoryRecord;
  requestId: string;
  started: number;
}): Promise<Response | null> {
  const { request, path, env, principal, requestId, started } = input;
  if (path !== "/admin/changes" || request.method !== "GET") {
    return null;
  }
  requireAdmin(principal);
  const url = new URL(request.url);
  const filters = {
    kind: optional(url, "kind", (value) => CHANGE_KINDS.find((kind) => kind === value)),
    person: optional(url, "person", principalId),
    cursor: optional(url, "cursor", parseActivityCursor),
  };
  // Half of the log lives there: without it the list would be quietly incomplete.
  if (!env.CORPUS_DB) {
    throw new Error("CORPUS_DB is not bound");
  }
  const body = await loadAdminChanges(
    env.CORPUS_DB as SqlExecutor,
    env.OPERATIONS_DB as OperationsDatabase,
    { userId: principal.id, roles: principal.roles, departments: principal.departments },
    filters,
  );
  writeOperationalLog({
    requestId,
    principalKind: principal.kind,
    operation: "admin-changes",
    status: "ok",
    durationMs: Date.now() - started,
  });
  const response = Response.json(body, { headers: withRequestId(new Headers(), requestId) });
  response.headers.set("cache-control", "no-store");
  return response;
}
