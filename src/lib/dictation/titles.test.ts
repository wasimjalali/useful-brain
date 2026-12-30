// @vitest-environment node
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { pick, seeded, times } from "./random-text";
import { correctTitles, titleNames } from "./titles";

const { documents } = JSON.parse(readFileSync("content/brightwell/manifest.json", "utf8")) as {
  documents: { title: string }[];
};
const TITLES = documents.map(({ title }) => title);
const correct = (text: string) => correctTitles(text, TITLES);

describe("title correction", () => {
  it.each([
    ["What's in the subprocesser register?", "What's in the subprocessor register?"],
    ["Open the Subprocesser Register.", "Open the Subprocessor Register."],
    ["Who runs Brightwel?", "Who runs Brightwell?"],
    ["What is Brightwel's refund window?", "What is Brightwell's refund window?"],
    ["the lantirn portal administration guide", "the lantern portal administration guide"],
    ["Read the N D A policy", "Read the NDA policy"],
    ["Read the N.D.A. policy", "Read the NDA. policy"],
    ["what's the s l a", "what's the SLA"],
    ["the support SLE policy", "the support SLA policy"],
    ["the Compettitive Battlecard", "the Competitive Battlecard"],
    ["the anti-harasment policy", "the anti-harassment policy"],
  ])("%s -> %s", (from, to) => expect(correct(from)).toBe(to));

  it.each([
    // Common words, however near a name they are.
    "Is there a lecture on this?",
    "the later policy",
    "the delay sync outage",
    "a sale policy",
    // Short words and other acronyms.
    "the FDA policy",
    "an MDA",
    "the VIP list",
    // Digits, codes, addresses.
    "BW-PL-2028",
    "Lantirn2",
    "ask at lantirn.example",
    // Already right, or another form of the right word.
    "Brightwell",
    "subprocessors",
    "Read the NDA policy",
    // Too far off, or a different first letter.
    "the lantirn portal",
    "the subbrosessir",
    "Wrightwell",
    // Spelled letters that aren't a title's acronym.
    "plan A B C",
    "",
  ])('leaves "%s" alone', (text) => expect(correct(text)).toBe(text));

  it("leaves a word alone that is near two names", () => {
    expect(correctTitles("the Corvan plan", ["Corvin", "Corven"])).toBe("the Corvan plan");
    expect(correctTitles("the Corvan plan", ["Corvin"])).toBe("the Corvin plan");
  });

  it("allows two letters off from nine letters, one below", () => {
    expect(correctTitles("Zephirline", ["Zephyrlane"])).toBe("Zephyrlane");
    expect(correctTitles("Zephir", ["Zaphyr"])).toBe("Zephir");
  });

  it("counts the same title once", () => {
    expect(correctTitles("the support SLE policy", ["Support SLA Policy", "Support SLA Policy"])).toBe(
      "the support SLA policy",
    );
  });

  it("does nothing without a list", () => expect(correctTitles("subprocesser", [])).toBe("subprocesser"));

  it("leaves every question of the corpus exactly as it is", () => {
    const { questions } = JSON.parse(readFileSync("content/brightwell/questions.json", "utf8")) as {
      questions: { query: string }[];
    };
    expect(questions.length).toBeGreaterThan(100);
    for (const { query } of questions) expect(correct(query)).toBe(query);
  });

  it("leaves any mix of the titles' own words alone, and correcting twice is correcting once", () => {
    const random = seeded(3);
    const words = TITLES.flatMap((title) => title.match(/[A-Za-z]+/g) ?? []).filter((word) => word.length > 1);
    for (let run = 0; run < 300; run += 1) {
      const said = times(1 + Math.floor(random() * 10), () => pick(random, words));
      expect(correct(said.join(" "))).toBe(said.join(" "));
      const slip = said
        .map((word) => (random() < 0.3 && word.length > 5 ? word.slice(0, 3) + word.slice(4) : word))
        .join(" ");
      const once = correct(slip);
      expect(correct(once), slip).toBe(once);
    }
  });
});

it("titleNames holds the names, not the plain words", () => {
  const names = titleNames(TITLES);
  for (const name of ["brightwell", "subprocessor", "nda", "sla"]) expect(names).toContain(name);
  for (const word of ["policy", "calendar"]) expect(names).not.toContain(word);
});
