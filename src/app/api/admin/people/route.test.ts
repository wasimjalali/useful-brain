import { describe, expect, it, vi } from "vitest";

const brainFetch = vi.fn();
vi.mock("@/lib/cf/brain-client", () => ({ brainFetch: (...args: unknown[]) => brainFetch(...args) }));

import { GET } from "./route";

describe("people page route", () => {
  it("passes only the search and offset to Brain, and Brain's refusal back", async () => {
    brainFetch.mockResolvedValue(Response.json({ code: "FORBIDDEN" }, { status: 403 }));
    const response = await GET(new Request("https://app.test/api/admin/people?q=a%26b&offset=50&extra=1"));
    expect(brainFetch).toHaveBeenCalledWith("/admin/people?q=a%26b&offset=50");
    expect(response.status).toBe(403);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});
