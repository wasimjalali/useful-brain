import { describe, expect, it, vi } from "vitest";

import {
  guardSignIn,
  NOT_VERIFIED_MESSAGE,
  RATE_LIMITED_MESSAGE,
  readGuardedSignIn,
  turnstileSiteKey,
  VERIFY_UNAVAILABLE_MESSAGE,
  type SignInGuardEnv,
} from "./sign-in-guard";

const HOST = "brain-staging.usefulbuild.com";

function limiter(success = true) {
  return { limit: vi.fn(async () => ({ success })) };
}

function configured(overrides: Partial<SignInGuardEnv> = {}): SignInGuardEnv {
  return {
    TURNSTILE_SITE_KEY: "site-key",
    TURNSTILE_SECRET_KEY: "secret-key",
    TURNSTILE_HOSTNAMES: HOST,
    AUTH_IP_LIMIT: limiter(),
    LINK_IP_LIMIT: limiter(),
    ...overrides,
  };
}

function siteverify(body: unknown, status = 200) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch & {
    mock: { calls: Array<[string, RequestInit]> };
  };
}

function request(ip = "203.0.113.7"): Request {
  return new Request(`https://${HOST}/api/auth/login`, { method: "POST", headers: { "cf-connecting-ip": ip } });
}

async function refusal(response: Response | null): Promise<{ status: number; message: string } | null> {
  if (!response) {
    return null;
  }
  const body = (await response.json()) as { message: string };
  return { status: response.status, message: body.message };
}

describe("sign-in guard configuration", () => {
  it("is off with nothing configured, so local dev and tests sign in without it", async () => {
    expect(turnstileSiteKey({})).toBeNull();
    const fetchImpl = siteverify({ success: false });
    expect(await guardSignIn({ request: request(), env: {}, action: "login", token: undefined, fetchImpl })).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    ["TURNSTILE_SITE_KEY", { TURNSTILE_SITE_KEY: "" }],
    ["TURNSTILE_SECRET_KEY", { TURNSTILE_SECRET_KEY: undefined }],
    ["TURNSTILE_HOSTNAMES", { TURNSTILE_HOSTNAMES: " , " }],
    ["AUTH_IP_LIMIT", { AUTH_IP_LIMIT: undefined }],
    ["LINK_IP_LIMIT", { LINK_IP_LIMIT: undefined }],
  ])("fails closed when only %s is missing", async (name, override) => {
    const env = configured(override as Partial<SignInGuardEnv>);
    expect(() => turnstileSiteKey(env)).toThrow(name);
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(
      await refusal(await guardSignIn({ request: request(), env, action: "login", token: "t", fetchImpl: siteverify({}) })),
    ).toEqual({ status: 503, message: VERIFY_UNAVAILABLE_MESSAGE });
    errorLog.mockRestore();
  });

  it("gives the sign-in pages the site key when fully configured", () => {
    expect(turnstileSiteKey(configured())).toBe("site-key");
  });
});

