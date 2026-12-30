import { describe, expect, it } from "vitest";

import { loadBrightwellCorpus } from "../eval/brightwell-corpus";
import { BRIGHTWELL_SILENT_LOSS_FILE, loadBrightwellQuestions } from "../eval/brightwell-questions";
import type { CitedRetrievalResult, GroundedAnswerParagraph } from "./contract";
import { takeCalculation, workedOutParagraph } from "./worked-out";

const PAGING =
  "On-call engineers must acknowledge a page within **10 minutes**. A page that is not acknowledged is sent to the secondary after 10 minutes. If the secondary does not acknowledge within a further 10 minutes, the page goes to the engineering manager of the owning team.";
const [ACKNOWLEDGE, SECONDARY, MANAGER] = PAGING.split(/(?<=\.)\s/);
const PAGE_QUESTION = "If nobody picks up a page, how many minutes after it was first sent does it reach the engineering manager?";

/** Each text is a passage, [1] first. "Document|text" names its document; without one, all are of the same. */
function evidenceOf(texts: string[]): CitedRetrievalResult[] {
  return texts.map((entry, index) => {
    const [text, documentId = "policy"] = entry.split("|doc:");
    return {
      rank: index + 1,
      score: 0.9,
      chunkId: `${documentId}__body__00${index}`,
      source: documentId,
      section: "Body",
      text,
      tokenEstimate: 1,
      citationLabel: `[${index + 1}]`,
      documentId,
    };
  });
}

/** The result for passages quoted whole, unless `shown` names what the answer quotes. */
function work(line: string, question: string, texts: string[], shown?: Array<[string, number]>) {
  const evidence = evidenceOf(texts);
  const paragraphs: GroundedAnswerParagraph[] = (shown ?? evidence.map((item, at): [string, number] => [item.text, at + 1])).map(
    ([text, label]) => ({ text, citations: [`[${label}]`] }),
  );
  return workedOutParagraph(line, question, paragraphs, evidence);
}

