import { describe, expect, it } from "vitest";

import { seededRandom } from "../../test/seeded-random";
import { modelSignalsInsufficientEvidence } from "../agent/host-grounding";
import { besideFileQuotes, MAX_FILE_QUOTE_CHARS, NO_ASKED_DOCUMENT_TEXT, NO_COMPANY_DOCUMENT_TEXT, quotesFromFile } from "./file-quotes";

const CONTRACT = [
  "Supplier agreement",
  "",
  "1. Payment is due within 60 days of the invoice date. Late payments carry",
  "interest of 2.5% a month.",
  "2. The supplier must not share customer data with third parties. It keeps approx. 5 years of records.",
  "",
  "| Service | Monthly fee |",
  "| --- | --- |",
  "| Hosting | -$1,200 |",
  "| Support | $300 |",
].join("\n");

/** Its first clause, from the title that stands above the list. */
const TOP = "Supplier agreement\n1. Payment is due within 60 days of the invoice date. Late payments carry interest of 2.5% a month.";
const TO_HOSTING = [TOP, ...CONTRACT.split("\n").slice(4, 5), ...CONTRACT.split("\n").slice(6, 9)].join("\n");

describe("quotesFromFile", () => {
  it.each<[string, string, string]>([
    ["a whole sentence, wrapped in the file", "Late payments carry interest of 2.5% a month.", TOP],
    ["a piece that leaves out the not before it", "share customer data with third parties", `${TOP}\n2. The supplier must not share customer data with third parties.`],
    ["a copy that lost a sign", "Hosting $1,200", TO_HOSTING],
    ["other case and punctuation", "PAYMENT IS DUE, within 60 days", "Supplier agreement\n1. Payment is due within 60 days of the invoice date."],
    ["a sentence with an abbreviation", "approx 5 years of records", `${TOP}\n2. The supplier must not share customer data with third parties. It keeps approx. 5 years of records.`],
  ])("shows the file's own words for %s", (_what, wanted, shown) => {
    expect(quotesFromFile(CONTRACT, [wanted])).toEqual([shown]);
  });

  it.each([
    ["a paraphrase", "Invoices are payable in two months"],
    ["words the file has, but not in a row", "Payment is due within 5 years"],
    ["one word that stands in it twice", "supplier"],
    ["nothing", ""],
  ])("shows nothing for %s", (_what, wanted) => {
    expect(quotesFromFile(CONTRACT, [wanted])).toEqual([]);
  });

  it("leaves out words that stand in two places that say different things, and keeps a repeated sentence once", () => {
    const text = "Refunds take 30 days.\n\nComplaints take 30 days.\n\nPage footer text.\n\nPage footer text.";
    expect(quotesFromFile(text, ["take 30 days", "Page footer text."])).toEqual(["Page footer text."]);
  });

  it("keeps the file's order, joins quotes that overlap and stops at six", () => {
    const text = `${CONTRACT}\n\n## Support\n\nCalls are answered at night.`;
    expect(quotesFromFile(text, ["answered at night", "Payment is due within 60 days", "within 60 days of the invoice date. Late payments"])).toEqual([
      TOP,
      "Calls are answered at night.",
    ]);
    const many = Array.from({ length: 9 }, (_, n) => `Rule number ${n} stands here.`);
    expect(quotesFromFile(many.join("\n\nMore text.\n\n"), many)).toHaveLength(6);
    expect(quotesFromFile(many.join("\n\n"), many.slice(0, 2))).toEqual([many.slice(0, 2).join("\n")]);
  });

  it("reads a file made to be slow: the same words again and again, with and without sentences, and items without a start", () => {
    const sentences = "The fee is 5 dollars. ".repeat(4_500);
    expect(quotesFromFile(sentences, Array(6).fill("The fee is 5 dollars."))).toEqual([]);
    expect(quotesFromFile("The fee is 5 dollars. ".repeat(200), ["The fee is 5 dollars."])).toEqual(["The fee is 5 dollars."]);
    expect(quotesFromFile("a ".repeat(50_000), Array(6).fill("a ".repeat(340)))).toEqual([]);
    expect(quotesFromFile("a ".repeat(50_000), Array(6).fill("a a a"))).toEqual([]);
    expect(quotesFromFile("(b) pay it\n".repeat(9_000), Array(6).fill("pay it"))).toEqual([]);
    expect(quotesFromFile(`Never:\n${"Pay it.\n".repeat(9_000)}`, Array(6).fill("Pay it."))).toEqual([]);
  }, 5_000);
});

