import { beforeEach, describe, expect, it, vi } from "vitest";

const brainFetch = vi.fn<(request: Request) => Promise<Response>>();

vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: async () => ({ env: { BRAIN: { fetch: brainFetch }, LOOPBACK_RUNTIME: "false" } }),
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ cookie: "usefulbrain.session=abc; other=1" }) }));

import { PUT } from "./[id]/content/route";
import { DELETE, GET } from "./[id]/route";
import { GET as FIND, POST } from "./route";

const NAME = "Supplier contract.pdf";
const context = (id = "cf-1") => ({ params: Promise.resolve({ id }) });
const request = (method: string, { body, ...headers }: Record<string, string> = {}) =>
  new Request("https://app.example/api/chat-files", {
    method,
    body,
    headers: { host: "app.example", origin: "https://app.example", "content-type": "application/json", cookie: "usefulbrain.session=abc", ...headers },
  });
const bytes = (headers: Record<string, string> = {}) => request("PUT", { body: "hello", "content-length": "5", ...headers });
const sent = () => brainFetch.mock.calls[0]![0];

beforeEach(() => {
  brainFetch.mockReset();
  brainFetch.mockImplementation(async () => new Response("not found", { status: 404, headers: { "x-request-id": "r-1", "set-cookie": "a=b" } }));
});

describe("/api/chat-files", () => {
  it("hands each call to Brain, the name in the body only, and gives its answer back as it is", async () => {
    const json = { requestId: "r", name: NAME, size: 5, conversationId: null };
    const calls: Array<[string, string, () => Promise<Response>]> = [
      ["POST", "/chat-files", () => POST(request("POST", { body: JSON.stringify(json) }))],
      ["PUT", "/chat-files/cf-1/content", () => PUT(bytes(), context())],
      ["GET", "/chat-files/cf-1", () => GET(request("GET"), context())],
      ["GET", "/chat-files?conversationId=c-1%26x", () => FIND(new Request("https://app.example/api/chat-files?conversationId=c-1%26x"))],
      ["DELETE", "/chat-files/cf-1", () => DELETE(request("DELETE"), context())],
    ];
    for (const [method, path, call] of calls) {
      brainFetch.mockClear();
      const response = await call();
      expect([response.status, await response.text()]).toEqual([404, "not found"]);
      expect(Object.fromEntries(response.headers)).toMatchObject({ "cache-control": "no-store", "x-request-id": "r-1" });
      expect(response.headers.get("set-cookie")).toBeNull();
      expect([sent().method, new URL(sent().url).pathname + new URL(sent().url).search]).toEqual([method, path]);
      expect(sent().headers.get("cookie")).toBe("usefulbrain.session=abc");
      expect(JSON.stringify([sent().url, ...sent().headers])).not.toContain("Supplier");
      if (method === "POST") expect(await sent().json()).toEqual(json);
      if (method === "PUT") expect(await sent().text()).toBe("hello");
    }
  });

  it("refuses another site, a bad id and a file over 10 MB without asking Brain", async () => {
    const other = { origin: "https://evil.example" };
    expect((await POST(request("POST", { body: "{}", ...other }))).status).toBe(403);
    expect((await PUT(bytes(other), context())).status).toBe(403);
    expect((await DELETE(request("DELETE", other), context())).status).toBe(403);
    for (const call of [GET(request("GET"), context("../x")), PUT(bytes(), context("../x"))]) {
      expect((await call).status).toBe(404);
    }
    expect((await PUT(bytes({ "content-length": String(10 * 1024 * 1024 + 1) }), context())).status).toBe(400);
    expect(brainFetch).not.toHaveBeenCalled();
  });
});
