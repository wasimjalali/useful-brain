import { brainFetch } from "@/lib/cf/brain-client";
import { AppError } from "@/lib/rag/app-errors";

export const dynamic = "force-dynamic";

const MIN_QUERY = 2;
const MAX_QUERY = 200;

function noStore(body: BodyInit | null, status: number, contentType: string | null): Response {
  const headers = new Headers({ "cache-control": "no-store" });
  if (contentType) {
    headers.set("content-type", contentType);
  }
  return new Response(body, { status, headers });
}

/**
 * Cmd+K search. A route handler, not a server action, so a keystroke never queues behind a running answer and the
 * client can abort a stale request. Identity goes to Brain exactly as the server actions send it (brainFetch);
 * Brain authenticates the caller and applies the ACL.
 */
export async function GET(request: Request): Promise<Response> {
  const q = (new URL(request.url).searchParams.get("q") ?? "").trim();
  if (q.length < MIN_QUERY || q.length > MAX_QUERY) {
    return noStore(
      JSON.stringify({ code: "VALIDATION_FAILED", message: "Search needs 2 to 200 characters." }),
      400,
      "application/json",
    );
  }
  let upstream: Response;
  try {
    upstream = await brainFetch(`/search?q=${encodeURIComponent(q)}`);
  } catch (error) {
    // brainFetch throws only when this worker has no Brain binding.
    if (error instanceof AppError) {
      return noStore(JSON.stringify({ code: "UNAVAILABLE", message: error.message }), 503, "application/json");
    }
    throw error;
  }
  return noStore(upstream.body, upstream.status, upstream.headers.get("content-type"));
}
