"use client";

import { useEffect, useRef, useState } from "react";

import { Trace, TraceIcon, TraceLine, TraceTitle } from "@/components/ui/trace";

import { statusWords, type LiveTurn } from "../live-turn";
import { elapsedText, useElapsed } from "../task-clock";

const MIN_DWELL_MS = 260;
/** Source names shown under the line while the turn works; the rest are counted. */
const SHOWN_SOURCES = 4;

/**
 * The newest words, each held at least `minMs` so a quick step can be read.
 * Words that arrive while one is held replace each other: when the hold ends
 * the newest shows, never a backlog.
 */
function useHeldStatus(live: LiveTurn | null, minMs: number) {
  const words = statusWords(live);
  const step = live?.step === "file" ? "reading" : live?.step;
  const ripple = step === "sources" && !live?.sources?.count ? "empty" : step;
  const [shown, setShown] = useState({ words, ripple });
  const shownAt = useRef<number | null>(null);
  useEffect(() => {
    // Words shown from the first render start their hold now.
    if (shown.words !== null) shownAt.current ??= Date.now();
    if (words === shown.words) return;
    if (shown.words === null) {
      shownAt.current = Date.now();
      // The first words show at once; only a change waits for the hold.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setShown({ words, ripple });
      return;
    }
    const wait = Math.max(0, minMs - (Date.now() - (shownAt.current ?? 0)));
    const timer = setTimeout(() => {
      shownAt.current = Date.now();
      setShown({ words, ripple });
    }, wait);
    return () => clearTimeout(timer);
  }, [minMs, ripple, shown.words, words]);
  return shown;
}

/**
 * The running turn's one quiet line: the newest step the run sent ("Starting",
 * "Reading your file", "Searching 42 documents", "Found 6 sources", "Reading 8 passages",
 * "Writing", "Checking citations"), a "· 12s" clock from the first whole
 * second, and the names of the sources found so far. Nothing shows before
 * the server takes the send, but the line keeps its height so nothing moves
 * when the first step lands. A screen reader hears each step once; the clock
 * stays silent.
 */
export function StatusLine({ live, startedAt }: { live: LiveTurn | null; startedAt: number | null }) {
  const { words, ripple } = useHeldStatus(live, MIN_DWELL_MS);
  const elapsed = useElapsed(words === null ? null : startedAt);
  // The answer's own words take the names' place.
  const titles = live?.paragraphs.length ? [] : (live?.sources?.titles ?? []);
  const more = (live?.sources?.count ?? 0) - Math.min(titles.length, SHOWN_SOURCES);
  return (
    <div className="flex min-h-8 flex-col gap-2 py-1">
      <Trace aria-live="polite" role="status">
        {words ? (
          <TraceLine className="gap-2.5 text-[15px] leading-6" status="running">
            <TraceIcon className="h-5 w-6 gap-[3px] text-foreground" data-ripple={ripple}>
              <span />
              <span />
              <span />
            </TraceIcon>
            <TraceTitle className="status-rise" key={words}>
              {words}
            </TraceTitle>
            {elapsed !== null ? (
              <span aria-hidden="true" className="shrink-0 text-muted-foreground tabular-nums" data-elapsed="">
                · {elapsedText(elapsed)}
              </span>
            ) : null}
          </TraceLine>
        ) : null}
      </Trace>
      {titles.length > 0 ? (
        <ul aria-label="Sources found" className="m-0 flex list-none flex-wrap gap-1.5 p-0">
          {titles.slice(0, SHOWN_SOURCES).map((title) => (
            <li
              className="status-rise max-w-60 truncate rounded-md bg-fill px-2 py-0.5 text-xs leading-5 text-foreground-3"
              key={title}
            >
              {title}
            </li>
          ))}
          {more > 0 ? (
            <li className="px-1 py-0.5 text-xs leading-5 text-muted-foreground">{`${more} more`}</li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}