describe("a figure worked out from cited ones", () => {
  const TOTAL = "How long does it take in total?";
  const REVIEW = "The review takes 5 days.";
  const SIGNING = "Signing takes 2 days.";

  it("adds two figures the answer quotes, cites them and writes the sum itself", () => {
    expect(work("CALC: 10 minutes [1] + 10 minutes [1]", PAGE_QUESTION, [PAGING], [[SECONDARY, 1], [MANAGER, 1]])).toEqual({
      text: "Worked out from the figures above: 10 minutes + 10 minutes = 20 minutes.",
      citations: ["[1]"],
      kind: "worked_out",
    });
  });

  it.each([
    ["adds unlike figures from two passages of one document", "CALC: 18 weeks [1] + 4 weeks [2]", "How many weeks is it in total?",
      ["Each eligible parent receives 18 weeks of parental leave.", "For the first 4 weeks back, you can work a 60% schedule."], "18 weeks + 4 weeks = 22 weeks", ["[1]", "[2]"]],
    ["reads a figure joined by a hyphen", "CALC: 30 days [1] + 15-day [2]", "How many days after the invoice date does the late fee start?",
      ["Payment is due 30 days after the invoice date.", "An invoice that is not paid by its due date enters a 15-day grace period."], "30 days + 15 days = 45 days", ["[1]", "[2]"]],
    ["multiplies a rate by the count it's paid for and keeps the limit", "CALC: $2,500 [1] x 5 referral payouts [2]", "What is the most I can earn in a year?",
      ["Referrals earn a flat payout of $2,500 for each new customer.", "You can earn at most 5 referral payouts in a calendar year."], "$2,500 × 5 referral payouts = at most $12,500", ["[1]", "[2]"]],
    ["multiplies the other way round", "CALC: 3 weeks [2] x $400 [1]", "How much is it for the longest run?",
      ["Engineers receive a stipend of **$400 a week** for being on call.", "A run lasts 3 weeks."], "$400 × 3 weeks = $1,200", ["[1]", "[2]"]],
    ["subtracts", "CALC: 30 days [1] - 12 days [2]", "How many days are left after that?",
      ["The whole review takes 30 days.", "Its first stage takes 12 days."], "30 days - 12 days = 18 days", ["[1]", "[2]"]],
    ["does exact decimals", "CALC: 0.1 hours [1] + 0.2 hours [2]", "How long does it take in total?",
      ["The first check takes 0.1 hours.", "The second check takes 0.2 hours."], "0.1 hours + 0.2 hours = 0.3 hours", ["[1]", "[2]"]],
    ["keeps cents", "CALC: €1,250.50 [1] + €99.75 [2]", "How much is it in total?",
      ["The kit costs €1,250.50.", "Delivery costs €99.75."], "€1,250.50 + €99.75 = €1,350.25", ["[1]", "[2]"]],
    ["says one in the singular", "CALC: 3 days [1] - 2 days [2]", "How many days are left?",
      ["The window is open for 3 days.", "The check takes 2 days."], "3 days - 2 days = 1 day", ["[1]", "[2]"]],
    ["keeps the kind of day", "CALC: 5 business days [1] + 2 business days [2]", "How many days is it in total?",
      ["The review takes 5 business days.", "Signing takes 2 business days."], "5 business days + 2 business days = 7 business days", ["[1]", "[2]"]],
  ])("%s", (_label, line, question, texts, sum, citations) => {
    expect(work(line, question, texts)).toEqual({ text: `Worked out from the figures above: ${sum}.`, citations, kind: "worked_out" });
  });

  it("is there for the pair the refusals below start from", () => {
    expect(work("CALC: 5 days [1] + 2 days [2]", TOTAL, [REVIEW, SIGNING])?.text).toContain("= 7 days");
  });

  it.each([
    ["a result the model wrote", "CALC: 5 days [1] + 2 days [2] = 7 days", TOTAL, [REVIEW, SIGNING]],
    ["words around the figures", "CALC: about 5 days [1] + 2 days [2]", TOTAL, [REVIEW, SIGNING]],
    ["division", "CALC: 5 days [1] / 2 days [2]", TOTAL, [REVIEW, SIGNING]],
    ["three figures", "CALC: 5 days [1] + 2 days [2] + 2 days [2]", TOTAL, [REVIEW, SIGNING]],
    ["a figure without its label", "CALC: 5 days + 2 days [2]", TOTAL, [REVIEW, SIGNING]],
    ["a label this turn doesn't have", "CALC: 5 days [1] + 2 days [7]", TOTAL, [REVIEW, SIGNING]],
    ["a figure its passage doesn't hold", "CALC: 6 days [1] + 2 days [2]", TOTAL, [REVIEW, SIGNING]],
    ["a figure under the other one's label", "CALC: 5 days [2] + 2 days [1]", TOTAL, [REVIEW, SIGNING]],
    ["a figure that is part of a longer one", "CALC: 5 days [1] + 2 days [2]", TOTAL, ["The review takes 1.5 days.", SIGNING]],
    ["days and business days", "CALC: 5 business days [1] + 2 days [2]", TOTAL, ["The review takes 5 business days.", SIGNING]],
    ["business days named only as days", "CALC: 5 days [1] + 2 days [2]", TOTAL, ["The review takes 5 business days.", SIGNING]],
    ["days and weeks", "CALC: 5 days [1] + 2 weeks [2]", TOTAL, [REVIEW, "Signing takes 2 weeks."]],
    ["two currencies", "CALC: $5 [1] + €2 [2]", "How much is it in total?", ["The kit costs $5.", "Delivery costs €2."]],
    ["Canadian and US dollars", "CALC: $5 [1] + $2 [2]", "How much is it in total?", ["The kit costs CA$5.", "Delivery costs $2."]],
    ["millions named only by their number", "CALC: $5 [1] + $2 [2]", "How much is it in total?", ["The deal costs $5 million.", "Delivery costs $2."]],
    ["percentages", "CALC: 5% [1] + 2% [2]", "How much is it in total?", ["The fee is 5%.", "The surcharge is 2%."]],
    ["a range", "CALC: 5 days [1] + 2 days [2]", TOTAL, ["The review takes 3 to 5 days.", SIGNING]],
    ["a range between two figures", "CALC: 5 days [1] + 2 days [2]", TOTAL, ["The review takes between 3 and 5 days.", SIGNING]],
    ["the start of a range", "CALC: 5 days [1] + 2 days [2]", TOTAL, ["The review takes 5 days to 9 days.", SIGNING]],
    ["an average", "CALC: 5 days [1] + 2 days [2]", TOTAL, ["The review takes an average of 5 days.", SIGNING]],
    ["an estimate", "CALC: 5 days [1] + 2 days [2]", TOTAL, ["The review takes about 5 days.", SIGNING]],
    ["how often something happens", "CALC: 5 days [1] + 2 days [2]", TOTAL, ["The review runs every 5 days.", SIGNING]],
    ["a lower and an upper limit", "CALC: 5 days [1] + 2 days [2]", TOTAL, ["The review takes at least 5 days.", "Signing takes up to 2 days."]],
    ["a limit taken away", "CALC: 5 days [1] - 2 days [2]", "How many days are left?", ["The review takes up to 5 days.", SIGNING]],
    ["nothing left", "CALC: 2 days [1] - 5 days [2]", "How many days are left?", ["The review takes 2 days.", "Signing takes 5 days."]],
    ["two documents, an old and a new policy among them", "CALC: 5 days [1] + 2 days [2]", TOTAL, [REVIEW, `${SIGNING}|doc:policy-2025`]],
    ["one figure stated twice", "CALC: 5 days [1] + 5 days [2]", TOTAL, [REVIEW, "Plan 5 days for the review."]],
    ["one sentence that two passages share", "CALC: 5 days [1] + 5 days [2]", TOTAL, ["It takes a further 5 days.", "It takes a further 5 days."]],
    ["one figure used twice", "CALC: 5 days [1] + 5 days [1]", TOTAL, ["It takes a further 5 days."]],
    ["two rows of a table", "CALC: 5 days [1] + 2 days [1]", TOTAL, ["| Priority | Target |\n| --- | --- |\n| High | 5 days |\n| Low | 2 days |"]],
    ["two bullets of a list", "CALC: 5 days [1] + 2 days [1]", TOTAL, ["The target depends on the ticket:\n\n- Normal tickets take 5 days.\n- Urgent tickets take 2 days."]],
    ["an alternative", "CALC: 5 days [1] + 2 days [2]", TOTAL, ["The review takes 5 days, or 9 days in December.", SIGNING]],
    ["a choice between the two", "CALC: 5 days [1] + 2 days [1]", TOTAL, ["The review takes 5 days or, if it's urgent, 2 days."]],
    ["a rule that was replaced", "CALC: 5 days [1] + 2 days [2]", TOTAL, ["The review previously took 5 days.", SIGNING]],
    ["an exception to the rule", "CALC: 5 days [1] + 2 days [2]", TOTAL, [REVIEW, "Urgent reviews take 2 days instead."]],
    ["two places", "CALC: 25 days [1] + 21 days [1]", TOTAL, ["Staff in Dublin get 25 days. Staff in Denver get 21 days."]],
    ["two places that open their sentences", "CALC: 25 days [1] + 21 days [1]", TOTAL, ["Leave differs in Dublin and Denver. Dublin staff get 25 days. Denver staff get 21 days."]],
    ["two priorities", "CALC: 4 hours [1] + 8 hours [1]", TOTAL, ["P1 tickets get a reply in 4 hours. P2 tickets get a reply in 8 hours."]],
    ["a question that asks for no figure", "CALC: 5 days [1] + 2 days [2]", "Who approves the review?", [REVIEW, SIGNING]],
    ["a question that asks for another unit", "CALC: 5 days [1] + 2 days [2]", "How many weeks does it take?", [REVIEW, SIGNING]],
    ["a sum the answer already states", "CALC: 5 days [1] + 2 days [2]", TOTAL, [REVIEW, SIGNING, "It takes 7 days in all."]],
    ["a count that isn't what the rate is paid for", "CALC: $400 [1] x 3 pages [2]", "How much is it?", ["The stipend is $400 a week.", "An engineer got 3 pages."]],
    ["a figure that is no rate", "CALC: $400 [1] x 3 weeks [2]", "How much is it?", ["The kit costs $400.", "A run lasts 3 weeks."]],
    ["a rate per business day and plain days", "CALC: $40 [1] x 3 days [2]", "How much is it?", ["The allowance is $40 per business day.", "A trip lasts 3 days."]],
    ["a figure that repeats", "CALC: 5 days [1] + 2 days [2]", TOTAL, [REVIEW, "Signing takes 2 days a week."]],
    ["a count that repeats", "CALC: $40 [1] x 3 days [2]", "How much is it?", ["The allowance is $40 a day.", "Travel takes 3 days a week."]],
    ["a lowest rate and a highest count", "CALC: $40 [1] x 3 days [2]", "How much is it?", ["The allowance is at least $40 a day.", "A trip lasts up to 3 days."]],
    ["a year", "CALC: $400 [1] x 2027 weeks [2]", "How much is it?", ["The stipend is $400 a week.", "It started in 2027."]],
  ])("refuses %s", (_label, line, question, texts) => {
    expect(work(line, question, texts)).toBeNull();
  });

  it("needs both figures in what the answer shows, not only in the passage", () => {
    expect(work("CALC: 10 minutes [1] + 10 minutes [1]", PAGE_QUESTION, [PAGING], [[SECONDARY, 1]])).toBeNull();
    // A row quoted without its header reads as words, but it's still a table's.
    const table = "| Step | Time |\n| --- | --- |\n| The review | 5 days |";
    expect(work("CALC: 5 days [1] + 2 days [2]", TOTAL, [table, SIGNING], [["The review | 5 days", 1], [SIGNING, 2]])).toBeNull();
    // The same rule said twice: nothing says one time comes after the other.
    expect(work("CALC: 10 minutes [1] + 10 minutes [1]", PAGE_QUESTION, [PAGING], [[ACKNOWLEDGE, 1], [SECONDARY, 1]])).toBeNull();
  });
});

