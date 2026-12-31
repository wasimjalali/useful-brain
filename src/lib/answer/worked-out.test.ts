import { describe, expect, it } from "vitest";

import { loadBrightwellCorpus } from "../eval/brightwell-corpus";
import { BRIGHTWELL_COMBINED_FILE, BRIGHTWELL_SILENT_LOSS_FILE, loadBrightwellQuestions } from "../eval/brightwell-questions";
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
  const TOTAL = "How long do review and signing take in total?";
  const CHAIN = "The review takes 5 days. Signing takes a further 2 days.";
  const ADD = "CALC: 5 days [1] + 2 days [1]";
  const LEFT = "How many days are left?";
  const PART = "Data is kept for 60 days. The first 20 days of that period are for export.";
  const TAKE = "CALC: 60 days [1] - 20 days [1]";
  const COST = "How much is it in total with delivery, for a trip?";
  const RATE = "The allowance is $40 a day.";
  const TRIP = "A trip lasts 3 days.";
  const TIMES = "CALC: $40 [1] x 3 days [2]";

  it("adds two figures the answer quotes, cites them and writes the sum itself", () => {
    expect(work("CALC: 10 minutes [1] + 10 minutes [1]", PAGE_QUESTION, [PAGING], [[SECONDARY, 1], [MANAGER, 1]])).toEqual({
      text: "Worked out from the figures above: 10 minutes + 10 minutes = 20 minutes.",
      citations: ["[1]"],
      kind: "worked_out",
    });
  });

  it.each([
    ["adds unlike figures", ADD, TOTAL, [CHAIN], "5 days + 2 days = 7 days", ["[1]"]],
    ["adds the next steps of a list", "CALC: 2 hours [1] + 3 hours [1]", TOTAL, ["1. **It runs at 5% for 2 hours.**\n\n2. It then runs at 25% for\n   another 3 hours."], "2 hours + 3 hours = 5 hours", ["[1]"]],
    ["keeps the kind of day", "CALC: 5 business days [1] + 2 business days [1]", TOTAL, ["The review takes 5 business days. Signing takes an additional 2 business days."], "5 business days + 2 business days = 7 business days", ["[1]"]],
    ["does exact decimals", "CALC: 0.1 hours [1] + 0.2 hours [1]", TOTAL, ["The check takes 0.1 hours. Signing takes a further 0.2 hours."], "0.1 hours + 0.2 hours = 0.3 hours", ["[1]"]],
    ["keeps cents", "CALC: €1,250.50 [1] + €99.75 [1]", COST, ["The kit costs €1,250.50. Delivery costs an extra €99.75."], "€1,250.50 + €99.75 = €1,350.25", ["[1]"]],
    ["takes a part away", TAKE, LEFT, [PART], "60 days - 20 days = 40 days", ["[1]"]],
    ["says one in the singular", "CALC: 3 days [1] - 2 days [1]", LEFT, ["It stays open for 3 days. The first 2 days of that window are for staff."], "3 days - 2 days = 1 day", ["[1]"]],
    ["multiplies a rate by the count it's paid for", TIMES, COST, [RATE, TRIP], "$40 × 3 days = $120", ["[1]", "[2]"]],
    ["multiplies the other way round", "CALC: 3 days [2] x $40 [1]", COST, [RATE, TRIP], "$40 × 3 days = $120", ["[1]", "[2]"]],
    ["keeps a limit", "CALC: $2,500 [1] x 5 referral payouts [2]", "What is the most I can earn in a year?", ["Referrals earn a flat payout of $2,500 for each new customer.", "You can earn at most 5 referral payouts in a calendar year."], "$2,500 × 5 referral payouts = at most $12,500", ["[1]", "[2]"]],
  ])("%s", (_label, line, question, texts, sum, citations) => {
    expect(work(line, question, texts)).toEqual({ text: `Worked out from the figures above: ${sum}.`, citations, kind: "worked_out" });
  });

  it.each([
    ["bold", `**${ADD}**`],
    ["bold on its first word", "**CALC:** 5 days [1] + 2 days [1]"],
    ["backticks", `\`${ADD}\``],
    ["a final full stop", `${ADD}.`],
    ["a list number", `3. ${ADD}`],
    ["no spaces around the sign", "CALC: 5 days[1]+2 days[1]"],
  ])("reads the line in %s", (_label, line) => {
    expect(work(line, TOTAL, [CHAIN])?.text).toContain("= 7 days");
  });

  it.each([
    // The line
    ["a result the model wrote", `${ADD} = 7 days`, TOTAL, [CHAIN]],
    ["words around the figures", "CALC: about 5 days [1] + 2 days [1]", TOTAL, [CHAIN]],
    ["division", "CALC: 5 days [1] / 2 days [1]", TOTAL, [CHAIN]],
    ["three figures", `${ADD} + 2 days [1]`, TOTAL, [CHAIN]],
    ["a figure without its label", "CALC: 5 days + 2 days [1]", TOTAL, [CHAIN]],
    ["a label this turn doesn't have", "CALC: 5 days [1] + 2 days [7]", TOTAL, [CHAIN]],
    ["a figure its passage doesn't hold", "CALC: 6 days [1] + 2 days [1]", TOTAL, [CHAIN]],
    // The figures
    ["a piece of a longer figure", ADD, TOTAL, [CHAIN.replace("5 days", "for 1.5 days")]],
    ["business days named only as days", ADD, TOTAL, [CHAIN.replaceAll("days", "business days")]],
    ["days and business days", "CALC: 5 days [1] + 2 business days [1]", TOTAL, [CHAIN.replace("2 days", "2 business days")]],
    ["two currencies", "CALC: $5 [1] + €2 [1]", COST, ["The kit costs $5. Delivery costs a further €2."]],
    ["Canadian dollars named only by their sign", "CALC: $5 [1] + $2 [1]", COST, ["The kit costs CA$5. Delivery costs a further $2."]],
    ["millions named only by their number", "CALC: $5 [1] + $2 [1]", COST, ["The deal costs $5 million. Delivery costs a further $2."]],
    ["percentages", "CALC: 5% [1] + 2% [1]", COST, ["The fee is 5%. The surcharge is a further 2%."]],
    ["a range", ADD, TOTAL, [CHAIN.replace("5 days", "3 to 5 days")]],
    ["the start of a range", ADD, TOTAL, [CHAIN.replace("5 days", "5 days to 9 days")]],
    ["the start of a range of money", "CALC: $5 [1] + $2 [1]", COST, ["The kit costs $5-10. Delivery costs a further $2."]],
    ["an estimate", ADD, TOTAL, [CHAIN.replace("5 days", "about 5 days")]],
    ["an estimate cut at its full stop", ADD, TOTAL, [CHAIN.replace("5 days", "approx. 5 days")]],
    ["an average", ADD, TOTAL, [CHAIN.replace("5 days", "5 days on average")]],
    ["an open limit", ADD, TOTAL, [CHAIN.replace("5 days", "5 days or more")]],
    ["a limit", ADD, TOTAL, [CHAIN.replace("5 days", "at least 5 days")]],
    ["a lowest value", ADD, TOTAL, [CHAIN.replace("5 days", "a minimum of 5 days")]],
    ["a limit on top", ADD, TOTAL, [CHAIN.replace("a further", "up to a further")]],
    ["a figure on top that's only possible", ADD, TOTAL, [CHAIN.replace("takes a further", "may take a further")]],
    ["a first figure that's only possible", ADD, TOTAL, [CHAIN.replace("takes 5", "can take 5")]],
    ["a figure on top somebody can approve", ADD, TOTAL, [CHAIN.replace("takes a further", "leads can approve an extra")]],
    ["a figure that isn't on top", ADD, TOTAL, [CHAIN.replace("takes a further", "is not an additional")]],
    ["a figure on top that's denied", ADD, TOTAL, [CHAIN.replace("takes a further", "does not take a further")]],
    ["how often something happens", ADD, TOTAL, [CHAIN.replace("takes 5 days", "runs every 5 days")]],
    ["a figure that repeats", ADD, TOTAL, [CHAIN.replace("2 days", "2 days a week")]],
    ["an amount on top that repeats", "CALC: $50 [1] + $20 [1]", COST, ["The kit costs $50. Support costs an extra $20 a month."]],
    ["a first figure that repeats", ADD, TOTAL, [CHAIN.replace("5 days", "5 days a week")]],
    ["a monthly amount", "CALC: $50 [1] + $20 [1]", COST, ["The plan costs $50 monthly. Delivery costs an extra $20."]],
    ["a rule that was replaced", ADD, TOTAL, [CHAIN.replace("takes 5", "previously took 5")]],
    ["an exception", ADD, TOTAL, [CHAIN.replace("further 2 days", "further 2 days, except in December")]],
    // Whether they belong together
    ["a later step", ADD, TOTAL, [`${CHAIN} Filing takes 3 days.`]],
    ["a later step when the question names none", ADD, "How long does the approval take in total?", [`${CHAIN} Filing takes 3 days.`]],
    ["an earlier step", ADD, TOTAL, [`Filing takes 3 days. ${CHAIN}`]],
    ["a later step in another unit", ADD, TOTAL, [`${CHAIN} Filing takes 4 hours.`]],
    ["a later step in words", ADD, TOTAL, [`${CHAIN} Filing takes fifteen days.`]],
    ["a later step as long as the first", ADD, TOTAL, [`${CHAIN} Filing takes 5 days.`]],
    ["an earlier step as long as the first", ADD, TOTAL, [`Filing takes 5 days. ${CHAIN}`]],
    ["a like step as long as the first", ADD, "How long do the reviews and signing take?", [`The security review takes 5 days. Legal review takes 5 days. Signing takes a further 2 days.`]],
    ["a step in between as long as the first", ADD, TOTAL, [CHAIN.replace(". ", ". Filing takes 5 days. ")]],
    ["a step in between as long as the first, in words", ADD, TOTAL, [CHAIN.replace(". ", ". Filing takes five days. ")]],
    ["a first figure that is a step on top itself", ADD, TOTAL, [CHAIN.replace("The", "Another")]],
    ["a later step without a time", ADD, TOTAL, [`${CHAIN} Filing is another step.`]],
    ["an earlier time of the same thing", ADD, TOTAL, [`The review opens within 3 days. ${CHAIN}`]],
    ["an equal step in one item with the first", ADD, TOTAL, ["1. The review takes 5 days. Filing takes 5 days.\n2. Signing takes a further 2 days."]],
    ["an equal item in between, in words", ADD, TOTAL, ["1. The review takes 5 days.\n2. Filing takes five days.\n3. Signing takes a further 2 days."]],
    ["a later step of a list", ADD, TOTAL, ["1. The review takes 5 days.\n2. Signing takes a further 2 days.\n3. Filing takes 3 days."]],
    ["a later cost", "CALC: $50 [1] + $20 [1]", COST, ["The kit costs $50. Delivery costs an extra $20. Setup costs $30."]],
    ["an extra for someone else", "CALC: 20 days [1] + 5 days [1]", "How many days of annual leave do I get in total?", ["Annual leave is 20 days. Managers get an additional 5 days."]],
    ["an extra for someone else, worded as time", "CALC: 20 days [1] + 5 days [1]", "How many days of annual leave do I get in total?", ["Annual leave is 20 days. Leave for managers lasts an additional 5 days."]],
    ["an extra for some of them", "CALC: 20 days [1] + 5 days [1]", "How many days of annual leave do staff get in total?", ["Annual leave is 20 days. Staff who manage people wait for an additional 5 days."]],
    ["an extra for someone else, named last", "CALC: 20 days [1] + 5 days [1]", "How many days is annual leave in total?", ["Annual leave is 20 days. Leave lasts an additional 5 days for managers."]],
    ["an extra for a special case", "CALC: 30 days [1] + 60 days [1]", "How many days does a request take in total?", ["Requests are answered within 30 days. A complex request takes an additional 60 days."]],
    ["a condition behind the figure on top", ADD, TOTAL, [CHAIN.replace("further 2 days", "further 2 days, if legal asks")]],
    ["two figures with nothing that says one follows the other", ADD, TOTAL, [CHAIN.replace("a further ", "")]],
    ["one rule said twice", "CALC: 5 days [1] + 5 days [1]", TOTAL, ["The review takes 5 days. Plan for 5 days."]],
    ["a figure used twice", "CALC: 2 days [1] + 2 days [1]", TOTAL, [CHAIN]],
    ["a figure on top of one in another paragraph", ADD, TOTAL, [CHAIN.replace(". ", ".\n\n")]],
    ["a figure on top of one in another passage", "CALC: 5 days [1] + 2 days [2]", TOTAL, CHAIN.split(/(?<=\.) /)],
    ["a later sentence of another passage", "CALC: 5 days [1] + 2 days [2]", TOTAL, ["The review takes 5 days.", "Setup is quick. Signing takes a further 2 days."]],
    ["a figure on top of one that comes after it", ADD, TOTAL, ["Signing takes a further 2 days. The review takes 5 days."]],
    ["a second figure beside the one on top", ADD, TOTAL, [CHAIN.replace("further 2 days", "further 2 days, the filing 4 days")]],
    ["another step in between", ADD, TOTAL, [CHAIN.replace(". ", ". The check takes 1 day. ")]],
    ["another step in between, in another unit", ADD, TOTAL, [CHAIN.replace(". ", ". The check takes 4 hours. ")]],
    ["another step in between, in words", ADD, TOTAL, [CHAIN.replace(". ", ". The check takes three days. ")]],
    ["an equal step in between", "CALC: 5 days [1] + 5 days [1]", TOTAL, ["The review takes 5 days. The check takes a further 5 days. Tests run. Signing takes a further 5 days."],
      [["The review takes 5 days.", 1], ["Signing takes a further 5 days.", 1]]],
    ["the last two steps of three", "CALC: 2 days [1] + 1 day [1]", TOTAL, [`${CHAIN} Filing takes a further 1 day.`]],
    ["a later step the question is about", "CALC: 10 minutes [1] + 10 minutes [1]", "How many minutes until a page reaches the VP Engineering?",
      [`${PAGING} If that still gets no response, it goes to the VP Engineering.`]],
    ["an earlier step the question is about", ADD, "How long does it take from the kickoff?", [`The kickoff comes first. ${CHAIN}`]],
    ["a figure that belongs to somewhere else", ADD, TOTAL, [CHAIN.replace("Signing", "Signing in Dublin")]],
    ["a place that opens its sentence", ADD, "How long do review and Dublin take in total?", [`We work in Dublin. ${CHAIN.replace("Signing", "Dublin")}`]],
    ["a plan's code", ADD, TOTAL, [CHAIN.replace("The review", "P1 review")]],
    ["two parts of one sentence", "CALC: 60 days [1] + 10 days [1]", "How many days after the invoice date is service suspended?",
      ["If an account is overdue for 60 days, the customer gets a further 10 days."]],
    ["rows of a table", ADD, TOTAL, ["| Step | Time |\n| --- | --- |\n| Review | takes 5 days |\n| Signing | takes a further 2 days |"]],
    // Taking away
    ["a difference nobody asked for", TAKE, TOTAL, [PART]],
    ["a figure that isn't part of the other", TAKE, LEFT, ["Data is kept for 60 days. Quotes are valid for 20 days."]],
    ["a part larger than the whole", "CALC: 30 days [1] - 60 days [1]", LEFT, ["Data is kept for 30 days. The first 60 days of that period are for export."]],
    ["a part added to its whole", "CALC: 60 days [1] + 20 days [1]", TOTAL, [PART]],
    // Multiplying
    ["a rate and a count of two documents", TIMES, COST, [RATE, `${TRIP}|doc:policy-2025`]],
    ["a count that isn't what the rate is paid for", "CALC: $40 [1] x 3 pages [2]", COST, [RATE, "A report is 3 pages of text, for 3 pages."]],
    ["a count of something unrelated", TIMES, "How much is the allowance in total?", [RATE, "Parental leave lasts 3 days."]],
    ["a deadline", TIMES, COST, [RATE, "A trip is claimed within 3 days."]],
    ["a rate for each person", TIMES, COST, [RATE.replace("a day", "a day for each person"), TRIP]],
    ["a rate each person gets", TIMES, COST, [`Each person's cost is $40 a day.`, TRIP]],
    ["a figure that is no rate", TIMES, COST, ["The kit costs $40.", TRIP]],
    ["a rate per business day and plain days", TIMES, COST, [RATE.replace("a day", "per business day"), TRIP]],
    ["a rate for every two", TIMES, COST, [RATE.replace("a day", "every two days"), TRIP]],
    ["a rate for every other one", TIMES, COST, [RATE.replace("a day", "every other day"), TRIP]],
    ["a rate in a table", TIMES, COST, ["| item | rule |\n| --- | --- |\n| meals | the allowance is $40 a day |", TRIP], [["meals | the allowance is $40 a day", 1], [TRIP, 2]]],
    ["a count that repeats", TIMES, COST, [RATE, "A trip takes 3 days a week."]],
    ["a lowest rate", TIMES, COST, [RATE.replace("$40", "at least $40"), TRIP]],
    ["two rates in one sentence", TIMES, COST, ["The allowance is $40 a day, and $60 in summer.", TRIP]],
    ["two counts in one sentence", TIMES, COST, [RATE, "A trip lasts 3 days and training 5 days."]],
    // The question
    ["a question that asks for no figure", ADD, "Who approves review and signing?", [CHAIN]],
    ["a question that asks for another unit", ADD, "How many weeks do review and signing take?", [CHAIN]],
    ["a sum the answer already states", ADD, TOTAL, [CHAIN, "It takes 7 days in all."]],
  ] as Array<[string, string, string, string[], Array<[string, number]>?]>)("refuses %s", (_label, line, question, texts, shown) => {
    expect(work(line, question, texts, shown)).toBeNull();
  });

  it("adds an extra to the case the question asks about", () => {
    const texts = ["Requests are answered within 30 days. A complex request takes an additional 60 days."];
    expect(work("CALC: 30 days [1] + 60 days [1]", "How many days can a complex request take in total?", texts)?.text).toContain("= 90 days");
  });

  it("isn't stopped by a longer figure that ends in the result", () => {
    expect(work(ADD, TOTAL, [CHAIN, "Archiving takes 17 days."])?.text).toContain("= 7 days");
  });

  it("needs both figures in what the answer shows, not only in the passage", () => {
    expect(work("CALC: 10 minutes [1] + 10 minutes [1]", PAGE_QUESTION, [PAGING], [[SECONDARY, 1]])).toBeNull();
    // "Within 10 minutes" and "after 10 minutes" are one rule said twice.
    expect(work("CALC: 10 minutes [1] + 10 minutes [1]", PAGE_QUESTION, [PAGING], [[ACKNOWLEDGE, 1], [SECONDARY, 1]])).toBeNull();
  });
});

