// @vitest-environment node
import { describe, expect, it } from "vitest";

import { brightwellSeedDocuments } from "./brightwell-seed";
import { buildBrightwellSeedDocuments } from "./brightwell-seed-build";

describe("Brightwell seed documents", () => {
  it("match content/brightwell exactly (rebuild with npm run build:brightwell-seed)", async () => {
    expect(brightwellSeedDocuments()).toEqual(await buildBrightwellSeedDocuments());
  }, 60_000);

  it("seed every format as text, sheets as one self-describing line per row", () => {
    const seed = brightwellSeedDocuments();
    expect(seed).toHaveLength(91);
    for (const document of seed) {
      expect(document.body.length, document.documentId).toBeGreaterThan(200);
      expect(document.sourcePath).toMatch(/^brightwell\/[a-z]+\/[a-z0-9-]+\.(md|pdf|docx|xlsx|csv|png|jpg)$/);
      expect(document.metadata?.source_path).toBe(document.sourcePath);
    }
    const budget = seed.find((document) => document.documentId === "bw_finance_fy2027_budget");
    expect(budget?.body).toContain("Department: Engineering; FY2026 forecast (USD thousands): 33950;");
    const orgChart = seed.find((document) => document.documentId === "bw_hr_org_chart");
    expect(orgChart?.metadata?.format).toBe("png");
  });
});
