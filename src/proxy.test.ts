import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

let vars: Record<string, string> = {};

vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: async () => ({ env: vars }),
}));

function request(host: string) {
  return new NextRequest("http://internal.invalid/chat", { headers: { host } });
}

describe("loopback Host guard", () => {
  beforeEach(() => {
    vars = {};
  });

  it.each(["127.0.0.1:8787", "localhost:3000", "[::1]:8787", "LOCALHOST:8787", "127.0.0.1"])(
    "serves %s in loopback mode",
    async (host) => {
      vars = { LOOPBACK_RUNTIME: "true" };
      const { proxy } = await import("./proxy");
      const response = await proxy(request(host));
      expect(response.status).toBe(200);
      expect(response.headers.get("x-middleware-next")).toBe("1");
    },
  );

  it.each([
    "attacker.example:8787",
    "attacker.example",
    "127.0.0.1.attacker.example:8787",
    "localhost.attacker.example",
    "127.0.0.2:8787",
    "127.0.0.1:99999",
    "[::2]:8787",
    "127.0.0.1:8787@evil.example",
    "",
  ])("rejects %j in loopback mode", async (host) => {
    vars = { LOOPBACK_RUNTIME: "true" };
    const { proxy } = await import("./proxy");
    const response = await proxy(request(host));
    expect(response.status).toBe(403);
    expect(response.headers.get("x-middleware-next")).toBeNull();
  });

  it("leaves session mode alone, whatever the Host", async () => {
    vars = { LOOPBACK_RUNTIME: "false" };
    const { proxy } = await import("./proxy");
    const response = await proxy(request("app.workers.dev"));
    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });
});

describe("framing", () => {
  it("lets no other site frame the page that connects an app, however its path is spelled", async () => {
    vars = {};
    const { proxy } = await import("./proxy");
    for (const path of ["/oauth/authorize?client_id=c", "/oauth/%61uthorize?client_id=c"]) {
      const response = await proxy(new NextRequest(`https://brain.brightwell.example${path}`));
      expect(response.headers.get("x-frame-options"), path).toBe("DENY");
      expect(response.headers.get("content-security-policy"), path).toBe("frame-ancestors 'none'");
    }
    expect((await proxy(new NextRequest("https://brain.brightwell.example/chat"))).headers.has("x-frame-options")).toBe(false);
  });
});

describe("robots.txt", () => {
  const robots = async (env: Record<string, string>) => {
    vars = env;
    const { proxy } = await import("./proxy");
    const response = await proxy(new NextRequest("https://brain.brightwell.example/robots.txt"));
    expect([response.status, response.headers.has("x-middleware-next")]).toEqual([200, false]);
    return response.text();
  };

  it("blocks every crawler on a company's install and lets them into the demo", async () => {
    expect(await robots({})).toBe("User-agent: *\nDisallow: /\n");
    expect(await robots({ DEMO_MODE: "true" })).toContain("Sitemap: https://brain.brightwell.example/sitemap.xml");
  });
});

describe("page isolation, for dictation's threads", () => {
  const headersOf = async (path: string) => {
    vars = {};
    const { proxy } = await import("./proxy");
    const { headers } = await proxy(new NextRequest(`https://brain.brightwell.example${path}`));
    return [headers.get("document-isolation-policy"), headers.get("permissions-policy")];
  };

  it.each(["/chat", "/chat/c1?settings=1", "/library", "/tickets/t1", "/admin", "/admin/sources"])(
    "isolates %s and lets only this site use the microphone there",
    async (path) => {
      expect(await headersOf(path)).toEqual(["isolate-and-credentialless", "microphone=(self)"]);
    },
  );

  // Turnstile's frame on sign-in and invites, the page apps send people to, the public page and the API.
  it.each(["/login", "/login?next=/chat", "/invite/t", "/reset/t", "/open", "/oauth/authorize?client_id=c", "/api/health", "/mcp", "/chatter", "/"])(
    "leaves %s as it was",
    async (path) => {
      expect(await headersOf(path)).toEqual([null, null]);
    },
  );
});

describe("the speech model's files", () => {
  it("come straight from Brain, not through a page or a route handler", async () => {
    const fetch = vi.fn(async () => new Response("bytes", { headers: { etag: '"tag"' } }));
    vars = { BRAIN: { fetch } } as never;
    const { proxy } = await import("./proxy");
    const response = await proxy(new NextRequest("https://brain.brightwell.example/api/dictation/model/encoder.bin"));
    expect(response.headers.has("x-middleware-next")).toBe(false);
    expect([response.status, response.headers.get("etag"), await response.text()]).toEqual([200, '"tag"', "bytes"]);
  });

  // 206 MB through a Worker with 128 MB: a slow browser must hold Brain back, never fill this Worker.
  it("are read from Brain only as fast as the browser takes them", async () => {
    let read = 0;
    const endless = new ReadableStream<Uint8Array>({ pull: (out) => { read += 1; out.enqueue(new Uint8Array(1024)); } });
    vars = { BRAIN: { fetch: async () => new Response(endless) } } as never;
    const { proxy } = await import("./proxy");
    const response = await proxy(new NextRequest("https://brain.brightwell.example/api/dictation/model/encoder.bin"));
    const reader = response.body!.getReader();
    await reader.read();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(read).toBeLessThan(5);
    await reader.cancel();
  });
});

describe("the page's own address", () => {
  // Next hands the page's request headers over as x-middleware-request-*, and drops any that aren't listed.
  async function forwarded(path: string, headers: Record<string, string> = {}, method = "GET") {
    vars = {};
    const { proxy } = await import("./proxy");
    const response = await proxy(new NextRequest(`https://brain.brightwell.example${path}`, { headers, method }));
    const listed = response.headers.get("x-middleware-override-headers")?.split(",") ?? null;
    return { listed, page: response.headers.get("x-middleware-request-x-linked-page"), response };
  }

  it("reaches the page, with the request's own headers kept", async () => {
    const { page, response } = await forwarded("/library?doc=doc-1&utm_source=chatgpt.com", { cookie: "a=b" });
    expect(page).toBe("/library?doc=doc-1");
    expect(response.headers.get("x-middleware-request-cookie")).toBe("a=b");
  });

  it("comes only from the address, never from the caller's header", async () => {
    const spoofed = { "x-linked-page": "/library?doc=doc-2", cookie: "a=b" };
    expect((await forwarded("/chat?doc=doc-1", spoofed)).page).toBe("/chat?doc=doc-1");
    for (const path of ["/", "/login?next=/chat", "/invite/t", "/reset/t", "/open", "/oauth/authorize?client_id=c", "/api/health", "/chatter?doc=doc-1"]) {
      const { listed, page } = await forwarded(path, spoofed);
      expect(page, path).toBeNull();
      expect(listed, path).toEqual(["cookie"]);
    }
  });

  it("stays out of a server action, so signing out never leads the next person to the last one's page", async () => {
    const { listed, page } = await forwarded("/chat/c1", { "x-linked-page": "/chat/c1", "next-action": "a" }, "POST");
    expect(page).toBeNull();
    expect(listed).toEqual(["next-action"]);
  });

  it("reaches a page that is isolated for dictation too, on one response", async () => {
    const { page, response } = await forwarded("/chat?doc=doc-1");
    expect(page).toBe("/chat?doc=doc-1");
    expect(response.headers.get("document-isolation-policy")).toBe("isolate-and-credentialless");
    expect(response.headers.get("permissions-policy")).toBe("microphone=(self)");
  });
});
