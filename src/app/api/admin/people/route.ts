import { brainFetch } from "@/lib/cf/brain-client";
import { AppError } from "@/lib/rag/app-errors";

export const dynamic = "force-dynamic";

function noStore(body: BodyInit | null, status: number, contentType: string | null): Response {
  const headers = new Headers({ "cache-control": "no-store" });
  if (contentType) {
    headers.set("content-type", contentType);
  }
  return new Response(body, { status, headers });
}

/**
 * A page of People for the search box and Load more. A route handler, not a server action, so a keystroke never
 * queues behind a change and the client can abort a stale request. Brain authenticates the caller, requires admin
 * and validates the search.
 */
export async function GET(request: Request): Promise<Response> {
  const asked = new URL(request.url).searchParams;
  const params = new URLSearchParams({ q: asked.get("q") ?? "", offset: asked.get("offset") ?? "0" });
  const role = asked.get("role");
  if (role !== null) params.set("role", role);
  let upstream: Response;
  try {
    upstream = await brainFetch(`/admin/people?${params}`);
  } catch (error) {
    // brainFetch throws only when this worker has no Brain binding.
    if (error instanceof AppError) {
      return noStore(JSON.stringify({ code: "UNAVAILABLE", message: error.message }), 503, "application/json");
    }
    throw error;
  }
  return noStore(upstream.body, upstream.status, upstream.headers.get("content-type"));
}
