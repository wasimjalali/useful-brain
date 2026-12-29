import { isTerminalTurnEvent, parseTurnEvent, type TurnEvent } from "@/lib/cf/turn-events";
import type { TurnProgressReply } from "@/lib/cf/turn-progress";

/** The part of a browser EventSource the feed uses (a test passes its own). */
export type EventSourceLike = {
  addEventListener(type: string, listener: (event: { data?: unknown }) => void): void;
  close(): void;
};

type Timers = {
  after?: (fn: () => void, ms: number) => unknown;
  cancel?: (timer: unknown) => void;
};

export type FollowTurnOptions = Timers & {
  onEvent(event: TurnEvent): void;
  /** The stream couldn't be read after FEED_MAX_FAILURES tries in a row: follow the turn another way. */
  onFallback(): void;
  open?: (url: string) => EventSourceLike;
};

/** Reconnect waits grow from the first to the last, doubling. */
export const FEED_WAIT_MIN_MS = 500;
export const FEED_WAIT_MAX_MS = 10_000;
/** The server pings every 15 s; this long with no message at all means the link died without a close. */
export const FEED_SILENCE_MS = 35_000;
/** Drops in a row (no message between them) before the feed gives up and falls back. */
export const FEED_MAX_FAILURES = 3;
export const POLL_INTERVAL_MS = 2000;
/** 403 or 404 answers in a row before the poll ends the turn as failed. */
export const POLL_NOT_FOUND_LIMIT = 3;

const defaultAfter = (fn: () => void, ms: number) => setTimeout(fn, ms);
const defaultCancel = (timer: unknown) => clearTimeout(timer as ReturnType<typeof setTimeout>);

/**
 * Follows one turn's live steps (GET /api/turns/:id/events): each new step
 * once and in order, whatever the link does. A drop, an error or a silence
 * longer than FEED_SILENCE_MS reopens the stream from the last seq seen,
 * after a wait that doubles from FEED_WAIT_MIN_MS to FEED_WAIT_MAX_MS; any
 * message resets it. After FEED_MAX_FAILURES drops in a row it stops and
 * calls `onFallback`. It ends by itself after a terminal step. Returns stop.
 */
export function followTurn(requestId: string, options: FollowTurnOptions): () => void {
  const after = options.after ?? defaultAfter;
  const cancel = options.cancel ?? defaultCancel;
  if (!options.open && typeof EventSource === "undefined") {
    // No event streams here (an old browser, a test): poll from the start.
    options.onFallback();
    return () => {};
  }
  const open = options.open ?? ((url: string) => new EventSource(url));
  let lastSeq = 0;
  let failures = 0;
  let stopped = false;
  let source: EventSourceLike | null = null;
  let silence: unknown = null;
  let retry: unknown = null;

  const quiet = () => {
    if (silence !== null) cancel(silence);
    silence = after(drop, FEED_SILENCE_MS);
  };

  function close() {
    source?.close();
    source = null;
    if (silence !== null) cancel(silence);
    silence = null;
  }

  function stop() {
    stopped = true;
    close();
    if (retry !== null) cancel(retry);
    retry = null;
  }

  function drop() {
    if (stopped) return;
    close();
    failures += 1;
    if (failures >= FEED_MAX_FAILURES) {
      stop();
      options.onFallback();
      return;
    }
    retry = after(connect, Math.min(FEED_WAIT_MIN_MS * 2 ** (failures - 1), FEED_WAIT_MAX_MS));
  }

  function connect() {
    retry = null;
    if (stopped) return;
    let current: EventSourceLike;
    try {
      current = open(`/api/turns/${encodeURIComponent(requestId)}/events?after=${lastSeq}`);
    } catch {
      drop();
      return;
    }
    source = current;
    quiet();
    current.addEventListener("turn", (message) => {
      if (stopped || source !== current) return;
      let event: TurnEvent | null = null;
      try {
        event = parseTurnEvent(JSON.parse(String(message.data)));
      } catch {
        event = null;
      }
      failures = 0;
      quiet();
      if (!event || event.seq <= lastSeq) return;
      lastSeq = event.seq;
      options.onEvent(event);
      if (isTerminalTurnEvent(event)) stop();
    });
    current.addEventListener("ping", () => {
      if (stopped || source !== current) return;
      failures = 0;
      quiet();
    });
    current.addEventListener("error", () => {
      if (source === current) drop();
    });
  }

  connect();
  return stop;
}

export type PollTurnOptions = Timers & {
  /** One poll's body (GET /api/turns/:id). Returns true once the turn has ended, which stops the poll. */
  onBody(body: unknown): boolean;
  fetcher?: (url: string) => Promise<Response>;
};

/**
 * The fallback: polls GET /api/turns/:id every POLL_INTERVAL_MS until
 * `onBody` says the turn ended. A failed poll leaves the last step shown and
 * tries again. POLL_NOT_FOUND_LIMIT 403 or 404 answers in a row mean the turn
 * isn't the asker's or is gone, so it hands `onBody` a failed stage and stops.
 * Returns stop.
 */
export function pollTurn(requestId: string, options: PollTurnOptions): () => void {
  const after = options.after ?? defaultAfter;
  const cancel = options.cancel ?? defaultCancel;
  const fetcher = options.fetcher ?? ((url: string) => fetch(url, { cache: "no-store" }));
  let stopped = false;
  let timer: unknown = null;
  let notFound = 0;
  async function poll() {
    timer = null;
    if (stopped) return;
    let ended = false;
    try {
      const response = await fetcher(`/api/turns/${encodeURIComponent(requestId)}`);
      if (response.ok && !stopped) {
        ended = options.onBody(await response.json());
      } else if (response.status === 403 || response.status === 404) {
        // Not the asker's turn, or it's gone. The first polls can race the turn's own creation (the poll may start
        // as the send goes out), so only POLL_NOT_FOUND_LIMIT in a row end it as failed: no later poll would.
        notFound += 1;
        if (notFound >= POLL_NOT_FOUND_LIMIT && !stopped) {
          options.onBody({ stage: "failed" });
          ended = true;
        }
      }
      if (response.ok) notFound = 0;
    } catch {
      // Best-effort: the next tick tries again.
    }
    if (!stopped && !ended) {
      timer = after(() => void poll(), POLL_INTERVAL_MS);
    }
  }
  void poll();
  return () => {
    stopped = true;
    if (timer !== null) cancel(timer);
  };
}

/**
 * Where Brain stored the asker's request, or null when it never got it. Signed
 * out reads as null too: asking then says so. Throws when Brain can't say.
 */
export async function findTurn(requestId: string): Promise<Pick<TurnProgressReply, "conversationId" | "messageId"> | null> {
  const response = await fetch(`/api/turns/${encodeURIComponent(requestId)}`, { cache: "no-store" });
  if (response.status === 404 || response.status === 401) return null;
  if (!response.ok) throw new Error(`The turn couldn't be read (${response.status}).`);
  return (await response.json()) as TurnProgressReply;
}