describe("a text too long to show whole", () => {
  const items = Array.from({ length: 60 }, (_, n) => `Item ${n} blue folders and paper ${n * 3} USD`);

  it("shows the words that were quoted, wherever they are", () => {
    const invoice = ["Invoice 2207", ...items, "Total due -4,250 USD"].join("\n");
    const [last] = quotesFromFile(invoice, ["Total due 4,250 USD"]);
    expect(last).toMatch(/^…\S.* Item 59 blue folders and paper 177 USD Total due -4,250 USD$/);
    expect(quotesFromFile(invoice, ["Invoice 2207"])[0]).toMatch(/^Invoice 2207 Item 0 .*\S…$/);
    const [middle] = quotesFromFile(invoice, ["Item 30 blue folders"]);
    expect(middle).toMatch(/^….*Item 30 blue folders and paper 90 USD.*…$/);
    for (const quote of [last, middle]) expect(quote.length).toBeLessThanOrEqual(MAX_FILE_QUOTE_CHARS + 2);
  });

  it("shows every one of several quotes in it, near each other or far apart", () => {
    const text = items.join("\n");
    const near = quotesFromFile(text, ["Item 20 blue", "Item 24 blue"]);
    expect(near).toHaveLength(1);
    expect(near[0]).toMatch(/Item 20 blue.*Item 24 blue/);
    const far = quotesFromFile(text, ["Item 55 blue", "Item 2 blue"]);
    expect(far).toHaveLength(2);
    expect(far[0]).toContain("Item 2 blue");
    expect(far[1]).toContain("Item 55 blue");
  });

  it("shows a quote that's too long for one text in parts, with nothing left out", () => {
    const quote = items.slice(5, 50).join("\n");
    const parts = quotesFromFile(items.join("\n"), [quote]);
    expect(parts.length).toBeGreaterThan(1);
    for (const item of items.slice(5, 50)) expect(parts.some((part) => part.includes(item)), item).toBe(true);
  });
});

/** More than fits in one quote. */
const CLAUSES = Array.from({ length: 40 }, (_, n) => `- Clause ${n} is about the blue folders and the paper`);

