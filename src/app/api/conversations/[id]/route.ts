import { deleteConversationAction, renameConversationAction } from "@/app/actions";
import { loadConversationViewAction } from "@/app/chat-actions";
import { isSameOriginJsonRequest } from "@/lib/cf/same-origin";
import { cleanChatTitle } from "@/lib/chat/chat-title";
import { actionFailure, AppError } from "@/lib/rag/app-errors";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

const NO_STORE = { "cache-control": "no-store" };

function forbidden(): Response {
  return Response.json(actionFailure(new AppError("FORBIDDEN", "This request isn't allowed.", false)), {
    status: 403,
    headers: NO_STORE,
  });
}

/**
 * GET /api/conversations/<id>: a saved chat, read again behind a remembered one. A route handler, not the server action
 * behind it: Next runs a page's actions one at a time, so this read would wait behind (and hold up) the page's others.
 */
export async function GET(_request: Request, { params }: Context): Promise<Response> {
  const { id } = await params;
  return Response.json(await loadConversationViewAction(id), { headers: NO_STORE });
}

/** PATCH /api/conversations/<id> with { title }: renames a chat. Brain checks that it's the caller's own. */
export async function PATCH(request: Request, { params }: Context): Promise<Response> {
  if (!isSameOriginJsonRequest(request)) return forbidden();
  const body: unknown = await request.json().catch(() => null);
  const title = cleanChatTitle((body as { title?: unknown } | null)?.title);
  if (!title) {
    return Response.json(actionFailure(new AppError("VALIDATION_FAILED", "That name can't be used.", false)), {
      status: 400,
      headers: NO_STORE,
    });
  }
  const { id } = await params;
  return Response.json(await renameConversationAction(id, title), { headers: NO_STORE });
}

/**
 * DELETE /api/conversations/<id>: deletes a chat. Brain checks that it's the caller's own. The browser sends it with
 * `keepalive` as its tab closes, which a server action can't do.
 */
export async function DELETE(request: Request, { params }: Context): Promise<Response> {
  if (!isSameOriginJsonRequest(request)) return forbidden();
  const { id } = await params;
  return Response.json(await deleteConversationAction(id), { headers: NO_STORE });
}
