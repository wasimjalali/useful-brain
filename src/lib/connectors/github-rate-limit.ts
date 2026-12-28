/** Which call a response answers. A 404 means different things per call. */
export type GithubResource = "repositories" | "repository" | "branch" | "tree" | "blob";

export type HeaderReader = { get(name: string): string | null };

/** The client reads at most this much of a 403 or 429 body, then drops it. */
export const RATE_LIMIT_BODY_BYTES = 4096;
export const MAX_RATE_LIMIT_WAITS = 3;
/** Kept spare below a fetch page before the client sleeps until the reset. */
export const THROTTLE_MARGIN = 20;
/** A secondary limit with no `retry-after` and no reset waits this long. */
const DEFAULT_WAIT_MS = 60_000;
const RATE_LIMIT_MESSAGE = /rate limit/i;
const DIGITS = /^\d+$/;

export type GithubResponseClass =
  | { kind: "ok" }
  | { kind: "rate_limited"; retryAtMs: number }
  | { kind: "rejected"; code: "TOKEN_REJECTED" | "BRANCH_NOT_FOUND" }
  | { kind: "unexpected"; status: number };

function header(headers: HeaderReader, name: string): string | null {
  const value = headers.get(name);
  return value === null ? null : value.trim();
}

function epochSecondsToMs(value: string | null): number | null {
  return value !== null && DIGITS.test(value) ? Number(value) * 1000 : null;
}

/** `retry-after` is delta seconds or an HTTP date. `null` when absent or unreadable. */
function retryAfterMs(value: string, nowMs: number): number | null {
  if (DIGITS.test(value)) {
    return nowMs + Number(value) * 1000;
  }
  const date = Date.parse(value);
  return Number.isFinite(date) ? date : null;
}

/**
 * The time GitHub said to retry at: the latest of `retry-after` and, when the primary
 * limit is spent, `x-ratelimit-reset`. With neither readable, 60 seconds from now.
 */
function retryAt(headers: HeaderReader, nowMs: number): number {
  const times: number[] = [];
  const retryAfter = header(headers, "retry-after");
  const fromRetryAfter = retryAfter === null ? null : retryAfterMs(retryAfter, nowMs);
  if (fromRetryAfter !== null) {
    times.push(fromRetryAfter);
  }
  if (header(headers, "x-ratelimit-remaining") === "0") {
    const reset = epochSecondsToMs(header(headers, "x-ratelimit-reset"));
    if (reset !== null) {
      times.push(reset);
    }
  }
  return Math.max(nowMs, ...(times.length > 0 ? times : [nowMs + DEFAULT_WAIT_MS]));
}

/**
 * A 429 is always a rate limit; with no `retry-after` or reset it waits a minute, as GitHub's
 * docs say. A 403 is a rate limit only with `retry-after`, `x-ratelimit-remaining: 0` or a
 * rate-limit message in the first 4 KiB of its body. Any other 403, a 401 and a 404 on
 * the repository mean the token can't read it. A 404 on the branch is `BRANCH_NOT_FOUND`.
 * The body is only matched, never returned.
 */
export function classifyGithubResponse(
  response: { status: number; headers: HeaderReader; body: string },
  resource: GithubResource,
  nowMs: number,
): GithubResponseClass {
  const { status, headers } = response;
  if (status >= 200 && status < 300) {
    return { kind: "ok" };
  }
  if (status === 403 || status === 429) {
    const limited =
      status === 429 ||
      header(headers, "retry-after") !== null ||
      header(headers, "x-ratelimit-remaining") === "0" ||
      RATE_LIMIT_MESSAGE.test(response.body.slice(0, RATE_LIMIT_BODY_BYTES));
    if (limited) {
      return { kind: "rate_limited", retryAtMs: retryAt(headers, nowMs) };
    }
    if (status === 403) {
      return { kind: "rejected", code: "TOKEN_REJECTED" };
    }
  }
  if (status === 401 || (status === 404 && resource === "repository")) {
    return { kind: "rejected", code: "TOKEN_REJECTED" };
  }
  if (status === 404 && resource === "branch") {
    return { kind: "rejected", code: "BRANCH_NOT_FOUND" };
  }
  return { kind: "unexpected", status };
}

/** What a step keeps from the last response's headers (workflow state is plain data). */
export type RateLimitState = { remaining: number | null; resetAtMs: number | null };

export function readRateLimitState(headers: HeaderReader): RateLimitState {
  const remaining = header(headers, "x-ratelimit-remaining");
  return {
    remaining: remaining !== null && DIGITS.test(remaining) ? Number(remaining) : null,
    resetAtMs: epochSecondsToMs(header(headers, "x-ratelimit-reset")),
  };
}

/**
 * Before a fetch page: when fewer requests remain than the page needs plus a margin,
 * the time to sleep until (the reset, or 60 seconds without one). `null` means go ahead.
 */
export function throttleBeforeFetch(state: RateLimitState, pageSize: number, nowMs: number): number | null {
  if (state.remaining === null || state.remaining >= pageSize + THROTTLE_MARGIN) {
    return null;
  }
  return Math.max(nowMs, state.resetAtMs ?? nowMs + DEFAULT_WAIT_MS);
}

export type WaitPlan =
  { kind: "wait"; untilMs: number; sleepMs: number } | { kind: "fail"; code: "RATE_LIMITED" };

/**
 * Waits count toward the sync's `deadline_at`. A wait that would end after it, or a
 * fourth wait, fails the sync with `RATE_LIMITED` at once. A wait never ends before
 * the time GitHub gave.
 */
export function planRateLimitWait(input: {
  retryAtMs: number;
  nowMs: number;
  deadlineAtMs: number;
  waitsSoFar: number;
}): WaitPlan {
  const { retryAtMs, nowMs, deadlineAtMs, waitsSoFar } = input;
  if (
    ![retryAtMs, nowMs, deadlineAtMs].every(Number.isFinite) ||
    !Number.isSafeInteger(waitsSoFar) ||
    waitsSoFar < 0
  ) {
    throw new Error("rate-limit wait needs finite times and a non-negative wait count");
  }
  const untilMs = Math.max(retryAtMs, nowMs);
  if (waitsSoFar >= MAX_RATE_LIMIT_WAITS || untilMs > deadlineAtMs) {
    return { kind: "fail", code: "RATE_LIMITED" };
  }
  return { kind: "wait", untilMs, sleepMs: untilMs - nowMs };
}
