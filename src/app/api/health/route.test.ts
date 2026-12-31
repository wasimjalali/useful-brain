import { beforeEach, describe, expect, it, vi } from "vitest";

const env: Record<string, unknown> = {};
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: async () => ({ env }) }));

import { GET } from "./route";

const brainAnswering = (response: Response) => ({ fetch: vi.fn(async () => response) });

beforeEach(() => {
  for (const key of Object.keys(env)) delete env[key];
});

describe("GET /api/health", () => {
  it("says which commit each Worker runs, and nothing else", async () => {
    env.BRAIN = brainAnswering(new Response("ok", { headers: { "x-useful-brain-version": "aaaaaaaaaaaa" } }));
    env.CF_VERSION_METADATA = { id: "an-id", tag: "bbbbbbbbbbbb", timestamp: "2026-12-31T00:00:00Z" };
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ version: "bbbbbbbbbbbb", brain: "aaaaaaaaaaaa" });
  });

  it("stays healthy beside a Brain rolled back to before it sent its version", async () => {
    env.BRAIN = brainAnswering(new Response("ok"));
    const response = await GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ version: "", brain: "" });
  });

  it("fails when Brain does, or isn't bound", async () => {
    expect((await GET()).status).toBe(503);
    env.BRAIN = brainAnswering(Response.json({ code: "INTERNAL_ERROR" }, { status: 500 }));
    expect((await GET()).status).toBe(500);
  });
});
