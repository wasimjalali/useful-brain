// @vitest-environment node
import { expect, it, vi } from "vitest";

const brain = { fetch: vi.fn<BrainService["fetch"]>(async () => new Response("not found", { status: 404 })) };
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: async () => ({ env: { BRAIN: brain } }) }));

import type { BrainService } from "@/lib/cf/service-binding-identity";

import { GET } from "./route";

it("passes Brain the token and nothing else of the request, and Brain's answer back", async () => {
  const response = await GET(
    new Request("https://example.com/api/health/deep", { headers: { authorization: "Bearer t", cookie: "usefulbrain.session=s" } }),
  );
  expect(response.status).toBe(404);
  expect(brain.fetch).toHaveBeenCalledWith("https://brain.internal/health/deep", { headers: { authorization: "Bearer t" } });
});
