import { ID_PATTERN } from "@/lib/cf/bounded-id";
import { brainFetch } from "@/lib/cf/brain-client";
import { brainReply } from "@/lib/cf/brain-stream";
import { isSameOriginJsonRequest } from "@/lib/cf/same-origin";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

const refuse = (status: number, code: string, message: string) =>
  Response.json({ code, message }, { status, headers: { "cache-control": "no-store" } });

async function forward(method: "GET" | "DELETE", { params }: Context): Promise<Response> {
  const { id } = await params;
  if (!ID_PATTERN.test(id)) return refuse(404, "NOT_FOUND", "That resource was not found.");
  return brainReply(await brainFetch(`/chat-files/${id}`, { method }));
}

/** GET /api/chat-files/<id>: the person's own file, without its text. */
export async function GET(_request: Request, context: Context): Promise<Response> {
  return forward("GET", context);
}

/** DELETE /api/chat-files/<id>: deletes the file and its text. Brain checks that it's the caller's own. */
export async function DELETE(request: Request, context: Context): Promise<Response> {
  if (!isSameOriginJsonRequest(request)) return refuse(403, "FORBIDDEN", "This request isn't allowed.");
  return forward("DELETE", context);
}
