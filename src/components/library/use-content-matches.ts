"use client";

import { useEffect, useState } from "react";

import { fetchLibraryMatches } from "@/components/search/search-client";
import { SEARCH_QUERY_MAX, type LibraryMatch } from "@/lib/contracts/library";

const DEBOUNCE_MS = 200;
const MIN_QUERY = 2;
const NONE: ReadonlyMap<string, LibraryMatch> = new Map();

/**
 * The documents the server found the query's words inside, by id. While a newer query is on its way the last answer
 * stays, so the list doesn't jump; an older request is aborted, so its answer never lands.
 */
export function useContentMatches(query: string) {
  // A cut can halve an emoji, and half of one can't go in a URL.
  const q = query.trim().slice(0, SEARCH_QUERY_MAX).replace(/[\uD800-\uDBFF]$/, "").trim();
  const remote = q.length >= MIN_QUERY;
  const [matches, setMatches] = useState(NONE);
  // The last query the server answered or failed on.
  const [settled, setSettled] = useState<{ query: string; error: string | null } | null>(null);
  // Bumped by Retry to run the same search again.
  const [attempt, setAttempt] = useState(0);
  const answered = settled?.query === q;
  // A cleared search takes its answer with it, so the next one starts from nothing.
  if (!remote && settled) {
    setSettled(null);
    setMatches(NONE);
  }

  useEffect(() => {
    if (!remote) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetchLibraryMatches(q, controller.signal).then(
        ({ documents }) => {
          if (controller.signal.aborted) return;
          setMatches(new Map(documents.map((match) => [match.id, match])));
          setSettled({ query: q, error: null });
        },
        (failure: unknown) => {
          // A dropped request is the next keystroke's doing, not a failure.
          if (controller.signal.aborted) return;
          setMatches(NONE);
          setSettled({ query: q, error: failure instanceof Error ? failure.message : String(failure) });
        },
      );
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [q, remote, attempt]);

  return {
    matches: remote ? matches : NONE,
    searching: remote && !answered,
    error: remote && answered ? settled.error : null,
    retry: () => {
      setSettled(null);
      setAttempt((value) => value + 1);
    },
  };
}
