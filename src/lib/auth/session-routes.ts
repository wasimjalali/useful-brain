import { authenticateAccount, changePassword, revokeSession } from "./session-account";
import { handleLinkRoute, isLinkPath } from "./link-routes";
import { readSessionToken } from "./session-cookie";
import type { IdentityMode } from "./identity-mode";
import type { OperationsDatabase } from "../store/conversations";
import { withRequestId } from "../cf/request-id";
import { WorkerValidationError, workerErrorResponse } from "../cf/worker-errors";

function json(body: unknown, requestId: string, status = 200): Response {
  return Response.json(body, {
    status,
    headers: withRequestId(new Headers(), requestId),
  });
}

export function isPublicAuthPath(method: string, path: string): boolean {
  if (path === "/auth/login" && method === "POST") {
    return true;
  }
  if (path === "/auth/logout" && method === "POST") {
    return true;
  }
  return method === "POST" && isLinkPath(path);
}

export async function handlePublicAuthRoute(input: {
  request: Request;
  path: string;
  identityMode: IdentityMode;
  db: OperationsDatabase;
  requestId: string;
}): Promise<Response | null> {
  if (!isPublicAuthPath(input.request.method, input.path)) {
    return null;
  }
  if (input.identityMode !== "session" && input.identityMode !== "loopback") {
    return workerErrorResponse(new Error("auth is not enabled"), input.requestId);
  }
  if (isLinkPath(input.path)) {
    return handleLinkRoute(input);
  }
  try {
    await input.db.prepare("PRAGMA foreign_keys = ON").run();
    if (input.path === "/auth/logout") {
      await revokeSession(input.db, readSessionToken(input.request.headers));
      return json({ ok: true }, input.requestId);
    }
    let body: { email?: unknown; password?: unknown };
    try {
      body = (await input.request.json()) as { email?: unknown; password?: unknown };
    } catch {
      return json(
        { code: "VALIDATION_FAILED", message: "The request is invalid." },
        input.requestId,
        400,
      );
    }
    const result = await authenticateAccount(input.db, {
      email: body.email,
      password: body.password,
    });
    return json({ user: result.user, sessionToken: result.sessionToken }, input.requestId);
  } catch (error) {
    return workerErrorResponse(error, input.requestId);
  }
}

/**
 * `POST /account/password`: the signed-in person's own password. It acts on `userId` alone, the account whose session
 * this is, so nothing in the body (View as included) can point it at someone else.
 */
export async function handleChangePassword(input: {
  request: Request;
  userId: string;
  db: OperationsDatabase;
  requestId: string;
}): Promise<Response> {
  const body: unknown = await input.request.json().catch(() => {
    throw new WorkerValidationError();
  });
  const { currentPassword, newPassword } = (body ?? {}) as { currentPassword?: unknown; newPassword?: unknown };
  await changePassword(input.db, {
    userId: input.userId,
    sessionToken: readSessionToken(input.request.headers),
    currentPassword,
    newPassword,
  });
  return json({ ok: true }, input.requestId);
}
