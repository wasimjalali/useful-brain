import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import nextConfig from "./next.config";

describe("Next.js local development origins", () => {
  it("allows the 127.0.0.1 handoff URL to load the interactive client", () => {
    expect(nextConfig.allowedDevOrigins).toContain("127.0.0.1");
  });
});

describe("pages the browser keeps", () => {
  it("keeps a visited page for a minute, and its route's shape for as long as the longest page (a chat)", () => {
    const { dynamic, static: shape } = nextConfig.experimental!.staleTimes!;
    expect(dynamic).toBe(60);
    const chat = readFileSync("src/app/(app)/chat/[id]/page.tsx", "utf8").match(/unstable_dynamicStaleTime = (\d+)/);
    expect(shape).toBeGreaterThanOrEqual(Number(chat![1]));
  });
});
