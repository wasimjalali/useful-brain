import { brainFetch } from "@/lib/cf/brain-client";
import type { LibraryResponse } from "@/lib/contracts/library";
import { AppError } from "@/lib/rag/app-errors";

export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };

/**
 * GET /api/library/titles: the documents the caller can read, by id and title, nothing else about them. Dictation puts
 * near misses of the titles right on the person's computer, and the composer lists them to ask about one. It's the
 * Library's own list: Brain checks who's asking and applies the ACL.
 */
export async function GET(): Promise<Response> {
  let upstream: Response;
  try {
    upstream = await brainFetch("/library");
  } catch (error) {
    // brainFetch throws only when this worker has no Brain binding.
    if (error instanceof AppError) {
      return Response.json({ code: "UNAVAILABLE", message: error.message }, { status: 503, headers: NO_STORE });
    }
    throw error;
  }
  if (!upstream.ok) return new Response(upstream.body, { status: upstream.status, headers: NO_STORE });
  const { documents } = (await upstream.json()) as LibraryResponse;
  return Response.json(
    {
      documents: documents.map(({ id, title }) => ({ id, title })),
      // For tabs opened before `documents` was here: their dictation reads this. It can go after the next release.
      titles: documents.map(({ title }) => title),
    },
    { headers: NO_STORE },
  );
}
