import { loadConversationViewAction } from "@/app/chat-actions";

export const dynamic = "force-dynamic";

/**
 * GET /api/conversations/<id>: a saved chat, read again behind a remembered one. A route handler, not the server action
 * behind it: Next runs a page's actions one at a time, so this read would wait behind (and hold up) the page's others.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  return Response.json(await loadConversationViewAction(id), { headers: { "cache-control": "no-store" } });
}
