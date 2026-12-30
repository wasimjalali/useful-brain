import { boundedBody } from "@/lib/cf/bounded-body";
import { brainFetch } from "@/lib/cf/brain-client";
import { brainReply } from "@/lib/cf/brain-stream";
import { isSameOriginJsonRequest } from "@/lib/cf/same-origin";

export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };
const MAX_REQUEST_BYTES = 4096;

/** POST /api/chat-files (`ChatFileRequest`): makes room for a person's own file. Its bytes follow. Brain checks it all. */
export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginJsonRequest(request)) {
    return Response.json({ code: "FORBIDDEN", message: "This request isn't allowed." }, { status: 403, headers: NO_STORE });
  }
  const bytes = await boundedBody(request, MAX_REQUEST_BYTES);
  let json: unknown;
  try {
    json = bytes && JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    json = null;
  }
  return brainReply(await brainFetch("/chat-files", { json }));
}

/** GET /api/chat-files?conversationId=<id> (`ChatFileOfChat`): the file of one of the person's own chats, without its text. */
export async function GET(request: Request): Promise<Response> {
  const conversationId = new URL(request.url).searchParams.get("conversationId") ?? "";
  return brainReply(await brainFetch(`/chat-files?conversationId=${encodeURIComponent(conversationId)}`));
}
