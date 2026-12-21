"use client";

import { useEffect, useRef, useState } from "react";

import { PEOPLE_PAGE_SIZE, type PeopleResponse, type PersonView } from "@/lib/contracts/people";

const SEARCH_DEBOUNCE_MS = 150;

export type PeopleList = {
  /** The server's rows for this search; while `searching`, every row already loaded, to match locally. */
  rows: PersonView[];
  /** How many people match, on every page. */
  matched: number;
  /** The server hasn't answered this search yet. */
  searching: boolean;
  failed: boolean;
  loadingMore: boolean;
  moreFailed: boolean;
  loadMore: () => void;
  retry: () => void;
};

type Answer = { query: string; rows: PersonView[]; matched: number; first: PeopleResponse };

async function fetchPage(query: string, offset: number, signal: AbortSignal): Promise<PeopleResponse> {
  const response = await fetch(`/api/admin/people?${new URLSearchParams({ q: query, offset: String(offset) })}`, {
    signal,
  });
  if (!response.ok) {
    throw new Error(`people page failed with ${response.status}`);
  }
  return (await response.json()) as PeopleResponse;
}

/** Pages can overlap when someone joins or leaves between two of them. */
function unique(rows: PersonView[]): PersonView[] {
  return [...new Map(rows.map((row) => [row.id, row])).values()];
}

/**
 * The People list: the first page comes with the screen, a search and further pages from the server. A reload of the
 * screen (`first` changes, after a change to someone) refetches every page on show. Only the newest request lands.
 */
export function usePeopleList(first: PeopleResponse, search: string): PeopleList {
  const query = search.trim();
  const [answer, setAnswer] = useState<Answer | null>(null);
  // Both carry the search and screen load they belong to, so a new search or a reload drops them by itself.
  const [failure, setFailure] = useState<{ query: string; first: PeopleResponse; attempt: number } | null>(null);
  const [more, setMore] = useState<{ query: string; first: PeopleResponse; state: "loading" | "failed" } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const request = useRef<AbortController | null>(null);

  const current =
    answer?.query === query
      ? answer
      : query === ""
        ? { query, rows: first.people, matched: first.matched, first }
        : null;
  // The first page needs no request; anything else does until it's answered from this load of the screen.
  const stale = current === null || current.first !== first;
  const size = current?.rows.length ?? 0;

  const sizeRef = useRef(size);
  useEffect(() => {
    sizeRef.current = size;
  });

  useEffect(() => {
    request.current?.abort();
    if (!stale) return;
    const controller = new AbortController();
    request.current = controller;
    const offsets = [0];
    for (let offset = PEOPLE_PAGE_SIZE; offset < sizeRef.current; offset += PEOPLE_PAGE_SIZE) offsets.push(offset);
    const timer = setTimeout(
      () => {
        Promise.all(offsets.map((offset) => fetchPage(query, offset, controller.signal))).then(
          (pages) => {
            if (controller.signal.aborted) return;
            setAnswer({ query, rows: unique(pages.flatMap((page) => page.people)), matched: pages[0]!.matched, first });
          },
          (error: unknown) => {
            if (controller.signal.aborted) return;
            console.error("people search failed", error);
            setFailure({ query, first, attempt });
          },
        );
      },
      // A reload of rows already on show doesn't wait for typing to stop.
      sizeRef.current > 0 ? 0 : SEARCH_DEBOUNCE_MS,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // `stale` follows from `query` and `first`; listing it would refetch the moment an answer lands.
  }, [query, first, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  function loadMore() {
    if (!current) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const here = { query, first };
    setMore({ ...here, state: "loading" });
    fetchPage(query, current.rows.length, controller.signal).then(
      (page) => {
        if (controller.signal.aborted) return;
        setAnswer({ query, rows: unique([...current.rows, ...page.people]), matched: page.matched, first });
        setMore(null);
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        console.error("loading more people failed", error);
        setMore({ ...here, state: "failed" });
      },
    );
  }

  const moreState = more?.query === query && more.first === first ? more.state : null;

  return {
    rows: current?.rows ?? unique([...first.people, ...(answer?.rows ?? [])]),
    matched: current?.matched ?? 0,
    searching: current === null,
    failed: failure?.query === query && failure.first === first && failure.attempt === attempt,
    // Also while the rows on show are being refetched: a page appended to them would be out of date.
    loadingMore: moreState === "loading" || (current !== null && stale),
    moreFailed: moreState === "failed",
    loadMore,
    retry: () => setAttempt((count) => count + 1),
  };
}