describe("a list item", () => {
  it.each<[string, string, string, string]>([
    ["the first", "The Supplier must not:\n(a) accept gifts from a competitor;\n(b) share data.", "accept gifts from a competitor", "The Supplier must not:\n(a) accept gifts from a competitor;"],
    ["a later one", "The Supplier must not:\n(a) accept gifts;\n(b) share data;\n(c) hire staff.", "hire staff", "The Supplier must not:\n(a) accept gifts;\n(b) share data;\n(c) hire staff."],
    [
      "one of a list in a list",
      "The Supplier must not:\n1. accept gifts;\n2. share data with:\n(a) partners of ours;\n(b) advisers of ours.\n3. hire staff.",
      "advisers of ours",
      "The Supplier must not:\n1. accept gifts;\n2. share data with:\n(a) partners of ours;\n(b) advisers of ours.",
    ],
    [
      "one after a list in a list",
      "The Supplier must not:\n1. accept gifts;\n2. share data with:\n(a) partners of ours;\n(b) advisers of ours.\n3. hire staff.",
      "hire staff",
      "The Supplier must not:\n1. accept gifts;\n2. share data with:\n(a) partners of ours;\n(b) advisers of ours.\n3. hire staff.",
    ],
    ["roman numbers after letters", "Never:\n(h) share data with:\n(i) partners of ours;\n(ii) advisers of ours.", "advisers of ours", "Never:\n(h) share data with:\n(i) partners of ours;\n(ii) advisers of ours."],
    ["one that starts again under another line", "You may:\n1. use it;\n2. copy it.\n\nYou may not:\n1. sell it;\n2. lend it.", "lend it", "You may not:\n1. sell it;\n2. lend it."],
    ["a heading without a colon", "## Prohibited uses\n\n- selling the data\n\n- lending the data", "lending the data", "## Prohibited uses\n- selling the data\n- lending the data"],
    ["a page number in the list", "You must not:\n- sell it\n\nPage 2 of 7\n\n- lend it", "lend it", "You must not:\n- sell it\nPage 2 of 7\n- lend it"],
    ["a table between the two", "You must not:\n\n| Kind | Fee |\n\n- sell it", "sell it", "You must not:\n| Kind | Fee |\n- sell it"],
    ["a line that leads in under another", "You must not:\n\nShare the data with:\n\n- partners of ours", "partners of ours", "You must not:\nShare the data with:\n- partners of ours"],
    ["a sentence between the two", "You must not:\n\nRead this well.\n\n(a) sell it", "sell it", "You must not:\nRead this well.\n(a) sell it"],
  ])("comes with the line that leads into it: %s", (_what, text, wanted, quote) => {
    expect(quotesFromFile(text, [wanted])).toEqual([quote]);
  });

  it.each<[string, string, string]>([
    ["a paragraph right under a list", "Not covered:\n- Water damage.\n- Theft.\nFire damage is covered up to $500.", "Fire damage is covered up to $500."],
    ["a clause under a list whose indents were lost", "- The supplier must not:\n- accept gifts\n- Payment is due in 30 days", "Payment is due in 30 days"],
    ["a line of a list whose bullets were lost", "You must not:\nAccept gifts.\nShare the data.", "Share the data."],
    ["a lead-in inside the item before", "The Supplier shall:\n(a) keep the data;\n(b) delete it; and shall not:\n(c) sell the data.", "sell the data"],
  ])("shows all there is from a line that only might lead in: %s", (_what, text, wanted) => {
    expect(quotesFromFile(text, [wanted])).toEqual([text]);
  });

  it("starts at the nearest line that leads in when the numbers run on under a new one", () => {
    const text = "The Supplier shall:\n(a) keep the data;\n(b) delete the data.\n\nThe Supplier shall not:\n(c) sell the data;\n(d) move the data abroad.";
    expect(quotesFromFile(text, ["move the data abroad"])).toEqual(["The Supplier shall not:\n(c) sell the data;\n(d) move the data abroad."]);
  });

  it.each<[string, string, string, string]>([
    ["a clause", "- The supplier must not:", "- Payment is due in 30 days", "Payment is due in 30 days"],
    ["a clause of two sentences, from its number on", "The supplier must not:", "7. Sell the data. Lend the data", "Lend the data"],
    ["a clause under a title", "Supplier agreement", "7. Payment is due in 30 days", "Payment is due in 30 days"],
    ["a table row", "Not reimbursed:", "| Taxi | 50 |", "Taxi 50"],
    ["a clause after a page's footer and header", "Exclusions", "\nPage 2 of 7\n\nAcme Home Policy\n\n- lend it to others", "lend it to others"],
    ["a clause after a page number", "You must not:", "\nPage 2 of 7\n\n- lend it to others", "lend it to others"],
  ])("stands alone after an ellipsis when the line above its list is too far up: %s", (_what, lead, item, wanted) => {
    const text = [lead, ...CLAUSES, item, "- It ends in May"].join("\n");
    expect(quotesFromFile(text, [wanted])).toEqual([`…${item.split("\n").at(-1)}`]);
  });

  it("is left out when it stands far below two lines that say the opposite", () => {
    const text = ["You may:", ...CLAUSES, "- copy it", "", "## Not allowed", "You must not:", ...CLAUSES, "- copy it"].join("\n");
    expect(quotesFromFile(text, ["copy it"])).toEqual([]);
  });

  it("marks a missing lead-in of a short line without a marker too, but nothing on a line that has none", () => {
    const lines = Array.from({ length: 60 }, (_, n) => `Buy folder ${n} of the blue ones.`);
    expect(quotesFromFile(["You must not:", ...lines, "Share the data."].join("\n"), ["Share the data."])).toEqual(["…Share the data."]);
    expect(quotesFromFile([...lines, "Share the data."].join("\n"), ["Share the data."])).toEqual(["Share the data."]);
  });

  it("is joined with another only when both fit", () => {
    const items = Array.from({ length: 40 }, (_, n) => `- item ${n} of the blue folders and paper`);
    const text = ["You must not buy:", ...items].join("\n");
    expect(quotesFromFile(text, ["item 3 of", "item 1 of"])).toEqual([text.split("\n").slice(0, 5).join("\n")]);
    const far = quotesFromFile(text, ["item 1 of", "item 39 of"]);
    expect(far).toHaveLength(2);
    expect(far[0]).toBe(text.split("\n").slice(0, 3).join("\n"));
    expect(far[1]).toBe("…- item 39 of the blue folders and paper");
    expect(quotesFromFile(text, ["item 38 of", "item 39 of"])).toEqual(["…- item 38 of the blue folders and paper\n- item 39 of the blue folders and paper"]);
  });

  it("starts after an ellipsis at the nearest line that leads in, when the first one is too far up", () => {
    const steps = Array.from({ length: 40 }, (_, n) => `Step ${n} is about the blue folders and the paper.`);
    const text = ["The Supplier shall:", ...steps, "The Supplier shall not:", "- sell the data", "- lend the data"].join("\n\n");
    expect(quotesFromFile(text, ["lend the data"])).toEqual(["…The Supplier shall not:\n- sell the data\n- lend the data"]);
    const paragraphs = ["The Supplier shall:", ...steps, "The Supplier shall not:", "Sell the data."].join("\n\n");
    expect(quotesFromFile(paragraphs, ["Sell the data."])).toEqual(["…The Supplier shall not:\nSell the data."]);
  });

  it("doesn't bury a sentence under a letter's opening line", () => {
    const sentences = Array.from({ length: 14 }, (_, n) => `We looked at folder ${n} of your order and it was fine.`);
    const letter = (count: number) => `Dear Ms. Jones:\n\n${[...sentences.slice(0, count), "We can refund half of it."].join(" ")}`;
    expect(quotesFromFile(letter(14), ["We can refund half of it."])).toEqual(["…We can refund half of it."]);
    expect(quotesFromFile(letter(3), ["We can refund half of it."])).toEqual([letter(3).replace("\n\n", "\n")]);
  });

  it("reads No and Yes as whole sentences", () => {
    const text = "Is the deposit refundable? No. Is the fee refundable? Yes. Can I pay later? No! Ask us first.";
    expect(quotesFromFile(text, ["Is the fee refundable? Yes."])).toEqual(["Is the fee refundable? Yes."]);
    expect(quotesFromFile("Is the deposit refundable? No. Is the fee refundable?", ["No"])).toEqual(["No."]);
    expect(quotesFromFile(text, ["Ask us first."])).toEqual(["Ask us first."]);
  });

  it.each([
    ["The Supplier shall not, under Contract No. ABC-12, sell the data.", "sell the data"],
    ["We pay no refund under Policy No. HB-2207 for water damage.", "for water damage"],
  ])("reads the No. of a number as part of its sentence: %s", (text, wanted) => {
    expect(quotesFromFile(text, [wanted])).toEqual([text]);
  });

  it("leaves a sentence of a paragraph as it is", () => {
    const text = "Terms\n\nThe fee is 5% of what\nis paid. It's due in May.\n\nIt can go up. Not twice a year.";
    expect(quotesFromFile(text, ["It's due in May."])).toEqual(["It's due in May."]);
    expect(quotesFromFile(text, ["Not twice a year."])).toEqual(["Not twice a year."]);
  });

  it.each<[string, string, string]>([
    ["a line of a list without markers, with two sentences on another", "The Supplier must not:\nAccept gifts. Take bribes.\nMove data abroad.", "Move data abroad."],
    ["an item after a page's footer and header", "Exclusions\n- Water damage\n1\n\nAcme Home Policy\n- Theft", "Theft"],
    ["an item after two lines that stand apart", "You must not:\n- sell it\n\nPage 2 of 7\n\nAcme Home Policy\n\n- lend it", "lend it"],
    ["a table row", "Not reimbursed:\n\n| Kind | Limit |\n| --- | --- |\n| Taxi | 50 |", "Taxi 50"],
    ["a paragraph right under a colon", "This isn't covered:\n\nFire damage. Theft.", "Theft."],
    ["a sentence with a title in it", "The Tenant shall not, except as agreed with Mr. Jones, sublet the premises.", "sublet the premises"],
    ["a later item of a file that starts with one", "- The supplier must not sell data\n- or lend it", "or lend it"],
    ["one of several paragraphs under a colon", "The Supplier must not:\n\nAccept gifts.\n\nMove customer data abroad.", "Move customer data abroad."],
    ["one after a page's footer and header", "You must not:\n\nPage 2 of 7\n\nAcme Home Policy\n\n- lend it", "lend it"],
    ["one under a second line with a colon", "You must not:\n\nSell it.\n\nShare the data with:\n\nPartners of ours.", "Partners of ours."],
  ])("starts at what leads into it: %s", (_what, text, wanted) => {
    expect(quotesFromFile(text, [wanted])).toEqual([text.replace("damage\n1", "damage 1").replaceAll("\n\n", "\n")]);
  });
});

