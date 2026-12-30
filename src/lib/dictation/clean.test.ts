// @vitest-environment node
// Ways the clean-up can go wrong, written first:
//  1. an ordinary sentence changes (a number in prose, a word that holds a number word, a range, a list);
//  2. something said aloud isn't written the way the documents write it, or loses the punctuation after it;
//  3. half of a longer number is converted;
//  4. spacing changes, or cleaning twice isn't cleaning once.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { pick, seeded, times } from "./random-text";
import { cleanDictation } from "./clean";

describe("section numbers", () => {
  it.each([
    ["What does section seven point three say?", "What does section 7.3 say?"],
    ["What does section seven point three b say?", "What does section 7.3(b) say?"],
    ["Read me section 7.3 B.", "Read me section 7.3(b)."],
    ["section 7.3 (b)", "section 7.3(b)"],
    ["Is it section 7.3 (b), or 7.4?", "Is it section 7.3(b), or 7.4?"],
    ["under clause six point four c of the DPA", "under clause 6.4(c) of the DPA"],
    ["Clause 6.4 c", "Clause 6.4(c)"],
    ["section twelve point four point one", "section 12.4.1"],
    ["section 7 point 3", "section 7.3"],
    ["section 7 dot 3", "section 7.3"],
    ["appendix twenty two point one", "appendix 22.1"],
    ["paragraph twenty-two point one", "paragraph 22.1"],
    ["section seven b applies", "section 7(b) applies"],
    ["What's in section 7.3 a?", "What's in section 7.3(a)?"],
    ["open article four.", "open article 4."],
    ["see schedule two", "see schedule 2"],
    // One word, as the speech model writes it.
    ["What does Section 7.3b say?", "What does Section 7.3(b) say?"],
    ["Is it section 7.3B, or 7.4?", "Is it section 7.3(b), or 7.4?"],
    ["(clause 6.4c)", "(clause 6.4(c))"],
    ["section 7.3-b", "section 7.3(b)"],
    ["section 7.3.b", "section 7.3(b)"],
    ["section 12.4.1c", "section 12.4.1(c)"],
    ["section seven point three-b", "section 7.3(b)"],
    ["appendix two point twenty-two-B?", "appendix 2.22(b)?"],
    ["Schedule 2.1b", "Schedule 2.1(b)"],
    ["section seven point 3b", "section 7.3(b)"],
  ])("%s -> %s", (from, to) => expect(cleanDictation(from)).toBe(to));

  it.each([
    "section 7.3",
    "section 7.3(b)",
    "section 7b",
    "Section 7A",
    "version 7.3b",
    "a section 1.5x longer",
    "a section 2.2k words long",
    "Schedule 1.5h with Sam",
    "the section 3.5s delay",
    "paragraph 2.5g of sugar",
    "section 2.5h",
    "article 1.5l",
    "clause 2.5m",
    "schedule 9.30a",
    "schedule 10.15p",
    "section seven point three-s",
    "section three-b",
    "section 7.3bc",
    "Does article 6 G D P R apply?",
    "Is that section 4 U S law?",
    "section 7.3 B C",
    "Does section 7.3 a contractor signed still hold?",
    "In section 7.3 I found nothing",
    "an article two people wrote",
    "the section one of us wrote",
    "the section one",
    "a section three times longer",
    "section seven point",
    "section seven point taken",
    "section seven twenty",
    "a section of seven point three",
    "sections seven and eight",
    "clause by clause",
    "schedule a meeting",
    "the schedule",
  ])('leaves "%s" alone', (text) => expect(cleanDictation(text)).toBe(text));
});

describe("codes", () => {
  it.each([
    ["What does ERR 7702 mean?", "What does ERR-7702 mean?"],
    ["what does err seven seven zero two mean", "what does ERR-7702 mean"],
    ["What does E R R seven seven zero two mean?", "What does ERR-7702 mean?"],
    ["What does E.R.R. 7702 mean?", "What does ERR-7702 mean?"],
    ["ERR dash 7702.", "ERR-7702."],
    ["err dash seven seven oh two", "ERR-7702"],
    ["ERR 77 02", "ERR-7702"],
    ["What does ERR7702 mean?", "What does ERR-7702 mean?"],
    ["ERR7702 twelve dollars", "ERR-7702 $12"],
    ["a Sev1 on INC20931.", "a SEV-1 on INC-20931."],
    ["the postmortem for INC 20931", "the postmortem for INC-20931"],
    ["I N C two oh nine three one", "INC-20931"],
    ["Is this a sev one?", "Is this a SEV-1?"],
    ["a SEV 2 incident", "a SEV-2 incident"],
    ["an open ESC 3 complaint", "an open ESC-3 complaint"],
    ["exception EX dash 2026 dash 0147", "exception EX-2026-0147"],
    ["exception E X dash 2026 dash zero one four seven, please", "exception EX-2026-0147, please"],
    ["BW dash PL dash 2027", "BW-PL-2027"],
    ["B W hyphen P L hyphen 2027", "BW-PL-2027"],
    ["the F dash 110 form", "the F dash 110 form"],
  ])("%s -> %s", (from, to) => expect(cleanDictation(from)).toBe(to));

  it.each([
    "ERR-7702",
    "ERR12",
    "Inc20931",
    "esc3",
    "ABC7702",
    "ERR7702b",
    "ERR770 2",
    "To err is human",
    "to err one time",
    "the err two hundred",
    "ERR 12",
    "Acme Inc 20931",
    "INC 500",
    "press esc 3 times",
    "press esc one time",
    "sev one hundred",
    "ISO 27001",
    "SOC 2",
    "the API 2026 roadmap",
    "FY 2027",
    "a quick dash to the shop",
    "a mad dash 5 minutes before",
    "NDA dash we need one",
    "plan A or B",
  ])('leaves "%s" alone', (text) => expect(cleanDictation(text)).toBe(text));
});

