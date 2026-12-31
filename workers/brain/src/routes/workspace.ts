import { requireAdmin } from "../../../../src/lib/auth/admin";
import type { DirectoryRecord } from "../../../../src/lib/auth/principal";
import { writeOperationalLog } from "../../../../src/lib/cf/operational-log";
import { withRequestId } from "../../../../src/lib/cf/request-id";
import { WorkerValidationError } from "../../../../src/lib/cf/worker-errors";
import { isChatRetention, type ChatRetentionView } from "../../../../src/lib/contracts/chat-retention";
import { loadChatRetentionView, saveChatRetention } from "../../../../src/lib/store/chat-retention";
import type { OperationsDatabase } from "../../../../src/lib/store/conversations";
import { loadWorkspaceBranding, saveWorkspaceBranding } from "../../../../src/lib/store/workspace-settings";
import { parseWorkspaceBranding, type WorkspaceBranding } from "../../../../src/lib/workspace-branding";

function freshJson(body: WorkspaceBranding | ChatRetentionView, requestId: string): Response {
  const response = Response.json(body, { headers: withRequestId(new Headers(), requestId) });
  response.headers.set("cache-control", "no-store");
  return response;
}

/**
 * `GET /workspace`: the company and product name. Served before sign-in, like `/health`, because the sign-in and
 * invite pages show them. It returns those two names and whether this is our made-up company, never who saved them or when.
 */
export async function handleWorkspaceRoute(input: {
  request: Request;
  path: string;
  env: { OPERATIONS_DB: unknown; RUNTIME_ENV?: string };
  requestId: string;
  started: number;
}): Promise<Response | null> {
  const { request, path, env, requestId, started } = input;
  if (request.method !== "GET" || path !== "/workspace") {
    return null;
  }
  const branding = await loadWorkspaceBranding(env.OPERATIONS_DB as OperationsDatabase, env);
  writeOperationalLog({ requestId, operation: "workspace", status: "ok", durationMs: Date.now() - started });
  return freshJson(branding, requestId);
}

/**
 * `PUT /admin/workspace`: an admin renames the company or product. Admin only (the `/admin/` gate and here), refused in
 * the demo by its write allowlist. The log line names the operation, never the names.
 */
export async function handleAdminWorkspaceRoute(input: {
  request: Request;
  path: string;
  env: { OPERATIONS_DB: unknown; RUNTIME_ENV?: string };
  principal: DirectoryRecord;
  requestId: string;
  started: number;
}): Promise<Response | null> {
  const { request, path, env, principal, requestId, started } = input;
  if (path !== "/admin/workspace") {
    return null;
  }
  requireAdmin(principal);
  if (request.method !== "PUT") {
    return null;
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new WorkerValidationError();
  }
  // Settings runs the same check as you type, so a refusal here is a client bug or a hand-made request.
  const parsed = parseWorkspaceBranding(body);
  if (!parsed.ok) {
    throw new WorkerValidationError();
  }
  const saved = await saveWorkspaceBranding(env.OPERATIONS_DB as OperationsDatabase, env, {
    ...parsed.value,
    principalId: principal.id,
    requestId,
    now: Date.now(),
  });
  writeOperationalLog({
    requestId,
    principalKind: principal.kind,
    operation: "admin-workspace-update",
    status: "ok",
    durationMs: Date.now() - started,
  });
  return freshJson(saved, requestId);
}

/**
 * `PUT /admin/chat-retention`: how long chats are kept after their last message. It deletes nothing here: the scheduled
 * job does, within minutes. Admin only (the `/admin/` gate and here), refused in the demo by its write allowlist.
 */
export async function handleChatRetentionRoute(input: {
  request: Request;
  path: string;
  env: { OPERATIONS_DB: unknown };
  principal: DirectoryRecord;
  requestId: string;
  started: number;
}): Promise<Response | null> {
  const { request, path, env, principal, requestId, started } = input;
  if (path !== "/admin/chat-retention" || request.method !== "PUT") {
    return null;
  }
  requireAdmin(principal);
  const body: unknown = await request.json().catch(() => {
    throw new WorkerValidationError();
  });
  const months = body !== null && typeof body === "object" && "months" in body ? body.months : undefined;
  if (!isChatRetention(months)) {
    throw new WorkerValidationError("Pick how long chats are kept.");
  }
  const db = env.OPERATIONS_DB as OperationsDatabase;
  await saveChatRetention(db, { months, principalId: principal.id, requestId, now: Date.now() });
  const view = await loadChatRetentionView(db, Date.now());
  writeOperationalLog({
    requestId,
    principalKind: principal.kind,
    operation: "admin-chat-retention-update",
    status: "ok",
    durationMs: Date.now() - started,
  });
  return freshJson(view, requestId);
}
