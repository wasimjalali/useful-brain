import type { SearchResponse } from "@/lib/contracts/library";

export const SEARCH_UNAVAILABLE = "Search is unavailable right now.";
export const SEARCH_SIGNED_OUT = "Your session has ended. Sign in again to search.";

/**
 * GET /api/search; `exact` searches the words as typed, with no typo correction. Rejects with an Error whose message is ready to show, or with the AbortError of `signal` when the
 * caller dropped the request.
 */
export async function fetchSearch(query: string, exact: boolean, signal: AbortSignal): Promise<SearchResponse> {
  let response: Response;
  try {
    response = await fetch(`/api/search?q=${encodeURIComponent(query)}${exact ? "&exact=1" : ""}`, {
      headers: { accept: "application/json" },
      signal,
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new Error(SEARCH_UNAVAILABLE, { cause: error });
  }
  if (!response.ok) {
    throw new Error(response.status === 401 ? SEARCH_SIGNED_OUT : SEARCH_UNAVAILABLE);
  }
  return (await response.json()) as SearchResponse;
}