describe("priorities", () => {
  it.each([
    ["When a P zero ticket is late", "When a P0 ticket is late"],
    ["p one", "P1"],
    ["Is it a P 2?", "Is it a P2?"],
    ["P three, not P two.", "P3, not P2."],
    ["a P-1 outage", "a P1 outage"],
    ["P oh", "P0"],
  ])("%s -> %s", (from, to) => expect(cleanDictation(from)).toBe(to));

  it.each([
    "P0",
    "P4",
    "P four",
    "P one hundred",
    "P twenty",
    "the P and L",
    "S P one",
    "priority one",
    "page 2",
    "a pea",
    "P",
  ])('leaves "%s" alone', (text) => expect(cleanDictation(text)).toBe(text));
});

describe("ids", () => {
  it.each([
    ["ticket four eight two one three", "ticket 48213"],
    ["Ticket four eight two one three.", "Ticket 48213."],
    ["(ticket four eight two)", "(ticket 482)"],
    ["check ticket one two three, please", "check ticket 123, please"],
    ["incident two oh nine three one", "incident 20931"],
    ["error code seven seven zero two", "error code 7702"],
    ["error seven seven zero two", "error 7702"],
    ["request number nine one one now", "request number 911 now"],
    ["case five oh oh two", "case 5002"],
    ["hash four eight two one three", "#48213"],
    ["see Hash 104-42, ok", "see #10442, ok"],
    ["ticket 104-42", "ticket 10442"],
    ["ticket number 9-1-2-3-4.", "ticket number 91234."],
    ["invoice 77-019 is late", "invoice 77019 is late"],
  ])("%s -> %s", (from, to) => expect(cleanDictation(from)).toBe(to));

  it.each([
    "I need one ticket",
    "one two three go",
    "I gave ticket one two people",
    "ticket one two three twenty",
    "ticket four eight two one hundred",
    "ticket one two three oh",
    "ticket oh one two three",
    "ticket one two three double four",
    "ticket one two three four-teen",
    "ticket one two three twenty-one",
    "ticket one two three 4",
    "ticket one, two, three",
    "ticket one two three, four",
    "hash two passwords",
    "hash browns for two",
    "someone phoned at nine",
    "Ticket 48213 closed",
    "ticket 48 213",
    "ticket 2026-12-05",
    "invoice 12-05-2026",
    "invoice 2026-12",
    "invoice 2025-26",
    "invoice 50-100",
    "number 555-1234",
    "ticket 555-123-4567",
    "the number 104-42",
    "page 104-42",
    "ticket 1-2",
    "ticket 104-42A",
    "ticket, 104-42",
    "ticket  104-42",
    "",
  ])('leaves "%s" alone', (text) => expect(cleanDictation(text)).toBe(text));
});

describe("percentages and money", () => {
  it.each([
    ["ninety nine point nine percent uptime", "99.9% uptime"],
    ["99.9 percent uptime", "99.9% uptime"],
    ["a ten percent discount", "a 10% discount"],
    ["Ten per cent of it.", "10% of it."],
    ["twenty-five percent, right?", "25%, right?"],
    ["zero point five percent", "0.5%"],
    ["one hundred and five percent", "105%"],
    ["one hundred percent", "100%"],
    ["five hundred dollars", "$500"],
    ["a five hundred dollar limit", "a $500 limit"],
    ["500 dollars", "$500"],
    ["two thousand five hundred dollars.", "$2,500."],
    ["one hundred twenty nine dollars and ninety nine cents", "$129.99"],
    ["twelve dollars and five cents", "$12.05"],
    ["a hundred and fifty thousand dollars", "a hundred and fifty thousand dollars"],
    ["one hundred and fifty thousand dollars", "$150,000"],
    ["2,400 dollars", "$2,400"],
    ["1.5 million dollars", "$1.5 million"],
    ["two point five million dollars", "$2.5 million"],
    ["four million dollars", "$4 million"],
    ["fifty euros", "€50"],
    ["five dollars and two people", "$5 and two people"],
  ])("%s -> %s", (from, to) => expect(cleanDictation(from)).toBe(to));

  it.each([
    "five to ten percent",
    "between five and ten percent",
    "one or two hundred dollars",
    "two, three percent",
    "a few hundred dollars",
    "a couple of thousand dollars",
    "a million dollar question",
    "a hundred percent",
    "what percent",
    "percentages",
    "fifty cents",
    "twelve dollars fifty",
    "twenty twenty percent",
    "Canadian dollars",
    "$500",
    "99.9%",
    "ten people",
    "five hundred people",
    "2 percentages",
  ])('leaves "%s" alone', (text) => expect(cleanDictation(text)).toBe(text));
});

