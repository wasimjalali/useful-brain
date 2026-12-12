import { getCloudflareContext } from "@opennextjs/cloudflare";

import { forwardIdentityToBrain } from "@/lib/cf/service-binding-identity";

type BrainBinding = {
  fetch(input: Request | string, init?: RequestInit): Promise<Response>;
};

export const dynamic = "force-dynamic";

/**
 * GET /api/turns/:requestId/events?after=<seq>: the turn's live steps as
 * Server-Sent Events, streamed from Brain with the caller's identity. Brain
 * scopes the channel to the caller; this only passes the stream through.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ requestId: string }> },
): Promise<Response> {
  const { env } = await getCloudflareContext({ async: true });
  const brain = (env as { BRAIN?: BrainBinding }).BRAIN;
  if (!brain) {
    return Response.json(
      { code: "UNAVAILABLE", message: "Brain is not bound to this web worker." },
      { status: 503 },
    );
  }
  const { requestId } = await params;
  const after = new URL(request.url).searchParams.get("after") ?? "0";
  if (!/^\d{1,3}$/.test(after)) {
    return Response.json({ code: "VALIDATION_FAILED", message: "The request is invalid." }, { status: 400 });
  }
  const upstream = await forwardIdentityToBrain(
    brain,
    request,
    `/turns/${encodeURIComponent(requestId)}/events?after=${after}`,
  );
  const headers = new Headers({
    "content-type": upstream.headers.get("content-type") ?? "text/event-stream; charset=utf-8",
    "cache-control": "no-store",
    "x-accel-buffering": "no",
  });
  const upstreamRequestId = upstream.headers.get("x-request-id");
  if (upstreamRequestId) {
    headers.set("x-request-id", upstreamRequestId);
  }
  return new Response(upstream.body, { status: upstream.status, headers });
}
