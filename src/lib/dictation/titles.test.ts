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
    ["the lantirn portal administration guide", "the lantern portal administration guide"],
    ["Read the N D A policy", "Read the NDA policy"],
    ["Read the N.D.A. policy", "Read the NDA. policy"],
    ["what's the s l a", "what's the SLA"],
    ["the Compettitive Battlecard", "the Competitive Battlecard"],
    ["the anti-harasment policy", "the anti-harassment policy"],
  ])("%s -> %s", (from, to) => expect(correct(from)).toBe(to));

  it.each([
    // The opposite of a title's word, or another word made from it.
    "What's the unscheduled maintenance policy?",
    "the insecurity and vulnerability policy",
    "the regulatory incompliance calendar",
    "the customer deferral program",
    "the code redeployment policy",
    "the gravel policy",
    // Its plural, or its singular.
    "Where are our competitive battlecards?",
    "Did the relays fail?",
    "the travel policys",
    // Common words, however near a name they are.
    "Is there a lecture on this?",
    "the later policy",
    "the delay sync outage",
    "a sale policy",
    // Short words and other acronyms.
    "the FDA policy",
    "the support SLO policy",
    "an MDA",
    "the VIP list",
    // Digits, codes, addresses.
    "BW-PL-2028",
    "Lantirn2",
    "ask at lantirn.example",
    // Without the rest of its title around it, a word is only itself.
    "Who runs Brightwel?",
    "the subprocesser",
    "the lantirn portal",
    // Already right.
    "Brightwell",
    "Read the NDA policy",
    // Spelled letters that aren't a title's acronym.
    "plan A B C",
    "",
  ])('leaves "%s" alone', (text) => expect(correct(text)).toBe(text));

  it.each([
    ["the reinsurance policy", "Insurance Policy"],
    ["the unstructured data guide", "Structured Data Guide"],
    ["the interstate shipping rules", "Intrastate Shipping Rules"],
    ["the macroeconomic outlook", "Microeconomic Outlook"],
    ["the consignor agreement", "Consignee Agreement"],
    ["the battlecards review", "Battlecard Review"],
    ["the battlecard review", "Battlecards Review"],
    ["the renovation policy", "Relocation Policy"],
    ["Is Mayer on call?", "Meyer Contract"],
    ["Ask Jansen about it", "Janssen Contract"],
  ])('leaves "%s" alone beside "%s"', (text, title) => expect(correctTitles(text, [title])).toBe(text));

  it("puts a name right only inside its whole title", () => {
    expect(correctTitles("the Mayer contract", ["Meyer Contract"])).toBe("the Meyer contract");
    expect(correctTitles("Mayer signed the contract", ["Meyer Contract"])).toBe("Mayer signed the contract");
  });

  it("leaves a word alone that is near two titles", () => {
    expect(correctTitles("the Corvan plan", ["Corvin Plan", "Corven Plan"])).toBe("the Corvan plan");
    expect(correctTitles("the Corvan plan", ["Corvin Plan"])).toBe("the Corvin plan");
  });

  it("allows two letters off from nine letters, one below", () => {
    expect(correctTitles("Zephirline plan", ["Zephyrlane Plan"])).toBe("Zephyrlane plan");
    expect(correctTitles("Zephir plan", ["Zaphyr Plan"])).toBe("Zephir plan");
  });

  it("counts the same title once", () => {
    expect(correctTitles("the Corvan plan", ["Corvin Plan", "Corvin plan"])).toBe("the Corvin plan");
  });

  it("does nothing without a list", () =>
    expect(correctTitles("the subprocesser register", [])).toBe("the subprocesser register"));

  it("leaves the opposite and the plural of every title's words alone, inside that title", () => {
    const starts = ["un", "in", "im", "ir", "non", "dis", "de", "re", "pre", "mis", "over", "under", "inter", "co"];
    const plural = (word: string) => (/s$/.test(word) ? [] : [`${word}s`]);
    let said = 0;
    for (const title of TITLES) {
      for (const word of new Set(title.match(/[A-Za-z]{3,}/g) ?? [])) {
        for (const other of [...starts.map((start) => start + word.toLowerCase()), ...plural(word)]) {
          const text = `What does the ${title.replace(new RegExp(`\\b${word}\\b`), other)} say?`;
          expect(correct(text)).toBe(text);
          said += 1;
        }
      }
    }
    expect(said).toBeGreaterThan(2000);
  });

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
