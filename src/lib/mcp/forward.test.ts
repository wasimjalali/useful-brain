import { beforeEach, describe, expect, it, vi } from "vitest";

let env: Record<string, unknown> = {};
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: async () => ({ env }) }));

import { DELETE, GET, POST } from "@/app/mcp/route";
import { POST as register } from "@/app/oauth/register/route";
import { POST as token } from "@/app/oauth/token/route";

const brain = vi.fn<(request: Request) => Promise<Response>>();
const limit = vi.fn();
const ORIGIN = "https://brain.brightwell.example";

beforeEach(() => {
  brain.mockReset().mockImplementation(async () => new Response("{}", { status: 401, headers: { "www-authenticate": "Bearer x" } }));
  limit.mockReset().mockResolvedValue({ success: true });
  env = {
    BRAIN: { fetch: brain },
    TURNSTILE_SITE_KEY: "site-key",
    TURNSTILE_SECRET_KEY: "secret-key",
    TURNSTILE_HOSTNAMES: "brain.brightwell.example",
    AUTH_IP_LIMIT: { limit },
    LINK_IP_LIMIT: { limit: async () => ({ success: true }) },
  };
});

const post = (path: string, body: BodyInit, headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}${path}`, { method: "POST", body, headers: { "cf-connecting-ip": "203.0.113.7", ...headers } });

describe("forwarding an app's request to Brain", () => {
  it("sends the token and the body, never a cookie, an address or a query", async () => {
    const response = await POST(
      post("/mcp?access_token=leak", '{"id":1}', {
        authorization: "Bearer t",
        "content-type": "application/json",
        "mcp-protocol-version": "2025-11-25",
        cookie: "usefulbrain.session=s",
        "cf-access-jwt-assertion": "a",
        "x-principal": "p",
      }),
    );
    const [request] = brain.mock.calls[0];
    expect(request.url).toBe("https://brain.internal/mcp");
    expect(Object.fromEntries(request.headers)).toEqual({
      authorization: "Bearer t",
      "content-type": "application/json",
      "mcp-protocol-version": "2025-11-25",
    });
    expect(await request.text()).toBe('{"id":1}');
    // Brain's own answer, its sign-in pointer included.
    expect([response.status, response.headers.get("www-authenticate")]).toEqual([401, "Bearer x"]);
  });

  it("passes the other methods on for Brain to refuse", async () => {
    await GET(new Request(`${ORIGIN}/mcp`));
    await DELETE(new Request(`${ORIGIN}/mcp`, { method: "DELETE" }));
    expect(brain.mock.calls.map(([request]) => request.method)).toEqual(["GET", "DELETE"]);
  });

  it.each([
    ["/mcp", POST, 64],
    ["/oauth/token", token, 16],
    ["/oauth/register", register, 8],
  ] as const)("refuses more than its limit on %s before Brain sees it", async (path, handler, kilobytes) => {
    expect((await handler(post(path, "a".repeat(kilobytes * 1024)))).status).toBe(401);
    expect((await handler(post(path, "a".repeat(kilobytes * 1024 + 1)))).status).toBe(413);
    // No declared length to trust: it counts what arrives.
    const stream = new ReadableStream({
      pull: (controller) => controller.enqueue(new Uint8Array(4096)),
    });
    const streamed = new Request(`${ORIGIN}${path}`, { method: "POST", body: stream, duplex: "half" } as RequestInit);
    expect((await handler(streamed)).status).toBe(413);
    expect(brain).toHaveBeenCalledTimes(1);
  });

  it("limits registering per address, apart from people signing in", async () => {
    await register(post("/oauth/register", "{}"));
    expect(limit).toHaveBeenCalledExactlyOnceWith({ key: "app-register:203.0.113.7" });
    limit.mockResolvedValue({ success: false });
    expect((await register(post("/oauth/register", "{}"))).status).toBe(429);
    expect(brain).toHaveBeenCalledTimes(1);
  });
});
