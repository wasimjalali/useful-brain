import { describe, expect, it } from "vitest";

import { seededRandom } from "../../test/seeded-random";
import {
  MAX_RATE_LIMIT_WAITS,
  RATE_LIMIT_BODY_BYTES,
  classifyGithubResponse,
  planRateLimitWait,
  readRateLimitState,
  throttleBeforeFetch,
  type GithubResource,
} from "./github-rate-limit";

const NOW = Date.UTC(2026, 11, 10, 12, 0, 0);
const RESET_SECONDS = NOW / 1000 + 900;
const SECONDARY_BODY =
  '{"message":"You have exceeded a secondary rate limit. Please wait a few minutes before you try again."}';
const PRIMARY_BODY = '{"message":"API rate limit exceeded for user ID 1."}';

function response(status: number, headers: Record<string, string> = {}, body = "") {
  return { status, headers: new Headers(headers), body };
}

describe("GitHub response classification", () => {
  it.each<[string, ReturnType<typeof response>, GithubResource, unknown]>([
    ["200", response(200), "blob", { kind: "ok" }],
    [
      "403 with retry-after",
      response(403, { "retry-after": "30" }),
      "blob",
      { kind: "rate_limited", retryAtMs: NOW + 30_000 },
    ],
    [
      "403 with remaining 0",
      response(403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(RESET_SECONDS) }),
      "tree",
      { kind: "rate_limited", retryAtMs: RESET_SECONDS * 1000 },
    ],
    [
      "403 with a secondary-limit body",
      response(403, {}, SECONDARY_BODY),
      "blob",
      { kind: "rate_limited", retryAtMs: NOW + 60_000 },
    ],
    [
      "403 with a primary-limit body",
      response(403, {}, PRIMARY_BODY),
      "branch",
      { kind: "rate_limited", retryAtMs: NOW + 60_000 },
    ],
    [
      "403 with none of them",
      response(403, { "x-ratelimit-remaining": "4999" }, '{"message":"Resource not accessible"}'),
      "repository",
      { kind: "rejected", code: "TOKEN_REJECTED" },
    ],
    [
      "403 with the message past 4 KiB",
      response(403, {}, `${" ".repeat(RATE_LIMIT_BODY_BYTES)}${SECONDARY_BODY}`),
      "blob",
      { kind: "rejected", code: "TOKEN_REJECTED" },
    ],
    [
      "429 with retry-after",
      response(429, { "retry-after": "5" }),
      "blob",
      { kind: "rate_limited", retryAtMs: NOW + 5_000 },
    ],
    [
      "429 with a secondary-limit body",
      response(429, {}, SECONDARY_BODY),
      "tree",
      { kind: "rate_limited", retryAtMs: NOW + 60_000 },
    ],
    [
      "429 with none of them waits a minute",
      response(429),
      "blob",
      { kind: "rate_limited", retryAtMs: NOW + 60_000 },
    ],
    ["401", response(401), "blob", { kind: "rejected", code: "TOKEN_REJECTED" }],
    ["404 on the repository", response(404), "repository", { kind: "rejected", code: "TOKEN_REJECTED" }],
    ["404 on the branch", response(404), "branch", { kind: "rejected", code: "BRANCH_NOT_FOUND" }],
    ["404 on a blob", response(404), "blob", { kind: "unexpected", status: 404 }],
    ["301 redirect", response(301), "repository", { kind: "unexpected", status: 301 }],
    ["502", response(502), "tree", { kind: "unexpected", status: 502 }],
  ])("%s", (_name, res, resource, expected) => {
    expect(classifyGithubResponse(res, resource, NOW)).toEqual(expected);
  });

  it("waits for the later of retry-after and the reset, never earlier", () => {
    const both = response(403, {
      "retry-after": "60",
      "x-ratelimit-remaining": "0",
      "x-ratelimit-reset": String(RESET_SECONDS),
    });
    expect(classifyGithubResponse(both, "blob", NOW)).toEqual({
      kind: "rate_limited",
      retryAtMs: RESET_SECONDS * 1000,
    });
    const date = response(429, { "retry-after": new Date(NOW + 120_000).toUTCString() });
    expect(classifyGithubResponse(date, "blob", NOW)).toEqual({
      kind: "rate_limited",
      retryAtMs: NOW + 120_000,
    });
    const past = response(403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(NOW / 1000 - 5) });
    expect(classifyGithubResponse(past, "blob", NOW)).toEqual({ kind: "rate_limited", retryAtMs: NOW });
  });

  it("treats an unreadable retry-after as a rate limit with the default wait", () => {
    expect(classifyGithubResponse(response(403, { "retry-after": "soon" }), "blob", NOW)).toEqual({
      kind: "rate_limited",
      retryAtMs: NOW + 60_000,
    });
  });
});