describe("the tuning questions whose figure no document states", () => {
  const corpus = new Map(loadBrightwellCorpus().map((document) => [document.documentId, document.text]));
  const questions = loadBrightwellQuestions(BRIGHTWELL_SILENT_LOSS_FILE).questions;

  it.each([
    ["bs011", "CALC: 2 hours [1] + 2 hours [1]", "4 hours"],
    ["bs012", "CALC: 10 minutes [1] + 10 minutes [1]", "20 minutes"],
    ["bs013", "CALC: $2,500 [1] x 5 referral payouts [1]", "at most $12,500"],
    ["bs014", "CALC: 18 weeks [1] + 4 weeks [1]", "22 weeks"],
    ["bs015", "CALC: 30 days [1] + 15-day [1]", "45 days"],
  ])("%s is worked out from its real document", (id, line, result) => {
    const { query, evidence } = questions.find((question) => question.questionId === id)!;
    const shown = evidence.map(({ quote }): [string, number] => [quote, 1]);
    expect(work(line, query, [corpus.get(evidence[0].documentId)!], shown)?.text).toMatch(new RegExp(`= ${result.replace("$", "\\$")}\\.$`));
  });
});

describe("takeCalculation", () => {
  const LINE = "CALC: 5 days [1] + 2 days [2]";

  it("takes the line out wherever it stands and leaves the rest as it was", () => {
    expect(takeCalculation(`A. [1]\n\nB. [2]\n\n${LINE}`)).toEqual({ draft: "A. [1]\n\nB. [2]", calculation: LINE });
    expect(takeCalculation(`A. [1]\n${LINE}\n\nB. [2]`)).toEqual({ draft: "A. [1]\n\nB. [2]", calculation: LINE });
    expect(takeCalculation(`A. [1]\n\n- **${LINE}**\n\nB. [2]`).draft).toBe("A. [1]\n\nB. [2]");
  });

  it("proposes nothing when a draft has two of them, or none", () => {
    expect(takeCalculation(`A. [1]\n\n${LINE}\n\n${LINE}`)).toEqual({ draft: "A. [1]", calculation: null });
    expect(takeCalculation("A. [1]\n\nB. [2]\n")).toEqual({ draft: "A. [1]\n\nB. [2]\n", calculation: null });
  });

  it("keeps a draft that is nothing else, which then fails grounding like any other", () => {
    expect(takeCalculation(LINE)).toEqual({ draft: LINE, calculation: LINE });
  });
});
