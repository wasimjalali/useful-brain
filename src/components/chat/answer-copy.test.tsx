import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { AnswerParagraphView, SourceRefView } from "@/lib/contracts/chat-view";

import { AnswerText, FileWords } from "./answer";
import { answerCopy } from "./answer-copy";

const source = (n: number, document: string, section: string, documentId = document): SourceRefView => ({
  n,
  display: n,
  document,
  documentId,
  section,
});

function copyOf(paragraphs: AnswerParagraphView[], sources: SourceRefView[] = []) {
  const { container } = render(<AnswerText paragraphs={paragraphs} />);
  return answerCopy(container, sources);
}

describe("answerCopy", () => {
  it("gives the answer with the numbers on screen, then its sources in that order", () => {
    const text = copyOf(
      [
        { text: "You get **18 weeks** [7]. It starts after 6 months [3].", citations: [7, 3], display: { 7: 1, 3: 2 } },
        { text: "Ask HR first.", citations: [7], display: { 7: 1, 3: 2 } },
      ],
      [
        { ...source(7, "Parental Leave Policy", "Leave Entitlement"), display: 1 },
        { ...source(3, "Employee Handbook", "Eligibility"), display: 2 },
      ],
    );
    expect(text).toBe(
      [
        "You get 18 weeks [1]. It starts after 6 months [2].",
        "",
        "Ask HR first. [1]",
        "",
        "Sources",
        "[1] Parental Leave Policy, Leave Entitlement",
        "[2] Employee Handbook, Eligibility",
      ].join("\n"),
    );
  });

  it("lists a section once with all its numbers, and keeps two documents of one name apart", () => {
    const text = copyOf(
      [{ text: "A [1] B [2] C [3].", citations: [1, 2, 3] }],
      [source(1, "Leave Policy", "Pay", "doc_a"), source(2, "Leave Policy", "Pay", "doc_b"), source(3, "Leave Policy", "Pay", "doc_a")],
    );
    expect(text.split("Sources\n")[1]).toBe("[1] [3] Leave Policy, Pay\n[2] Leave Policy, Pay");
  });

  it("copies nothing the screen doesn't show: no link address, no number without a citation", () => {
    const text = copyOf([{ text: "See [the policy](https://internal.example/doc_1). [9]", citations: [] }]);
    expect(text).toBe("See the policy.");
  });

  it("keeps struck-through words marked, so an old price never reads as a live one", () => {
    expect(copyOf([{ text: "Now ~~CAD 1,200~~ **CAD 1,632**.", citations: [] }])).toBe("Now ~~CAD 1,200~~ CAD 1,632.");
  });

  it("copies tables, lists and code so they read as they show", () => {
    const text = copyOf([
      {
        text: "| Plan | Seats |\n|---|---|\n| Relay **Premium** | 25 |\n| Relay Basic | 5 |",
        citations: [1],
      },
      { text: "Steps:\n\n3. Open it\n4. Save it\n   - as a draft\n\n```\nnpm ci\nnpm test\n```", citations: [] },
    ]);
    expect(text).toBe(
      [
        "Plan | Seats",
        "Relay Premium | 25",
        "Relay Basic | 5 [1]",
        "",
        "Steps:",
        "",
        "3. Open it",
        "4. Save it",
        "   - as a draft",
        "",
        "npm ci",
        "npm test",
      ].join("\n"),
    );
  });

  it("adds no sources heading when nothing is cited, as in a refusal", () => {
    expect(copyOf([{ text: "I couldn't find this.", citations: [] }])).toBe("I couldn't find this.");
  });

  it("says which words are the file's and which are the company's", () => {
    const answer = <AnswerText paragraphs={[{ text: "Gifts over $75 are refused [1].", citations: [1] }]} />;
    const quotes = ["The hamper is worth $240.", "See [our site](https://example.test) [1]"];
    const { container, rerender } = render(<><FileWords file={{ state: "quoted", name: "offer.pdf", quotes }} />{answer}</>);
    const company = "Company documents\n\nGifts over $75 are refused [1].\n\nSources\n[1] Gift Policy, Limits";
    const sources = [source(1, "Gift Policy", "Limits")];
    expect(answerCopy(container, sources)).toBe(`Your file (offer.pdf)\n"The hamper is worth $240."\n"See [our site](https://example.test) [1]"\n\n${company}`);
    rerender(<><FileWords file={{ state: "nothing", name: "offer.pdf" }} />{answer}</>);
    expect(answerCopy(container, sources)).toBe(`Your file (offer.pdf)\nNothing in it to quote for this question.\n\n${company}`);
    rerender(<><FileWords file={{ state: "deleted" }} />{answer}</>);
    expect(answerCopy(container, sources)).toBe(company.replace("Company documents\n\n", ""));
  });
});
