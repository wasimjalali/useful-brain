import { describe, expect, it } from "vitest";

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
    ["a whole sentence, wrapped in the file", "Late payments carry interest of 2.5% a month.", "Late payments carry interest of 2.5% a month."],
    ["a piece that leaves out the not before it", "share customer data with third parties", "2. The supplier must not share customer data with third parties."],
    ["a copy that lost a sign", "Hosting $1,200", "| Hosting | -$1,200 |"],
    ["other case and punctuation", "PAYMENT IS DUE, within 60 days", "1. Payment is due within 60 days of the invoice date."],
    ["a sentence with an abbreviation", "approx 5 years of records", "It keeps approx. 5 years of records."],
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
      "1. Payment is due within 60 days of the invoice date. Late payments carry interest of 2.5% a month.",
      "| Support | $300 |",
    ]);
    const many = Array.from({ length: 9 }, (_, n) => `Rule number ${n} stands here.`);
    expect(quotesFromFile(many.join("\n\n"), many)).toHaveLength(6);
  });

  it("cuts a text without sentences at a word and says so", () => {
    const text = `start ${"word ".repeat(600)}end`;
    const [quote] = quotesFromFile(text, ["start word"]);
    expect(quote.length).toBeLessThanOrEqual(MAX_FILE_QUOTE_CHARS + 1);
    expect(quote).toMatch(/^start word .*word…$/);
  });

  it("reads a file made to be slow: the same words again and again, with and without sentences", () => {
    const sentences = "The fee is 5 dollars. ".repeat(4_500);
    expect(quotesFromFile(sentences, Array(6).fill("The fee is 5 dollars."))).toEqual(["The fee is 5 dollars."]);
    expect(quotesFromFile("a ".repeat(50_000), Array(6).fill("a a a"))).toEqual([expect.stringMatching(/^a a .*a…$/)]);
  });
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
