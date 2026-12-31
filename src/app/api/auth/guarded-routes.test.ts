import { beforeEach, describe, expect, it, vi } from "vitest";

const brainFetch = vi.fn();
vi.mock("@/lib/cf/brain-client", () => ({ brainFetch: (...args: unknown[]) => brainFetch(...args) }));

let env: Record<string, unknown> = {};
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: async () => ({ env }) }));

import { POST as acceptInvite } from "./invite/route";
import { POST as signIn } from "./login/route";
import { POST as resetPassword } from "./reset/route";

const HOST = "brain-staging.usefulbuild.com";
const siteverify = vi.fn();

function guardedEnv() {
  return {
    TURNSTILE_SITE_KEY: "site-key",
    TURNSTILE_SECRET_KEY: "secret-key",
    TURNSTILE_HOSTNAMES: HOST,
    AUTH_IP_LIMIT: { limit: async () => ({ success: true }) },
    LINK_IP_LIMIT: { limit: async () => ({ success: true }) },
  };
}

function post(path: string, body: Record<string, unknown>): Request {
  return new Request(`https://${HOST}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.7" },
    body: JSON.stringify(body),
  });
}

const surfaces = [
  { name: "sign-in", path: "/api/auth/login", action: "login", handler: signIn, brainPath: "/auth/login", body: { email: "a@b.co", password: "pw" } },
  {
    name: "invite accept",
    path: "/api/auth/invite",
    action: "invite",
    handler: acceptInvite,
    brainPath: "/auth/invite/accept",
    body: { token: "t", name: "Ana", password: "a-long-password" },
  },
  {
    name: "password reset",
    path: "/api/auth/reset",
    action: "reset",
    handler: resetPassword,
    brainPath: "/auth/reset/accept",
    body: { token: "t", password: "a-long-password" },
  },
] as const;

beforeEach(() => {
  brainFetch.mockReset();
  siteverify.mockReset();
  vi.stubGlobal("fetch", siteverify);
  env = guardedEnv();
});

it("signs nobody in on a reset, and refuses a bot check made for another form", async () => {
  siteverify.mockImplementation(async () => Response.json({ success: true, action: "reset", hostname: HOST }));
  brainFetch.mockResolvedValue(Response.json({ ok: true }));
  const request = () => post("/api/auth/reset", { token: "t", password: "a-long-password", turnstileToken: "tok" });
  const response = await resetPassword(request());
  expect(response.status).toBe(200);
  expect(response.headers.get("set-cookie")).toBeNull();
  siteverify.mockImplementation(async () => Response.json({ success: true, action: "invite", hostname: HOST }));
  expect((await resetPassword(request())).status).toBe(403);
});

describe.each(surfaces)("$name route", ({ path, action, handler, brainPath, body }) => {
  it("refuses a request without a Turnstile token and never calls Brain", async () => {
    const response = await handler(post(path, body));
    expect(response.status).toBe(403);
    expect(brainFetch).not.toHaveBeenCalled();
  });

  it("forwards a verified request to Brain without the token", async () => {
    siteverify.mockResolvedValue(new Response(JSON.stringify({ success: true, action, hostname: HOST })));
    brainFetch.mockResolvedValue(new Response(JSON.stringify({ user: { id: "p-1" }, sessionToken: "s".repeat(64) })));
    const response = await handler(post(path, { ...body, turnstileToken: "tok" }));
    expect(response.ok).toBe(true);
    expect(brainFetch).toHaveBeenCalledWith(brainPath, { method: "POST", json: body });
    expect(response.headers.get("set-cookie")).toContain("usefulbrain.session=");
  });

  it("passes through to Brain with no guard configured (local dev)", async () => {
    env = {};
    brainFetch.mockResolvedValue(new Response(JSON.stringify({ user: null }), { status: 401 }));
    await handler(post(path, body));
    expect(siteverify).not.toHaveBeenCalled();
    expect(brainFetch).toHaveBeenCalledWith(brainPath, { method: "POST", json: body });
  });
});
