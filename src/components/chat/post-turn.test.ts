import { afterEach, describe, expect, it, vi } from "vitest";

import { postTurn } from "./post-turn";

const input = { question: "How does leave work?", conversationId: null, requestId: "r-1" };

afterEach(() => vi.unstubAllGlobals());

describe("postTurn", () => {
  it("posts the ask as JSON to /api/turns and returns its result", async () => {
    const result = { ok: false, error: { code: "CANCELLED", message: "Stopped.", retryable: true } };
    const fetchMock = vi.fn(async () => Response.json(result));
    vi.stubGlobal("fetch", fetchMock);
    expect(await postTurn(input)).toEqual(result);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/turns",
      expect.objectContaining({
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
      }),
    );
  });

  it("turns a dropped link or a reply that isn't a result into a retryable failure", async () => {
    for (const reply of [
      () => Promise.reject(new TypeError("offline")),
      async () => new Response("<html>Bad gateway</html>", { status: 502 }),
      async () => Response.json({ ok: true }),
    ]) {
      vi.stubGlobal("fetch", vi.fn(reply));
      expect(await postTurn(input)).toMatchObject({ ok: false, error: { code: "INTERNAL_ERROR", retryable: true } });
    }
  });
});
