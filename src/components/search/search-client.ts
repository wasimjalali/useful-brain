import type { LibraryMatchesResponse, SearchResponse } from "@/lib/contracts/library";

export const SEARCH_UNAVAILABLE = "Search is unavailable right now.";
export const SEARCH_SIGNED_OUT = "Your session has ended. Sign in again to search.";

/** Rejects with an Error whose message is ready to show, or with the AbortError of `signal` when the caller dropped it. */
async function get<T>(url: string, signal: AbortSignal): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { headers: { accept: "application/json" }, signal });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new Error(SEARCH_UNAVAILABLE, { cause: error });
  }
  if (!response.ok) {
    throw new Error(response.status === 401 ? SEARCH_SIGNED_OUT : SEARCH_UNAVAILABLE);
  }
  return (await response.json()) as T;
}

/** GET /api/search; `exact` searches the words as typed, with no typo correction. */
export function fetchSearch(query: string, exact: boolean, signal: AbortSignal): Promise<SearchResponse> {
  return get(`/api/search?q=${encodeURIComponent(query)}${exact ? "&exact=1" : ""}`, signal);
}

/** The readable documents whose title, headings or body hold every word of the query. */
export function fetchLibraryMatches(query: string, signal: AbortSignal): Promise<LibraryMatchesResponse> {
  return get(`/api/search?q=${encodeURIComponent(query)}&for=library`, signal);
}
