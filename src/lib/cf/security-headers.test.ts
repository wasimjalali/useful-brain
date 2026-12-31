import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { withSecurityHeaders } from "./security-headers";

async function answered(response: Response): Promise<Response> {
  return withSecurityHeaders({ fetch: async () => response }).fetch(new Request("https://brain.brightwell.example/"), {}, {});
}

describe("the web Worker's security headers", () => {
  it.each([
    ["a page", new Response("<p>", { headers: { "content-type": "text/html" } })],
    ["an API answer", Response.json({ ok: true })],
    ["a download", new Response("bytes", { headers: { "content-disposition": "attachment" } })],
    ["an error", new Response("Forbidden", { status: 403 })],
    // Both of these come with headers that can't be changed in place.
    ["a redirect", Response.redirect("https://brain.brightwell.example/login", 307)],
    ["an empty answer", new Response(null, { status: 304 })],
  ])("go on %s, which is otherwise as it was", async (_kind, response) => {
    const before = [...response.headers];
    const sent = await answered(response);
    expect(sent.status).toBe(response.status);
    expect(sent.headers.get("x-content-type-options")).toBe("nosniff");
    expect(sent.headers.get("content-security-policy")).toBe("frame-ancestors 'none'");
    for (const [name, value] of before) {
      expect(sent.headers.get(name), name).toBe(value);
    }
  });

  it.each([
    ["script-src 'none'; frame-src 'none'; sandbox;", "script-src 'none'; frame-src 'none'; sandbox; frame-ancestors 'none'"],
    ["frame-ancestors 'none'", "frame-ancestors 'none'"],
  ])("keep one policy when the answer has %j", async (own, sent) => {
    const response = await answered(new Response("x", { headers: { "content-security-policy": own } }));
    expect(response.headers.get("content-security-policy")).toBe(sent);
  });

  it("are on the Worker that's deployed, in every environment", () => {
    const config = JSON.parse(readFileSync("wrangler.jsonc", "utf8")) as { main: string; env: Record<string, { main?: string }> };
    expect(config.main).toBe("worker.js");
    expect(Object.values(config.env).filter((env) => env.main)).toEqual([]);
    expect(readFileSync("worker.js", "utf8")).toContain("export default withSecurityHeaders(openNext);");
  });

  it("include nosniff on static files, which no Worker answers", () => {
    expect(readFileSync("public/_headers", "utf8")).toMatch(/^\/\*\n {2}X-Content-Type-Options: nosniff$/m);
  });
});