describe("several at once", () => {
  it.each([
    [
      "Does section seven point three b cover a P zero ticket over five hundred dollars?",
      "Does section 7.3(b) cover a P0 ticket over $500?",
    ],
    ["ERR 7702 on ticket four eight two one three, a sev one.", "ERR-7702 on ticket 48213, a SEV-1."],
  ])("%s -> %s", (from, to) => expect(cleanDictation(from)).toBe(to));

  it("keeps the whitespace between and around words", () => {
    expect(cleanDictation("  a\tticket 104-42;\n\nb  ")).toBe("  a\tticket 10442;\n\nb  ");
  });
});

/** Every question a colleague asks in the synthetic corpus: real sentences, with figures, plans, dates and codes. */
const QUESTIONS = ["questions", "tuning-questions"].flatMap((name) => {
  const file = JSON.parse(readFileSync(`content/brightwell/${name}.json`, "utf8")) as
    { query: string }[] | { questions: { query: string }[] };
  return (Array.isArray(file) ? file : file.questions).map(({ query }) => query);
});

describe("ordinary sentences", () => {
  it("come back exactly, for every question of the corpus", () => {
    expect(QUESTIONS.length).toBeGreaterThan(150);
    for (const question of QUESTIONS) expect(cleanDictation(question)).toBe(question);
  });

  it("come back exactly, however their words are mixed, with numbers in them", () => {
    const random = seeded(7);
    // No word here says what a number after it is, so no number may change.
    const words = QUESTIONS.join(" ")
      .split(/\s+/)
      .filter(
        (word) =>
          /^[a-z]{2,}$/.test(word) &&
          !/^(?:percent|dollars?|euros?|hash|err|sev|number|ticket|incident|invoice|case|request|code|error|id|section|clause|article|paragraph|appendix|annex|schedule|point|per|million)$/.test(
            word,
          ),
      );
    const numbers = [
      "one",
      "two",
      "seven",
      "twelve",
      "twenty",
      "hundred",
      "3",
      "40",
      "2,500",
      "7.3",
      "oh",
      "twenty-one",
    ];
    for (let run = 0; run < 2000; run += 1) {
      const text = times(1 + Math.floor(random() * 14), () =>
        random() < 0.3 ? pick(random, numbers) : pick(random, words),
      ).join(" ");
      expect(cleanDictation(text)).toBe(text);
    }
  });

  it("cleaning twice is cleaning once, with numbers and letters in one word", () => {
    const random = seeded(13);
    const parts = ["section", "clause", "schedule", "7.3b", "7b", "1.5x", "three-b", "ERR7702", "SEV1", "ERR", "point", "seven", "3", "b", "twelve"];
    for (let run = 0; run < 3000; run += 1) {
      const text = times(1 + Math.floor(random() * 7), () => pick(random, parts)).join(" ");
      const once = cleanDictation(text);
      expect(cleanDictation(once), text).toBe(once);
    }
  });

  it("cleaning twice is cleaning once, and a word no rule knows is never lost", () => {
    const random = seeded(11);
    const parts = [
      "section",
      "clause",
      "ticket",
      "number",
      "hash",
      "error",
      "P",
      "p",
      "ERR",
      "E",
      "R",
      "sev",
      "INC",
      "dash",
      "point",
      "and",
      "to",
      "or",
      "percent",
      "per",
      "cent",
      "dollars",
      "euros",
      "cents",
      "one",
      "two",
      "seven",
      "oh",
      "zero",
      "twelve",
      "twenty",
      "hundred",
      "thousand",
      "million",
      "b",
      "a",
      "I",
      "7.3",
      "104-42",
      "7702",
      "99.9",
      "(b)",
      "3",
    ];
    for (let run = 0; run < 6000; run += 1) {
      const text = times(
        1 + Math.floor(random() * 9),
        () => (random() < 0.12 ? "zebra" : pick(random, parts)) + (random() < 0.1 ? pick(random, [",", ".", "?"]) : ""),
      ).join(" ");
      const once = cleanDictation(text);
      expect(cleanDictation(once), text).toBe(once);
      expect(once.split("zebra").length, text).toBe(text.split("zebra").length);
    }
  });
});
