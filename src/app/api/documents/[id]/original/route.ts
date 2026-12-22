import { brainFetch } from "@/lib/cf/brain-client";
import { AppError } from "@/lib/rag/app-errors";

export const dynamic = "force-dynamic";

/** What Brain says about the answer that the browser needs; nothing else is passed on. */
const PASSED = ["content-type", "content-disposition", "content-length", "x-request-id"];

/**
 * GET /api/documents/:id/original: the file a document was indexed from, streamed from Brain with the caller's
 * session. Brain applies the reader's own access check and names the file; this never sees where it is stored.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  const headers = new Headers({ "cache-control": "no-store", "x-content-type-options": "nosniff" });
  let upstream: Response;
  try {
    upstream = await brainFetch(`/documents/${encodeURIComponent(id)}/original`);
  } catch (error) {
    // brainFetch throws only when this worker has no Brain binding.
    if (error instanceof AppError) {
      return Response.json({ code: "UNAVAILABLE", message: error.message }, { status: 503, headers });
    }
    throw error;
  }
  for (const name of PASSED) {
    const value = upstream.headers.get(name);
    if (value !== null) {
      headers.set(name, value);
    }
  }
  return new Response(upstream.body, { status: upstream.status, headers });
}
