import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { openRouterAccountProblems } from "./openrouter-account";

const KEY = "test-key-that-must-never-show";
const NOW = Date.parse("2027-01-01T00:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

/** What `/key` answers for a key with no limits and no end. */
const PLAIN = { limit: null, limit_remaining: null, effective_budget: null, expires_at: null };

function openRouter(key: Response | Record<string, unknown>, credits: Response | Record<string, unknown> = new Response(null, { status: 403 })) {
  const answer = (value: Response | Record<string, unknown>) => (value instanceof Response ? value : Response.json({ data: value }));
  return vi.fn(async (url: string | URL | Request) => answer(String(url).endsWith("/key") ? key : credits)) as unknown as typeof fetch;
}

const problems = (fetcher: typeof fetch) => openRouterAccountProblems({ apiKey: KEY, now: NOW, fetch: fetcher });

describe("openRouterAccountProblems", () => {
  let logged: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    logged = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("finds nothing wrong with a key that works and has no limits", async () => {
    expect(await problems(openRouter(PLAIN))).toEqual([]);
    expect(logged).not.toHaveBeenCalled();
  });

  it("says when OpenRouter refuses the key", async () => {
    expect(await problems(openRouter(new Response("{}", { status: 401 }), new Response("{}", { status: 401 })))).toEqual(["OPENROUTER_KEY_REFUSED"]);
  });

  it.each([
    [13 * DAY, ["OPENROUTER_KEY_ENDING"]],
    [15 * DAY, []],
  ])("warns two weeks before the key ends (%d ms left)", async (left, expected) => {
    expect(await problems(openRouter({ ...PLAIN, expires_at: new Date(NOW + left).toISOString() }))).toEqual(expected);
  });

  it.each([
    ["the key's own limit", { limit: 20, limit_remaining: 1.9 }, undefined, ["OPENROUTER_CREDITS_LOW"]],
    ["the key's own limit, with enough left", { limit: 20, limit_remaining: 2.1 }, undefined, []],
    ["the key's own limit, spent", { limit: 20, limit_remaining: 0 }, undefined, ["OPENROUTER_CREDITS_USED_UP"]],
    ["the guardrail's limit", { effective_budget: { limit_usd: 100, remaining_usd: 4 } }, undefined, ["OPENROUTER_CREDITS_LOW"]],
    ["the balance", {}, { total_credits: 30, total_usage: 26 }, ["OPENROUTER_CREDITS_LOW"]],
    ["the balance, spent", { limit: 20, limit_remaining: 1 }, { total_credits: 30, total_usage: 30.2 }, ["OPENROUTER_CREDITS_USED_UP"]],
    ["the balance of an account that never bought credits", {}, { total_credits: 0, total_usage: 0 }, []],
  ])("reads %s", async (_name, key, credits, expected) => {
    expect(await problems(openRouter({ ...PLAIN, ...key }, credits))).toEqual(expected);
  });

  it.each([
    ["an error", openRouter(new Response("oops", { status: 500 }))],
    ["no answer", vi.fn(async () => Promise.reject(new TypeError(`bad header Bearer ${KEY}`))) as unknown as typeof fetch],
    ["a broken answer", openRouter(new Response("<html>", { status: 200 }))],
  ])("reports nothing after %s, and logs no word of it", async (_name, fetcher) => {
    expect(await problems(fetcher)).toEqual([]);
    expect(logged).toHaveBeenCalledOnce();
    expect(JSON.stringify(logged.mock.calls)).toContain("openrouter_account_check_failed");
    expect(JSON.stringify(logged.mock.calls)).not.toContain(KEY);
  });
});
