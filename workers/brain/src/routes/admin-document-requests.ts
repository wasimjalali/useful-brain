import type { DirectoryRecord } from "../../../../src/lib/auth/principal";
import { requireAdmin } from "../../../../src/lib/auth/admin";
import { parseBoundedId } from "../../../../src/lib/cf/bounded-id";
import { writeOperationalLog } from "../../../../src/lib/cf/operational-log";
import { withRequestId } from "../../../../src/lib/cf/request-id";
import { WorkerValidationError } from "../../../../src/lib/cf/worker-errors";
import {
  OPEN_REQUESTS_MAX,
  REQUEST_OUTCOMES,
  type OpenRequestsResponse,
  type RequestOutcome,
  type ResolveRequestsBody,
  type ResolveRequestsResponse,
} from "../../../../src/lib/contracts/document-requests";
import { isDemoMode } from "../../../../src/lib/demo/demo-mode";
import type { OperationsDatabase } from "../../../../src/lib/store/conversations";
import type { SqlExecutor } from "../../../../src/lib/store/corpus-d1";
import { draftIsOpen, listOpenRequests, resolveRequests } from "../../../../src/lib/store/document-requests";

type RequestsEnv = { OPERATIONS_DB: unknown; CORPUS_DB?: unknown; DEMO_MODE?: string };

function json(body: unknown, requestId: string): Response {
  const response = Response.json(body, { headers: withRequestId(new Headers(), requestId) });
  response.headers.set("cache-control", "no-store");
  return response;
}

async function parseResolve(request: Request): Promise<ResolveRequestsBody> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new WorkerValidationError();
  }
  const { ids, outcome } = (body ?? {}) as { ids?: unknown; outcome?: unknown };
  if (
    !Array.isArray(ids) ||
    ids.length === 0 ||
    ids.length > OPEN_REQUESTS_MAX ||
    !(REQUEST_OUTCOMES as readonly unknown[]).includes(outcome)
  ) {
    throw new WorkerValidationError();
  }
  return { ids: ids.map((id) => parseBoundedId(id, "document request id")), outcome: outcome as RequestOutcome };
}

/**
 * Open document requests and their outcomes. Admin only (the /admin gate runs first; this checks again), and the demo
 * refuses the write before it gets here. Returns null for paths it does not own.
 */
export async function handleAdminDocumentRequestsRoute(input: {
  request: Request;
  path: string;
  env: RequestsEnv;
  principal: DirectoryRecord;
  requestId: string;
  started: number;
}): Promise<Response | null> {
  const { request, path, env, principal, requestId, started } = input;
  const list = path === "/admin/document-requests" && request.method === "GET";
  const resolve = path === "/admin/document-requests/resolve" && request.method === "POST";
  if (!list && !resolve) {
    return null;
  }
  requireAdmin(principal);
  const operations = env.OPERATIONS_DB as OperationsDatabase;
  const now = Date.now();
  const done = (operation: string) =>
    writeOperationalLog({
      requestId,
      principalKind: principal.kind,
      operation,
      status: "ok",
      durationMs: Date.now() - started,
    });

  if (resolve) {
    const { ids, outcome } = await parseResolve(request);
    const resolved = await resolveRequests(operations, {
      ids,
      outcome,
      adminPrincipalId: principal.id,
      requestId,
      now,
    });
    done("admin-document-requests-resolve");
    return json({ resolved } satisfies ResolveRequestsResponse, requestId);
  }

  const demo = isDemoMode(env);
  const [groups, draftOpen] = await Promise.all([
    // Demo visitors are all admins: each sees only their own requests.
    listOpenRequests(operations, demo ? principal.id : null),
    env.CORPUS_DB ? draftIsOpen(env.CORPUS_DB as SqlExecutor) : false,
  ]);
  done("admin-document-requests");
  return json({ generatedAt: now, groups, draftOpen, canResolve: !demo } satisfies OpenRequestsResponse, requestId);
}
