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
