// @vitest-environment node
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { cleanDictation } from "@/lib/dictation/clean";
import { pick, seeded, times } from "@/lib/dictation/random-text";
import { correctTitles } from "@/lib/dictation/titles";

import { PHRASES } from "./dataset";
import { hasEntity, score, spoiled, summarise, wer } from "./score";

describe("wer", () => {
  it("is 0 for the same words, however cased or punctuated", () => {
    expect(wer("What does ERR-7702 mean, please?", "what does err-7702 mean please")).toBe(0);
  });
  it("counts a substitution, a deletion and an insertion", () => {
    expect(wer("a b c d", "a x c d")).toBe(0.25);
    expect(wer("a b c d", "a c d")).toBe(0.25);
    expect(wer("a b c d", "a b x c d")).toBe(0.25);
  });
  it("is 1 against nothing, and handles an empty reference", () => {
    expect([wer("a b", ""), wer("", ""), wer("", "a")]).toEqual([1, 0, 1]);
  });
  it("is 0 for any text against itself, and never negative", () => {
    const random = seeded(9);
    const text = () => times(Math.floor(random() * 10), () => pick(random, ["log", "7.3(b)", "ERR-7702", "the", "99.9%"])).join(" ");
    for (let run = 0; run < 300; run += 1) {
      const [a, b] = [text(), text()];
      expect(wer(a, a)).toBe(0);
      expect(wer(a, b)).toBeGreaterThanOrEqual(0);
    }
  });
});

it("spoiled names the words a correction got wrong, and none it put right or left wrong", () => {
  const said = "What's the unscheduled maintenance policy?";
  expect(spoiled(said, said, "What's the scheduled maintenance policy?")).toEqual(["unscheduled"]);
  expect(spoiled("the NDA policy", "the N D A policy", "the NDA policy")).toEqual([]);
  expect(spoiled("the relay log", "the delay log", "the delay log")).toEqual([]);
});

describe("hasEntity", () => {
  it.each([
    ["What's ticket 48213, please?", "48213"],
    ["It came to $12.50.", "$12.50"],
    ["Read clause 6.4(c).", "6.4(c)"],
    ["is err-7702 fixed", "ERR-7702"],
    ["We promise 99.9%.", "99.9%"],
  ])("finds it whole: %s", (text, entity) => expect(hasEntity(text, entity)).toBe(true));
  it.each([
    ["ticket 482130", "48213"],
    ["ticket 148213", "48213"],
    ["it came to $12.505", "$12.50"],
    ["it came to $12.50", "$12"],
    ["ticket 48 213", "48213"],
    ["section 7.35", "7.3"],
    ["section 17.3", "7.3"],
  ])("doesn't find it inside something longer: %s", (text, entity) => expect(hasEntity(text, entity)).toBe(false));
});

describe("the dataset", () => {
  it("has 50 phrases with unique ids", () => {
    expect(PHRASES).toHaveLength(50);
    expect(new Set(PHRASES.map(({ id }) => id)).size).toBe(50);
  });
  it("has each entity whole in its reference, and nothing a voice couldn't read", () => {
    for (const { id, speak, reference, entities } of PHRASES) {
      expect(entities.length, id).toBeGreaterThan(0);
      for (const entity of entities) expect(hasEntity(reference, entity), `${id}: ${entity}`).toBe(true);
      expect(speak, id).not.toMatch(/[\d$#%]/);
    }
  });
  it("comes out right when the model writes down exactly what was said, word for word", () => {
    const { documents } = JSON.parse(readFileSync("content/brightwell/manifest.json", "utf8")) as { documents: { title: string }[] };
    const titles = documents.map(({ title }) => title);
    for (const { id, speak, reference } of PHRASES) {
      expect(correctTitles(cleanDictation(speak), titles), id).toBe(reference);
    }
  });
});

it("summarise averages the word error rate and counts entities, overall and by kind", () => {
  const rows = [
    score({ id: "a", kind: "id", reference: "ticket 1", entities: ["1"] }, "ticket 1"),
    score({ id: "b", kind: "figure", reference: "from $2 to $3", entities: ["$2", "$3"] }, "from $5 to $3"),
  ];
  const { all, byKind } = summarise(rows);
  expect(all).toEqual({ phrases: 2, wer: 0.125, entities: 3, entityExact: 2 / 3 });
  expect(byKind.id).toEqual({ phrases: 1, wer: 0, entities: 1, entityExact: 1 });
});
