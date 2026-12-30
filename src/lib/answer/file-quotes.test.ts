import { describe, expect, it } from "vitest";

import { seededRandom } from "../../test/seeded-random";
import { modelSignalsInsufficientEvidence } from "../agent/host-grounding";
import { besideFileQuotes, MAX_FILE_QUOTE_CHARS, NO_COMPANY_DOCUMENT_TEXT, quotesFromFile } from "./file-quotes";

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

describe("quotesFromFile", () => {
  it.each<[string, string, string]>([
    ["a whole sentence, wrapped in the file", "Late payments carry interest of 2.5% a month.", "Supplier agreement\n…\nLate payments carry interest of 2.5% a month."],
    ["a piece that leaves out the not before it", "share customer data with third parties", "Supplier agreement\n…\n2. The supplier must not share customer data with third parties."],
    ["a copy that lost a sign", "Hosting $1,200", "| Hosting | -$1,200 |"],
    ["other case and punctuation", "PAYMENT IS DUE, within 60 days", "Supplier agreement\n1. Payment is due within 60 days of the invoice date."],
    ["a sentence with an abbreviation", "approx 5 years of records", "Supplier agreement\n…\nIt keeps approx. 5 years of records."],
  ])("shows the file's own words for %s", (_what, wanted, shown) => {
    expect(quotesFromFile(CONTRACT, [wanted])).toEqual([shown]);
  });

  it.each([
    ["a paraphrase", "Invoices are payable in two months"],
    ["words the file has, but not in a row", "Payment is due within 5 years"],
    ["one word", "Hosting"],
    ["nothing", ""],
  ])("shows nothing for %s", (_what, wanted) => {
    expect(quotesFromFile(CONTRACT, [wanted])).toEqual([]);
  });

  it("leaves out words that stand in two places that say different things, and keeps a repeated sentence once", () => {
    const text = "Refunds take 30 days.\n\nComplaints take 30 days.\n\nPage footer text.\n\nPage footer text.";
    expect(quotesFromFile(text, ["take 30 days", "Page footer text."])).toEqual(["Page footer text."]);
  });

  it("keeps the file's order, joins quotes that overlap and stops at six", () => {
    expect(quotesFromFile(CONTRACT, ["Support $300", "Payment is due within 60 days", "within 60 days of the invoice date. Late payments"])).toEqual([
      "Supplier agreement\n1. Payment is due within 60 days of the invoice date. Late payments carry interest of 2.5% a month.",
      "| Support | $300 |",
    ]);
    const many = Array.from({ length: 9 }, (_, n) => `Rule number ${n} stands here.`);
    expect(quotesFromFile(many.join("\n\n"), many)).toHaveLength(6);
  });

  it("reads a file made to be slow: the same words again and again, with and without sentences, and items without a start", () => {
    const sentences = "The fee is 5 dollars. ".repeat(4_500);
    expect(quotesFromFile(sentences, Array(6).fill("The fee is 5 dollars."))).toEqual(["The fee is 5 dollars."]);
    expect(quotesFromFile("a ".repeat(50_000), Array(6).fill("a a a"))).toEqual([]);
    expect(quotesFromFile("(b) pay it\n".repeat(9_000), Array(6).fill("pay it"))).toHaveLength(0);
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
    expect(parts.map((part) => part.replaceAll("…", "")).join(" ")).toContain(quote.replaceAll("\n", " "));
  });

  it("keeps the line with a colon above the cut", () => {
    const [quote] = quotesFromFile(["The supplier must not buy:", ...items].join("\n"), ["Item 58 blue folders"]);
    expect(quote).toMatch(/^The supplier must not buy:\n…\S.*Item 58 blue folders/);
  });
});