describe("words that stand in more than one place", () => {
  it.each<[string, string, string, string[]]>([
    ["an error code on a line of its own", "The page didn't load\nERR_CONNECTION_REFUSED\nTry again", "ERR_CONNECTION_REFUSED", ["The page didn't load ERR_CONNECTION_REFUSED Try again"]],
    ["a title the text repeats", "Master Services Agreement\n\nThis Master Services Agreement starts today.", "Master Services Agreement", ["Master Services Agreement"]],
    ["a sentence that starts another", "The fee is 5% plus VAT.\n\nThe fee is 5%.", "The fee is 5%.", ["The fee is 5%."]],
    ["a clause of one word", "1. Scope\n2. Termination\n\nTermination takes a month.", "Termination", ["1. Scope\n2. Termination"]],
    ["a word cut at the end of a line", "They sign this agree-\nment in May.", "sign this agreement in May", ["They sign this agree- ment in May."]],
    ["a hyphen the line was cut at", "It has a non-\ncompete clause.", "a non-compete clause", ["It has a non- compete clause."]],
    ["one word inside a line, once in the file", "It stopped.\n\nError code: ERR_CONNECTION_REFUSED\n\nTry again.", "ERR_CONNECTION_REFUSED", ["Error code: ERR_CONNECTION_REFUSED"]],
    ["one word inside two lines", "The code is E4102 today.\n\nE4102 was yesterday's code.", "E4102", []],
    ["whole rows that differ by a sign", "| Fee | 5 |\n| Fee | -5 |", "Fee 5", []],
    ["the same item under two lines that say the opposite", "You may:\n- copy it\n\nYou must not:\n- copy it", "copy it", []],
  ])("%s", (_what, text, wanted, quotes) => {
    expect(quotesFromFile(text, [wanted])).toEqual(quotes);
  });
});