describe("real documents", () => {
  const corpus = new Map(loadBrightwellCorpus().map((document) => [document.documentId, document.text]));
  const questions = [BRIGHTWELL_SILENT_LOSS_FILE, BRIGHTWELL_COMBINED_FILE].flatMap((file) => loadBrightwellQuestions(file).questions);
  const result = (id: string, line: string) => {
    const { query, evidence } = questions.find((question) => question.questionId === id)!;
    return work(line, query, [corpus.get(evidence[0].documentId)!], evidence.map(({ quote }): [string, number] => [quote, 1]))?.text;
  };

  it("work out the tuning questions whose sentences say that the figures belong together", () => {
    expect(result("bs011", "CALC: 2 hours [1] + 2 hours [1]")).toMatch(/= 4 hours\.$/);
    expect(result("bs012", "CALC: 10 minutes [1] + 10 minutes [1]")).toMatch(/= 20 minutes\.$/);
    expect(result("bs013", "CALC: $2,500 [1] x 5 referral payouts [1]")).toMatch(/= at most \$12,500\.$/);
    // Right sums whose sentences don't say so: 18 weeks of leave and "the first 4 weeks back", 30 days and "a 15-day grace period".
    expect(result("bs014", "CALC: 18 weeks [1] + 4 weeks [1]")).toBeUndefined();
    expect(result("bs015", "CALC: 30 days [1] + 15-day [1]")).toBeUndefined();
    expect(result("cq011", "CALC: 2 hours [1] + 2 hours [1]")).toMatch(/= 4 hours\.$/);
    // Overdue days count from the due date and notice days from the notice, and no text says the one follows the other.
    expect(result("cq012", "CALC: 60 days [1] + 10 days [1]")).toBeUndefined();
  });

  it.each([
    ["bw_finance_customer_invoicing_and_payment_terms", "How many days after the invoice date does Brightwell suspend service?", "60 days + 10 days"],
    ["bw_hr_employee_handbook", "I'm moving from Denver to Dublin. How many vacation days do I get in total this year?", "18 days + 24 days"],
    ["bw_hr_recruiting_and_interview_policy", "How much is the bonus if I refer an engineer?", "$3,000 + $2,000"],
    ["bw_executive_board_minutes_2026_q3", "How much does a non-employee director get paid in a year?", "$45,000 + $3,000"],
    ["bw_executive_board_reporting_calendar", "How much does a committee chair get in total?", "$45,000 + $12,000"],
    ["bw_legal_data_retention_policy", "How many days after the contract ends is the data gone?", "60 days + 30 days"],
    ["bw_engineering_on_call_rotation", "How many minutes until a page reaches the VP Engineering?", "10 minutes + 10 minutes"],
  ])("give no sum in %s for %s", (documentId, question, figures) => {
    const text = corpus.get(documentId);
    const [left, sign, right] = figures.split(/ ([+x]) /);
    // The figures as the document writes them, so that a refusal says something about the rule.
    for (const figure of [left, right]) expect(text?.replaceAll("*", "")).toContain(figure);
    expect(work(`CALC: ${left} [1] ${sign} ${right} [1]`, question, [text!])).toBeNull();
  });
});

