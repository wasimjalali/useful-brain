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

type Answer = { key: string; rows: PersonView[]; matched: number; first: PeopleResponse };

async function fetchPage(query: string, admins: boolean, offset: number, signal: AbortSignal): Promise<PeopleResponse> {
  const params = new URLSearchParams({ q: query, offset: String(offset), ...(admins ? { role: "admin" } : {}) });
  const response = await fetch(`/api/admin/people?${params}`, { signal });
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
 * `admins` keeps only the admins, on the server too, so one past the first page still shows.
 */
export function usePeopleList(first: PeopleResponse, search: string, admins: boolean): PeopleList {
  const query = search.trim();
  // One list per search and filter: whatever belongs to another key is dropped.
  const key = `${admins ? "admins" : "all"}:${query}`;
  const [answer, setAnswer] = useState<Answer | null>(null);
  // Carries the search and screen load it belongs to, so a new search or a reload drops it by itself.
  const [failure, setFailure] = useState<{ key: string; first: PeopleResponse; attempt: number } | null>(null);
  const [more, setMore] = useState<"loading" | "failed" | null>(null);
  const [attempt, setAttempt] = useState(0);
  const request = useRef<AbortController | null>(null);

  const current =
    answer?.key === key
      ? answer
      : query === "" && !admins
        ? { key, rows: first.people, matched: first.matched, first }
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
        Promise.all(offsets.map((offset) => fetchPage(query, admins, offset, controller.signal))).then(
          (pages) => {
            if (controller.signal.aborted) return;
            setAnswer({ key, rows: unique(pages.flatMap((page) => page.people)), matched: pages[0]!.matched, first });
          },
          (error: unknown) => {
            if (controller.signal.aborted) return;
            console.error("people search failed", error);
            setFailure({ key, first, attempt });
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
    // `stale` follows from `key` and `first`; listing it would refetch the moment an answer lands.
  }, [key, first, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  function loadMore() {
    if (!current) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    // Whatever cuts this page off (a search, a reload) frees the button and drops the error with it.
    controller.signal.addEventListener("abort", () => setMore(null));
    setMore("loading");
    fetchPage(query, admins, current.rows.length, controller.signal).then(
      (page) => {
        if (controller.signal.aborted) return;
        setAnswer({ key, rows: unique([...current.rows, ...page.people]), matched: page.matched, first });
        setMore(null);
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        console.error("loading more people failed", error);
        setMore("failed");
      },
    );
  }

  return {
    rows: current?.rows ?? unique([...first.people, ...(answer?.rows ?? [])]),
    matched: current?.matched ?? 0,
    searching: current === null,
    failed: failure?.key === key && failure.first === first && failure.attempt === attempt,
    // Also while the rows on show are being refetched: a page appended to them would be out of date.
    loadingMore: more === "loading" || (current !== null && stale),
    moreFailed: more === "failed",
    loadMore,
    retry: () => setAttempt((count) => count + 1),
  };
}