describe("throttle before a fetch page", () => {
  const state = (remaining: string, reset = String(RESET_SECONDS)) =>
    readRateLimitState(new Headers({ "x-ratelimit-remaining": remaining, "x-ratelimit-reset": reset }));

  it("sleeps until the reset only below the page size plus the margin", () => {
    expect(throttleBeforeFetch(state("30"), 10, NOW)).toBeNull();
    expect(throttleBeforeFetch(state("29"), 10, NOW)).toBe(RESET_SECONDS * 1000);
    expect(throttleBeforeFetch(state("29", "x"), 10, NOW)).toBe(NOW + 60_000);
    expect(throttleBeforeFetch(readRateLimitState(new Headers()), 10, NOW)).toBeNull();
  });
});

describe("rate-limit wait planner", () => {
  const deadlineAtMs = NOW + 2 * 60 * 60 * 1000;

  it("waits until GitHub's time, and fails at once past the deadline or after 3 waits", () => {
    expect(planRateLimitWait({ retryAtMs: NOW + 30_000, nowMs: NOW, deadlineAtMs, waitsSoFar: 0 })).toEqual({
      kind: "wait",
      untilMs: NOW + 30_000,
      sleepMs: 30_000,
    });
    expect(
      planRateLimitWait({ retryAtMs: deadlineAtMs + 1, nowMs: NOW, deadlineAtMs, waitsSoFar: 0 }),
    ).toEqual({
      kind: "fail",
      code: "RATE_LIMITED",
    });
    expect(
      planRateLimitWait({ retryAtMs: NOW, nowMs: NOW, deadlineAtMs, waitsSoFar: MAX_RATE_LIMIT_WAITS }),
    ).toEqual({
      kind: "fail",
      code: "RATE_LIMITED",
    });
  });

  it("refuses non-finite times", () => {
    expect(() =>
      planRateLimitWait({ retryAtMs: Number.NaN, nowMs: NOW, deadlineAtMs, waitsSoFar: 0 }),
    ).toThrow();
  });

  it("property: across a sync, no wait ends past the deadline or before GitHub's time, and at most 3 run", () => {
    let waits = 0;
    let failures = 0;
    for (let seed = 1; seed <= 3000; seed += 1) {
      const random = seededRandom(seed);
      let nowMs = NOW + random.int(0, 60) * 60_000;
      const deadline = NOW + 2 * 60 * 60 * 1000;
      let waitsSoFar = 0;
      for (let attempt = 0; attempt < 6; attempt += 1) {
        const headers: Record<string, string> = {};
        if (random.chance(0.5)) headers["retry-after"] = String(random.int(0, 3600));
        if (random.chance(0.5)) {
          headers["x-ratelimit-remaining"] = "0";
          headers["x-ratelimit-reset"] = String(Math.floor(nowMs / 1000) + random.int(-60, 3600));
        }
        const body = random.chance(0.5) ? SECONDARY_BODY : "";
        const classified = classifyGithubResponse(
          response(random.pick([403, 429]), headers, body),
          "blob",
          nowMs,
        );
        if (classified.kind !== "rate_limited") continue;
        const plan = planRateLimitWait({
          retryAtMs: classified.retryAtMs,
          nowMs,
          deadlineAtMs: deadline,
          waitsSoFar,
        });
        if (plan.kind === "fail") {
          expect(waitsSoFar >= MAX_RATE_LIMIT_WAITS || classified.retryAtMs > deadline, `seed ${seed}`).toBe(
            true,
          );
          failures += 1;
          break;
        }
        expect(plan.untilMs, `seed ${seed}`).toBeLessThanOrEqual(deadline);
        expect(plan.untilMs).toBeGreaterThanOrEqual(classified.retryAtMs);
        expect(plan.sleepMs).toBe(plan.untilMs - nowMs);
        expect(plan.sleepMs).toBeGreaterThanOrEqual(0);
        waitsSoFar += 1;
        waits += 1;
        expect(waitsSoFar).toBeLessThanOrEqual(MAX_RATE_LIMIT_WAITS);
        nowMs = plan.untilMs;
      }
    }
    expect(waits).toBeGreaterThan(0);
    expect(failures).toBeGreaterThan(0);
  });
});
