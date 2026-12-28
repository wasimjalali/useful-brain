import { beforeEach, describe, expect, it, vi } from "vitest";

import { AppError } from "@/lib/rag/app-errors";

const brainFetch = vi.fn();
vi.mock("@/lib/cf/brain-client", () => ({ brainFetch: (...args: unknown[]) => brainFetch(...args) }));

import { GET } from "./route";

const get = (q: string | null) =>
  GET(new Request(`http://web.test/api/search${q === null ? "" : `?q=${encodeURIComponent(q)}`}`));

beforeEach(() => brainFetch.mockReset());

describe("GET /api/search", () => {
  it("forwards the trimmed query to Brain's /search through brainFetch and passes the answer through uncached", async () => {
    brainFetch.mockResolvedValue(
      new Response(JSON.stringify({ chats: [], documents: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    const response = await get("  leave & pay  ");
    expect(brainFetch).toHaveBeenCalledWith("/search?q=leave%20%26%20pay");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(await response.json()).toEqual({ chats: [], documents: [] });
  });

  it("passes on a search for the exact words", async () => {
    brainFetch.mockResolvedValue(new Response("{}"));
    await GET(new Request("http://web.test/api/search?q=expence&exact=1"));
    expect(brainFetch).toHaveBeenCalledWith("/search?q=expence&exact=1");
  });

  it("refuses a missing, too-short or too-long query without calling Brain", async () => {
    for (const q of [null, "", " a ", "x".repeat(201)]) {
      const response = await get(q);
      expect(response.status, String(q)).toBe(400);
      expect((await response.json()).code).toBe("VALIDATION_FAILED");
    }
    expect(brainFetch).not.toHaveBeenCalled();
  });

  it("keeps Brain's identity failures as they are", async () => {
    brainFetch.mockResolvedValue(
      new Response(JSON.stringify({ code: "AUTH_REQUIRED" }), {
        status: 401,
        headers: { "content-type": "application/json" },
      }),
    );
    const response = await get("leave");
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect((await response.json()).code).toBe("AUTH_REQUIRED");
  });

  it("answers 503 when the worker has no Brain binding, and rethrows anything else", async () => {
    brainFetch.mockRejectedValueOnce(new AppError("INTERNAL_ERROR", "Brain is not bound to this web worker.", true));
    const response = await get("leave");
    expect(response.status).toBe(503);
    expect((await response.json()).code).toBe("UNAVAILABLE");
    brainFetch.mockRejectedValueOnce(new TypeError("boom"));
    await expect(get("leave")).rejects.toThrow("boom");
  });
});
