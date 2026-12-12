import { beforeEach, describe, expect, it, vi } from "vitest";

const getCloudflareContext = vi.fn();
const forwardIdentityToBrain = vi.fn();

vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: (...args: unknown[]) => getCloudflareContext(...args),
}));

vi.mock("@/lib/cf/service-binding-identity", () => ({
  forwardIdentityToBrain: (...args: unknown[]) => forwardIdentityToBrain(...args),
}));

import { GET } from "./route";

const params = { params: Promise.resolve({ requestId: "req-1" }) };

describe("GET /api/turns/[requestId]/events", () => {
  beforeEach(() => {
    getCloudflareContext.mockReset();
    forwardIdentityToBrain.mockReset();
    getCloudflareContext.mockResolvedValue({ env: { BRAIN: { fetch: vi.fn() } } });
  });

  it("streams Brain's events through with the caller's identity, never cached", async () => {
    const stream = "id: 1\nevent: turn\ndata: {}\n\n";
    forwardIdentityToBrain.mockResolvedValue(
      new Response(stream, { status: 200, headers: { "content-type": "text/event-stream; charset=utf-8" } }),
    );
    const incoming = new Request("http://web.test/api/turns/req-1/events?after=3");
    const response = await GET(incoming, params);
    const [, original, path] = forwardIdentityToBrain.mock.calls[0] as [unknown, Request, string];
    expect(original).toBe(incoming);
    expect(path).toBe("/turns/req-1/events?after=3");
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toBe(stream);
  });

  it("refuses a seq that isn't a small whole number without calling Brain", async () => {
    for (const after of ["-1", "1.5", "abc", "10000"]) {
      const response = await GET(new Request(`http://web.test/api/turns/req-1/events?after=${after}`), params);
      expect(response.status).toBe(400);
    }
    expect(forwardIdentityToBrain).not.toHaveBeenCalled();
  });

  it("says Brain is unavailable when it isn't bound", async () => {
    getCloudflareContext.mockResolvedValue({ env: {} });
    expect((await GET(new Request("http://web.test/api/turns/req-1/events"), params)).status).toBe(503);
  });
});
