import { describe, expect, it } from "vitest";

import { seededRandom, type SeededRandom } from "@/test/seeded-random";

import { holdsSampleCompany } from "./sample-company";
import {
  DEFAULT_WORKSPACE_BRANDING,
  SAMPLE_WORKSPACE_BRANDING,
  parseWorkspaceBranding,
  WORKSPACE_NAME_MAX,
} from "./workspace-branding";

const RUNS = 400;

// Letters from several scripts, an emoji outside the BMP, spaces and the hidden characters a name must refuse.
const VISIBLE = ["a", "Z", "7", "-", "&", ".", "é", "ß", "東", "Ж", "🧠", " "];
const HIDDEN = ["\u0000", "\u0007", "\n", "\t", "\u007f", "\u200b", "\u202e", "\u2028", "\u2029", "\ufeff"];
const EDGE_SPACE = [" ", "  ", "\u00a0", "\u3000"];

function randomName(random: SeededRandom) {
  const length = random.int(0, WORKSPACE_NAME_MAX + 6);
  const hidden = random.chance(0.2);
  const chars = Array.from({ length }, () => random.pick(VISIBLE));
  if (hidden && length > 0) {
    chars[random.int(0, length - 1)] = random.pick(HIDDEN);
  }
  const pad = random.chance(0.3) ? random.pick(EDGE_SPACE) : "";
  return `${pad}${chars.join("")}${pad}`;
}

/** The rule, written out plainly: what the parser must agree with. */
function expected(raw: string): string | null {
  const value = raw.trim();
  const length = [...value].length;
  if (length < 1 || length > WORKSPACE_NAME_MAX) return null;
  if (HIDDEN.some((char) => value.includes(char))) return null;
  return value;
}

describe("parseWorkspaceBranding", () => {
  it("names no company by default, and ours only where our made-up company is", () => {
    expect(DEFAULT_WORKSPACE_BRANDING).toEqual({ companyName: null, productName: "Useful Brain", sample: false });
    expect(SAMPLE_WORKSPACE_BRANDING).toEqual({ companyName: "Brightwell", productName: "Useful Brain", sample: true });
    expect([undefined, "", "production", "development", "staging"].filter((RUNTIME_ENV) => holdsSampleCompany({ RUNTIME_ENV }))).toEqual([
      "development",
      "staging",
    ]);
  });

  it("accepts a name exactly when it is 1 to 60 visible characters after trimming, and stores it trimmed", () => {
    for (let seed = 1; seed <= RUNS; seed += 1) {
      const random = seededRandom(seed);
      const companyName = randomName(random);
      const productName = random.chance(0.5) ? "Useful Brain" : randomName(random);
      const result = parseWorkspaceBranding({ companyName, productName });
      const company = expected(companyName);
      const product = expected(productName);
      if (company !== null && product !== null) {
        expect(result, `seed ${seed}`).toEqual({ ok: true, value: { companyName: company, productName: product } });
      } else {
        expect(result.ok, `seed ${seed}`).toBe(false);
        if (!result.ok) {
          expect(result.field, `seed ${seed}`).toBe(company === null ? "companyName" : "productName");
        }
      }
    }
  });

  it("parsing its own output changes nothing", () => {
    for (let seed = 1; seed <= RUNS; seed += 1) {
      const random = seededRandom(seed);
      const first = parseWorkspaceBranding({ companyName: randomName(random), productName: randomName(random) });
      if (first.ok) {
        expect(parseWorkspaceBranding(first.value), `seed ${seed}`).toEqual(first);
      }
    }
  });

  it("counts characters, not UTF-16 units: 60 emoji pass, 61 don't", () => {
    expect(parseWorkspaceBranding({ companyName: "🧠".repeat(60), productName: "B" }).ok).toBe(true);
    expect(parseWorkspaceBranding({ companyName: "🧠".repeat(61), productName: "B" })).toEqual({
      ok: false,
      field: "companyName",
      message: "Company name can be at most 60 characters.",
    });
  });

  it.each([
    ["not an object", "Brightwell"],
    ["null", null],
    ["an array", ["Brightwell", "Useful Brain"]],
    ["a missing field", { companyName: "Brightwell" }],
    ["an extra field", { companyName: "Brightwell", productName: "Useful Brain", updatedBy: "p_1" }],
  ])("refuses %s as a whole request", (_label, body) => {
    expect(parseWorkspaceBranding(body)).toEqual({ ok: false, field: null, message: "The request is invalid." });
  });

  it("names the field and says why", () => {
    expect(parseWorkspaceBranding({ companyName: "   ", productName: "Useful Brain" })).toEqual({
      ok: false,
      field: "companyName",
      message: "Company name is required.",
    });
    expect(parseWorkspaceBranding({ companyName: "Acme", productName: 7 })).toEqual({
      ok: false,
      field: "productName",
      message: "Product name is required.",
    });
    expect(parseWorkspaceBranding({ companyName: "Acme", productName: "Brain\u202e" })).toEqual({
      ok: false,
      field: "productName",
      message: "Product name can't contain hidden or control characters.",
    });
  });
});
