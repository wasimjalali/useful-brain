import { beforeEach, describe, expect, it, vi } from "vitest";

import { AppError } from "@/lib/rag/app-errors";

const brainFetch = vi.fn();
vi.mock("@/lib/cf/brain-client", () => ({ brainFetch: (...args: unknown[]) => brainFetch(...args) }));

import { GET } from "./route";

beforeEach(() => brainFetch.mockReset());

describe("GET /api/library/titles", () => {
  it("answers the ids and titles of the caller's own Library list and nothing else about the documents, uncached", async () => {
    brainFetch.mockResolvedValue(
      Response.json({ documents: [{ id: "d1", title: "Travel Policy", department: "finance", readers: {}, headings: ["Meals"] }] }),
    );
    const response = await GET();
    expect(brainFetch).toHaveBeenCalledExactlyOnceWith("/library");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      documents: [{ id: "d1", title: "Travel Policy" }],
      // What a tab opened before the last deploy still reads.
      titles: ["Travel Policy"],
    });
  });

  it("keeps Brain's refusals as they are", async () => {
    brainFetch.mockResolvedValue(Response.json({ code: "AUTH_REQUIRED" }, { status: 401 }));
    const response = await GET();
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ code: "AUTH_REQUIRED" });
  });

  it("answers 503 when the worker has no Brain binding, and rethrows anything else", async () => {
    brainFetch.mockRejectedValueOnce(new AppError("INTERNAL_ERROR", "Brain is not bound to this web worker.", true));
    expect((await GET()).status).toBe(503);
    brainFetch.mockRejectedValueOnce(new TypeError("network"));
    await expect(GET()).rejects.toThrow("network");
  });
});