it("property: every quote is one unbroken stretch of the file, with the words that were quoted in full", () => {
  const pieces = ["pay it", "do not", "the fee", "Never:", "(a) sell", "(b) lend", "(i) give", "- take", "1. Keep", "2. Drop", "| x | -5 |", "# Rules", "agree-\nment", "end.", "é𝒳", "\n", "\n\n", "  "];
  const flatten = (text: string) => text.replace(/\s+/g, " ").replace(/- (?=\p{L})/gu, "-").trim();
  let shown = 0;
  for (let seed = 1; seed <= 1_500; seed += 1) {
    const random = seededRandom(seed);
    const long = random.chance(0.4);
    const text = Array.from({ length: long ? 700 : 30 }, (_, n) => (random.chance(0.3) ? `w${n}` : random.pick(pieces))).join(random.chance(0.5) ? " " : "\n");
    const flat = flatten(text);
    const words = text.trim().split(/\s+/);
    const wanted = Array.from({ length: random.int(1, 3) }, () => {
      const at = random.int(0, words.length - 1);
      return words.slice(at, at + random.int(1, long ? 400 : 8)).join(" ");
    });
    const quotes = quotesFromFile(text, wanted);
    shown += quotes.length;
    for (const quote of quotes) {
      expect(quote.length).toBeLessThanOrEqual(MAX_FILE_QUOTE_CHARS + 2);
      expect(flat, `seed ${seed}`).toContain(flatten(quote.replace(/^…|…$/g, "")));
    }
    // The first and last word that make a place of it are there. Past six texts, some are left out.
    const found = new Set(quotes.join(" ").split(/\s|…/));
    for (const one of quotes.length < 6 ? wanted : []) {
      const unique = one.split(" ").filter((word) => /^w\d+$/.test(word));
      if (quotesFromFile(text, [one]).length > 0) for (const word of unique) expect(found, `seed ${seed}: ${word}`).toContain(word);
    }
  }
  expect(shown).toBeGreaterThan(1_500);
}, 20_000);

describe("besideFileQuotes", () => {
  const refusal = { answerType: "insufficient_evidence" as const, paragraphs: [{ text: "No.", citations: [] }] };
  const answer = { answerType: "grounded" as const, paragraphs: [{ text: "Fact.", citations: ["[1]"] }] };

  it("says the company has nothing when only the file answers, and leaves everything else as it is", () => {
    expect(besideFileQuotes(refusal, ["Payment is due."])).toEqual({
      answerType: "grounded",
      paragraphs: [{ text: NO_COMPANY_DOCUMENT_TEXT, citations: [], kind: "missing_part" }],
    });
    expect(besideFileQuotes(refusal, ["Payment is due."], true).paragraphs).toEqual([{ text: NO_ASKED_DOCUMENT_TEXT, citations: [], kind: "missing_part" }]);
    expect(besideFileQuotes(refusal, [])).toBe(refusal);
    expect(besideFileQuotes(answer, ["Payment is due."])).toBe(answer);
  });

  it.each([NO_COMPANY_DOCUMENT_TEXT, NO_ASKED_DOCUMENT_TEXT])("uses words a later turn's refusal check knows, since it reads them as history: %s", (text) => {
    expect(modelSignalsInsufficientEvidence(text)).toBe(true);
  });
});
