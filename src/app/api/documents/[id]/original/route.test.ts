import { beforeEach, describe, expect, it, vi } from "vitest";

const brainFetch = vi.fn();
vi.mock("@/lib/cf/brain-client", () => ({ brainFetch: (...args: unknown[]) => brainFetch(...args) }));

import { GET } from "./route";

const get = (id: string) => GET(new Request("http://web.test/api/documents/x/original"), { params: Promise.resolve({ id }) });

beforeEach(() => brainFetch.mockReset());

describe("GET /api/documents/:id/original", () => {
  it("hands Brain's stream on unread, as an uncached download, and passes on no other header", async () => {
    const body = new ReadableStream<Uint8Array>();
    brainFetch.mockResolvedValue(
      new Response(body, {
        headers: {
          "content-type": "application/octet-stream",
          "content-disposition": 'attachment; filename="plan.pdf"',
          "content-length": "9",
          "set-cookie": "a=b",
        },
      }),
    );
    const response = await get("upl-1/../x?y");
    expect(brainFetch).toHaveBeenCalledWith("/documents/upl-1%2F..%2Fx%3Fy/original");
    expect(response.body).toBe(body);
    expect(Object.fromEntries(response.headers)).toEqual({
      "content-type": "application/octet-stream",
      "content-disposition": 'attachment; filename="plan.pdf"',
      "content-length": "9",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    });
  });

  it.each([401, 404])("keeps Brain's %i, with no file name", async (status) => {
    brainFetch.mockResolvedValue(Response.json({ code: "X" }, { status }));
    const response = await get("upl-1");
    expect(response.status).toBe(status);
    expect(response.headers.has("content-disposition")).toBe(false);
  });
});