describe("a list item", () => {
  it.each<[string, string, string, string]>([
    ["the first", "The Supplier must not:\n(a) accept gifts from a competitor;\n(b) share data.", "accept gifts from a competitor", "The Supplier must not:\n(a) accept gifts from a competitor;"],
    ["a later one", "The Supplier must not:\n(a) accept gifts;\n(b) share data;\n(c) hire staff.", "hire staff", "The Supplier must not:\n…\n(c) hire staff."],
    [
      "one of a list in a list",
      "The Supplier must not:\n1. accept gifts;\n2. share data with:\n(a) partners of ours;\n(b) advisers of ours.\n3. hire staff.",
      "advisers of ours",
      "The Supplier must not:\n…\n2. share data with:\n…\n(b) advisers of ours.",
    ],
    [
      "one after a list in a list",
      "The Supplier must not:\n1. accept gifts;\n2. share data with:\n(a) partners of ours;\n(b) advisers of ours.\n3. hire staff.",
      "hire staff",
      "The Supplier must not:\n…\n3. hire staff.",
    ],
    ["roman numbers after letters", "Never:\n(h) share data with:\n(i) partners of ours;\n(ii) advisers of ours.", "advisers of ours", "Never:\n(h) share data with:\n…\n(ii) advisers of ours."],
    ["the letter i", "Never:\n(g) sell the data;\n(h) copy the data;\n(i) lend the data.", "lend the data", "Never:\n…\n(i) lend the data."],
    ["one that starts again under another line", "You may:\n1. use it;\n2. copy it.\n\nYou may not:\n1. sell it;\n2. lend it.", "lend it", "You may not:\n…\n2. lend it."],
    ["a heading without a colon", "## Prohibited uses\n\n- selling the data\n\n- lending the data", "lending the data", "## Prohibited uses\n…\n- lending the data"],
    ["a page number in the list", "You must not:\n- sell it\n\nPage 2 of 7\n\n- lend it", "lend it", "You must not:\n…\nPage 2 of 7\n- lend it"],
    ["a table between the two", "You must not:\n\n| Kind | Fee |\n\n- sell it", "sell it", "You must not:\n…\n- sell it"],
    ["a sentence between the two", "You must not:\n\nRead this well.\n\n(a) sell it", "sell it", "You must not:\nRead this well.\n(a) sell it"],
  ])("comes with the line that leads into it: %s", (_what, text, wanted, quote) => {
    expect(quotesFromFile(text, [wanted])).toEqual([quote]);
  });

  it("shows all there is from that line on when nothing tells whether it still leads in", () => {
    // A Word file keeps no indents, and a scan often loses its bullets.
    const word = "- The supplier must not:\n\n- accept gifts\n\n- Payment is due in 30 days";
    expect(quotesFromFile(word, ["Payment is due in 30 days"])).toEqual([word.replaceAll("\n\n", "\n")]);
    const scan = "You must not:\nAccept gifts.\nShare the data.";
    expect(quotesFromFile(scan, ["Share the data."])).toEqual(["You must not: Accept gifts. Share the data."]);
  });

  it("leaves a paragraph and a table row as they are", () => {
    const text = "Terms:\n\nThe fee is 5% of what\nis paid. It's due in May.\n\n| Fee | 5% |";
    expect(quotesFromFile(text, ["It's due in May.", "Fee 5%"])).toEqual(["It's due in May.", "| Fee | 5% |"]);
  });

  it("keeps the end of a lead-in that's too long, and stays short enough to store", () => {
    const lead = `${"the supplier and its partners ".repeat(60)}must not:`;
    const [quote] = quotesFromFile(`${lead}\n(a) ${"accept gifts and favours ".repeat(80)}today`, ["favours today"]);
    expect(quote).toMatch(/^….*must not:\n….*favours today$/);
    expect(quote.length).toBeLessThanOrEqual(1_300);
  });
});

