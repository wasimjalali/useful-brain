import { beforeEach, describe, expect, it, vi } from "vitest";

import { AppError } from "@/lib/rag/app-errors";

const brainJson = vi.hoisted(() => vi.fn());
vi.mock("@/lib/cf/brain-client", () => ({ brainJson }));

import { POST } from "./route";

const HOST = "brain.brightwell.example";
const send = (headers: Record<string, string>, body = '{"query":"q","accountId":"a","approve":true,"extra":1}') =>
  POST(new Request(`https://${HOST}/api/connected-apps/decision`, { method: "POST", headers: { host: HOST, ...headers }, body }));
const OWN = { "content-type": "application/json", origin: `https://${HOST}` };

beforeEach(() => {
  brainJson.mockReset().mockResolvedValue({ redirectTo: "https://claude.ai/cb?code=c" });
});

describe("POST /api/connected-apps/decision", () => {
  it("passes the page's own answer to Brain", async () => {
    const response = await send(OWN);
    expect(await response.json()).toEqual({ redirectTo: "https://claude.ai/cb?code=c" });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(brainJson).toHaveBeenCalledExactlyOnceWith("/connected-apps/decision", { json: { query: "q", accountId: "a", approve: true } });
  });

  it.each([
    ["another site", { ...OWN, origin: "https://evil.example" }],
    ["a plain form post", { ...OWN, "content-type": "application/x-www-form-urlencoded" }],
    ["no origin at all", { "content-type": "application/json" }],
  ])("refuses %s before Brain hears of it", async (_name, headers) => {
    expect((await send(headers)).status).toBe(403);
    expect(brainJson).not.toHaveBeenCalled();
  });

  it.each([
    ["AUTH_REQUIRED", 401],
    ["FORBIDDEN", 403],
    ["VALIDATION_FAILED", 400],
    ["NOT_FOUND", 404],
    ["INTERNAL_ERROR", 503],
  ] as const)("answers %s as %i", async (code, status) => {
    brainJson.mockRejectedValue(new AppError(code, "no", false));
    const response = await send(OWN);
    expect([response.status, await response.json()]).toEqual([status, { code }]);
  });
});
