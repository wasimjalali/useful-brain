import { acceptInvite, isInviteOpen } from "../store/invites";
import { acceptResetLink, checkResetLink } from "../store/password-resets";
import type { OperationsDatabase } from "../store/conversations";
import { withRequestId } from "../cf/request-id";
import { WorkerValidationError, workerErrorResponse } from "../cf/worker-errors";

type LinkRoute = (db: OperationsDatabase, body: Record<string, unknown>, requestId: string) => Promise<{ status: number; body: unknown }>;

/**
 * Public: the link's token is the credential. A check says whether the token can still be used, and an open reset link
 * whose account it's for. A used, expired, replaced and unknown one all get the same bare answer.
 */
const LINK_ROUTES: Record<string, LinkRoute> = {
  "/auth/invite/check": async (db, body) => ({ status: 200, body: { open: await isInviteOpen(db, body.token) } }),
  "/auth/invite/accept": async (db, body) => ({ status: 201, body: await acceptInvite(db, body) }),
  "/auth/reset/check": async (db, body) => ({ status: 200, body: await checkResetLink(db, body.token) }),
  // No session comes back: they sign in with the new password.
  "/auth/reset/accept": async (db, body, requestId) => {
    await acceptResetLink(db, { token: body.token, password: body.password, requestId });
    return { status: 200, body: { ok: true } };
  },
};

export function isLinkPath(path: string): boolean {
  return Object.hasOwn(LINK_ROUTES, path);
}

export async function handleLinkRoute(input: {
  request: Request;
  path: string;
  db: OperationsDatabase;
  requestId: string;
}): Promise<Response> {
  try {
    const sent: unknown = await input.request.json().catch(() => {
      throw new WorkerValidationError();
    });
    const body = sent && typeof sent === "object" && !Array.isArray(sent) ? (sent as Record<string, unknown>) : {};
    const answer = await LINK_ROUTES[input.path](input.db, body, input.requestId);
    const headers = withRequestId(new Headers({ "cache-control": "no-store" }), input.requestId);
    return Response.json(answer.body, { status: answer.status, headers });
  } catch (error) {
    return workerErrorResponse(error, input.requestId);
  }
}
