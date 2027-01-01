import { describe, expect, it } from "vitest";

import { contentDigest, generationNamespace, vectorIdForChunk } from "./digests";

describe("stable IDs and content digests", () => {
  it("maps a chunk id to a 40-hex Vectorize id under the 64-byte cap", async () => {
    const vectorId = await vectorIdForChunk("refund__germany__000");
    expect(vectorId).toMatch(/^[a-f0-9]{40}$/);
    expect(new TextEncoder().encode(vectorId).byteLength).toBeLessThanOrEqual(64);
    expect(await vectorIdForChunk("refund__germany__000")).toBe(vectorId);
    expect(await vectorIdForChunk("refund__germany__001")).not.toBe(vectorId);
  });

  it("hashes chunk text and generation ids to fixed-width values", async () => {
    expect(await contentDigest("RF-75")).toMatch(/^[a-f0-9]{64}$/);
    expect(await contentDigest("RF-75")).not.toBe(await contentDigest("RF-76"));
    expect(await generationNamespace("gen-1")).toHaveLength(32);
  });
});