describe("words that stand in more than one place", () => {
  it.each<[string, string, string, string[]]>([
    ["an error code on a line of its own", "The page didn't load\nERR_CONNECTION_REFUSED\nTry again", "ERR_CONNECTION_REFUSED", ["The page didn't load ERR_CONNECTION_REFUSED Try again"]],
    ["a title the text repeats", "Master Services Agreement\n\nThis Master Services Agreement starts today.", "Master Services Agreement", ["Master Services Agreement"]],
    ["a sentence that starts another", "The fee is 5% plus VAT.\n\nThe fee is 5%.", "The fee is 5%.", ["The fee is 5%."]],
    ["a clause of one word", "1. Scope\n2. Termination\n\nTermination takes a month.", "Termination", ["2. Termination"]],
    ["a word cut at the end of a line", "They sign this agree-\nment in May.", "sign this agreement in May", ["They sign this agree- ment in May."]],
    ["a hyphen the line was cut at", "It has a non-\ncompete clause.", "a non-compete clause", ["It has a non- compete clause."]],
    ["one word inside a sentence", "The code is E4102 today.", "E4102", []],
    ["whole rows that differ by a sign", "| Fee | 5 |\n| Fee | -5 |", "Fee 5", []],
    ["the same item under two lines that say the opposite", "You may:\n- copy it\n\nYou must not:\n- copy it", "copy it", []],
  ])("%s", (_what, text, wanted, quotes) => {
    expect(quotesFromFile(text, [wanted])).toEqual(quotes);
  });
});

it("property: shows only the file's own words in their order, with every quote that's in the file in full", () => {
  const pieces = ["pay it", "do not", "the fee", "Never:", "(a) sell", "(b) lend", "(i) give", "- take", "1. Keep", "2. Drop", "| x | -5 |", "# Rules", "agree-\nment", "end.", "é𝒳", "\n", "\n\n", "  "];
  for (let seed = 1; seed <= 1_500; seed += 1) {
    const random = seededRandom(seed);
    const long = random.chance(0.4);
    const text = Array.from({ length: long ? 700 : 30 }, (_, n) => (random.chance(0.3) ? `w${n}` : random.pick(pieces))).join(random.chance(0.5) ? " " : "\n");
    const flat = text.replace(/\s+/g, " ").trim();
    const words = flat.split(" ");
    const at = random.int(0, words.length - 1);
    const wanted = words.slice(at, at + random.int(1, long ? 400 : 8)).join(" ");
    const quotes = quotesFromFile(text, [wanted]);
    for (const quote of quotes) {
      expect(quote.length).toBeLessThanOrEqual(1_300);
      for (const line of quote.split(/\n|…/)) expect(flat, `seed ${seed}`).toContain(line.trim());
    }
    // The first and last word that make a place of it are there.
    const found = quotes.join(" ");
    const unique = wanted.split(" ").filter((word) => /^w\d+$/.test(word));
    if (quotes.length > 0) for (const word of unique) expect(found.split(/\s|…/), `seed ${seed}: ${word}`).toContain(word);
  }
});

describe("besideFileQuotes", () => {
  const refusal = { answerType: "insufficient_evidence" as const, paragraphs: [{ text: "No.", citations: [] }] };
  const answer = { answerType: "grounded" as const, paragraphs: [{ text: "Fact.", citations: ["[1]"] }] };

  it("says the company has nothing when only the file answers, and leaves everything else as it is", () => {
    expect(besideFileQuotes(refusal, ["Payment is due."])).toEqual({
      answerType: "grounded",
      paragraphs: [{ text: NO_COMPANY_DOCUMENT_TEXT, citations: [], kind: "missing_part" }],
    });
    expect(besideFileQuotes(refusal, [])).toBe(refusal);
    expect(besideFileQuotes(answer, ["Payment is due."])).toBe(answer);
  });

  it("uses words a later turn's refusal check knows, since it reads them as history", () => {
    expect(modelSignalsInsufficientEvidence(NO_COMPANY_DOCUMENT_TEXT)).toBe(true);
  });
});