describe("guardSignIn", () => {
  const passing = { success: true, action: "login", hostname: HOST };

  it("lets a verified request through and sends the secret, token and client IP to Siteverify", async () => {
    const fetchImpl = siteverify(passing);
    expect(await guardSignIn({ request: request(), env: configured(), action: "login", token: "tok", fetchImpl })).toBeNull();
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify");
    expect(Object.fromEntries(new URLSearchParams(init.body as URLSearchParams))).toEqual({
      secret: "secret-key",
      response: "tok",
      remoteip: "203.0.113.7",
    });
  });

  it("rate limits per client IP before calling Siteverify", async () => {
    const limit = limiter(false);
    const fetchImpl = siteverify(passing);
    const env = configured({ AUTH_IP_LIMIT: limit });
    expect(await refusal(await guardSignIn({ request: request("198.51.100.9"), env, action: "login", token: "tok", fetchImpl }))).toEqual({
      status: 429,
      message: RATE_LIMITED_MESSAGE,
    });
    expect(limit.limit).toHaveBeenCalledWith({ key: "auth:198.51.100.9" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each(["invite", "reset"] as const)("counts using an %s link apart from passwords, so neither uses up the other", async (action) => {
    const env = configured({ AUTH_IP_LIMIT: limiter(false) });
    const fetchImpl = siteverify({ ...passing, action });
    expect(await guardSignIn({ request: request("198.51.100.9"), env, action, token: "tok", fetchImpl })).toBeNull();
    expect(env.LINK_IP_LIMIT!.limit).toHaveBeenCalledWith({ key: "link:198.51.100.9" });
    const full = configured({ LINK_IP_LIMIT: limiter(false) });
    expect((await refusal(await guardSignIn({ request: request(), env: full, action, token: "tok", fetchImpl })))?.status).toBe(429);
    expect(await guardSignIn({ request: request(), env: full, action: "login", token: "tok", fetchImpl: siteverify(passing) })).toBeNull();
  });

  it.each([
    ["no token", undefined],
    ["an empty token", ""],
    ["a non-string token", 42],
    ["an oversized token", "x".repeat(2049)],
  ])("refuses %s without calling Siteverify", async (_label, token) => {
    const fetchImpl = siteverify(passing);
    expect(await refusal(await guardSignIn({ request: request(), env: configured(), action: "login", token, fetchImpl }))).toEqual({
      status: 403,
      message: NOT_VERIFIED_MESSAGE,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    ["a failed check", { success: false, "error-codes": ["invalid-input-response"] }],
    ["a replayed token", { success: false, "error-codes": ["timeout-or-duplicate"] }],
    ["another surface's token", { success: true, action: "invite", hostname: HOST }],
    ["a token minted on another host", { success: true, action: "login", hostname: "localhost" }],
    ["a result with no hostname", { success: true, action: "login" }],
  ])("refuses %s", async (_label, body) => {
    expect(
      await refusal(await guardSignIn({ request: request(), env: configured(), action: "login", token: "tok", fetchImpl: siteverify(body) })),
    ).toEqual({ status: 403, message: NOT_VERIFIED_MESSAGE });
  });

  it.each([
    ["Siteverify is unreachable", vi.fn(async () => Promise.reject(new Error("network down")))],
    ["Siteverify answers 500", vi.fn(async () => new Response("oops", { status: 500 }))],
    ["Siteverify answers non-JSON", vi.fn(async () => new Response("<html>", { status: 200 }))],
  ])("fails closed when %s", async (_label, fetchImpl) => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(
      await refusal(
        await guardSignIn({ request: request(), env: configured(), action: "login", token: "tok", fetchImpl: fetchImpl as unknown as typeof fetch }),
      ),
    ).toEqual({ status: 503, message: VERIFY_UNAVAILABLE_MESSAGE });
    errorLog.mockRestore();
  });
});

describe("readGuardedSignIn", () => {
  it("strips the Turnstile token from the body it hands to Brain", async () => {
    const req = new Request(`https://${HOST}/api/auth/invite`, {
      method: "POST",
      headers: { "cf-connecting-ip": "203.0.113.7" },
      body: JSON.stringify({ token: "invite-token", name: "Ana", password: "a-long-password", turnstileToken: "tok" }),
    });
    const result = await readGuardedSignIn({
      request: req,
      env: configured(),
      action: "invite",
      fetchImpl: siteverify({ success: true, action: "invite", hostname: HOST }),
    });
    expect(result).toEqual({ payload: { token: "invite-token", name: "Ana", password: "a-long-password" } });
  });

  it("refuses a body without a Turnstile token when the guard is on", async () => {
    const req = new Request(`https://${HOST}/api/auth/login`, { method: "POST", body: "not json" });
    const result = await readGuardedSignIn({ request: req, env: configured(), action: "login", fetchImpl: siteverify({}) });
    expect("refusal" in result && result.refusal.status).toBe(403);
  });
});