describe("takeCalculation", () => {
  const LINE = "CALC: 5 days [1] + 2 days [2]";

  it("takes the line out wherever it stands and leaves the rest as it was", () => {
    expect(takeCalculation(`A. [1]\n\nB. [2]\n\n${LINE}`)).toEqual({ draft: "A. [1]\n\nB. [2]", calculation: LINE });
    expect(takeCalculation(`A. [1]\n${LINE}\n\nB. [2]`)).toEqual({ draft: "A. [1]\n\nB. [2]", calculation: LINE });
  });

  it.each([
    ["bold", `**${LINE}**`],
    ["a bold first word", "**CALC**: 5 days [1] + 2 days [2]"],
    ["a list item", `- ${LINE}`],
    ["a numbered item", `3. ${LINE}`],
    ["a code fence", `\`\`\`text\n${LINE}\n\`\`\``],
    ["lower case", LINE.toLowerCase()],
    ["no colon", LINE.replace(":", "")],
    ["two lines", LINE.replace(": ", ":\n")],
    ["words of its own", "CALC: add the two times above"],
  ])("leaves nothing of a line written as %s", (_label, line) => {
    expect(takeCalculation(`A. [1]\n\n${line}\n\nB. [2]`).draft).toBe("A. [1]\n\nB. [2]");
  });

  it.each([
    "Discounts above 20% need the CEO unless the CALC sheet says otherwise. [1]",
    "See the form. CALC: it has 3 fields + 2 notes. [1]",
    "Costs are on CALC: 5 lines + 2 notes. [1]",
    "CALC sheets are kept for 5 days. [1]",
    "Keep the sheet. [1] CALC sheets have 5 + 2 lines. [2]",
  ])("never cuts ordinary text: %s", (draft) => {
    expect(takeCalculation(draft)).toEqual({ draft, calculation: null });
  });

  it("keeps the quote under a line that holds only the word", () => {
    expect(takeCalculation("A. [1]\n\nCALC:\nThe sheet is kept for 5 days. [1]").draft).toBe("A. [1]\n\nThe sheet is kept for 5 days. [1]");
  });

  it("drops figures written behind a quote's label, and proposes nothing from them", () => {
    expect(takeCalculation(`A. [1]\n\nB. [2] ${LINE}`)).toEqual({ draft: "A. [1]\n\nB. [2]", calculation: null });
  });

  it("proposes nothing when a draft has two of them, or none", () => {
    expect(takeCalculation(`A. [1]\n\n${LINE}\n\n${LINE}`)).toEqual({ draft: "A. [1]", calculation: null });
    expect(takeCalculation("A. [1]\n\nB. [2]\n")).toEqual({ draft: "A. [1]\n\nB. [2]\n", calculation: null });
    expect(takeCalculation("We calculate it. [1]\n\nCalculations: see F-110. [2]").calculation).toBeNull();
  });

  it("keeps a draft that is nothing else, which then fails grounding like any other", () => {
    expect(takeCalculation(LINE)).toEqual({ draft: LINE, calculation: LINE });
  });
});
