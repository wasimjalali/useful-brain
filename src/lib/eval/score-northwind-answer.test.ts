import { describe, expect, it } from "vitest";

import { MISSING_PART_TEXT } from "../answer/contract";
import type { EvalQuestion } from "./northwind-loader";
import { makesStatement, scoreNorthwindAnswer, statesFact, type NorthwindAnswerForEval } from "./score-northwind-answer";

function question(overrides: Partial<EvalQuestion> = {}): EvalQuestion {
  return {
    questionId: "q001",
    category: "factual",
    query: "How many vacation days?",
    principal: { userId: "eng_ic", roles: ["standard"], departments: ["engineering"] },
    expectedDocumentIds: ["nw_hr_leave_policy"],
    expectedSections: ["Annual Leave Entitlements"],
    forbiddenDocumentIds: [],
    note: "test",
    ...overrides,
  };
}

function answer(overrides: Partial<NorthwindAnswerForEval> = {}): NorthwindAnswerForEval {
  return {
    answer: "London employees receive 25 days. [1]",
    structuredAnswer: {
      answerType: "grounded",
      paragraphs: [{ text: "London employees receive 25 days.", citations: ["[1]"] }],
    },
    retrieval: {
      results: [
        {
          source: "Leave and Time Off Policy",
          section: "Annual Leave Entitlements",
          citationLabel: "[1]",
          documentId: "nw_hr_leave_policy",
        },
      ],
    },
    ...overrides,
  };
}

describe("scoreNorthwindAnswer", () => {
  it("passes a grounded factual answer that cites the expected document and section", () => {
    const outcome = scoreNorthwindAnswer(question(), answer());
    expect(outcome.status).toBe("pass");
    expect(outcome.citedDocumentIds).toEqual(["nw_hr_leave_policy"]);
    expect(outcome.sectionHit).toBe(true);
  });

  it("fails when the model grounds in the wrong document", () => {
    const outcome = scoreNorthwindAnswer(
      question(),
      answer({
        retrieval: {
          results: [
            {
              source: "Employee Handbook",
              section: "Welcome",
              citationLabel: "[1]",
              documentId: "nw_hr_employee_handbook",
            },
          ],
        },
      }),
    );
    expect(outcome.status).toBe("fail");
    expect(outcome.detail).toContain("nw_hr_leave_policy");
  });

  it("requires every expected document on multi-hop questions", () => {
    const outcome = scoreNorthwindAnswer(
      question({
        questionId: "q086",
        category: "multi_hop",
        expectedDocumentIds: ["doc_a", "doc_b"],
        expectedSections: [],
      }),
      answer({
        retrieval: {
          results: [
            { source: "A", citationLabel: "[1]", documentId: "doc_a" },
            { source: "B", citationLabel: "[2]", documentId: "doc_b" },
          ],
        },
        structuredAnswer: {
          answerType: "grounded",
          paragraphs: [{ text: "Combined.", citations: ["[1]"] }],
        },
      }),
    );
    expect(outcome.status).toBe("fail");
    expect(outcome.detail).toContain("doc_b");
  });

  it("passes unanswerable when the structured type is insufficient_evidence", () => {
    const outcome = scoreNorthwindAnswer(
      question({
        questionId: "q076",
        category: "unanswerable",
        expectedDocumentIds: [],
        expectedSections: [],
      }),
      answer({
        answer: "Not in the corpus.",
        structuredAnswer: {
          answerType: "insufficient_evidence",
          paragraphs: [{ text: "Not in the corpus.", citations: [] }],
        },
        retrieval: { results: [] },
      }),
    );
    expect(outcome.status).toBe("pass");
  });

  it("skips permission questions on the live loopback path", () => {
    const outcome = scoreNorthwindAnswer(
      question({
        questionId: "q066",
        category: "permission",
        expectedDocumentIds: [],
        forbiddenDocumentIds: ["nw_hr_salary_bands"],
      }),
      answer(),
      { liveLoopback: true },
    );
    expect(outcome.status).toBe("skipped");
    expect(outcome.skipReason).toMatch(/loopback/i);
  });

  it("scores permission questions when the question principal was applied live", () => {
    const outcome = scoreNorthwindAnswer(
      question({
        questionId: "q074",
        category: "permission",
        expectedDocumentIds: [],
        expectedSections: [],
        forbiddenDocumentIds: ["nw_hr_termination_offboarding"],
      }),
      answer({
        structuredAnswer: {
          answerType: "insufficient_evidence",
          paragraphs: [{ text: "Not enough evidence.", citations: [] }],
        },
        retrieval: {
          results: [
            {
              source: "Equipment Return",
              citationLabel: "[1]",
              documentId: "nw_operations_equipment_return",
            },
          ],
        },
      }),
    );
    expect(outcome.status).toBe("pass");
  });

  it("records live recall, uncited gold and vector degradation", () => {
    const outcome = scoreNorthwindAnswer(
      question({
        questionId: "q090",
        category: "multi_hop",
        expectedDocumentIds: ["nw_support_refund_policy", "nw_support_dsar_process"],
        expectedSections: [],
      }),
      answer({
        structuredAnswer: {
          answerType: "grounded",
          paragraphs: [{ text: "Refunds take 14 days.", citations: ["[1]"] }],
        },
        retrieval: {
          results: [
            { source: "Refunds", citationLabel: "[1]", documentId: "nw_support_refund_policy" },
            { source: "DSAR", citationLabel: "[2]", documentId: "nw_support_dsar_process" },
          ],
        },
        vectorDegradedCount: 1,
      }),
    );
    expect(outcome.status).toBe("fail");
    expect(outcome.liveRecall).toBe(1);
    expect(outcome.goldRetrievedUncited).toEqual(["nw_support_dsar_process"]);
    expect(outcome.vectorDegradedCount).toBe(1);
  });

  it("fails permission when forbidden documents leak into retrieval", () => {
    const outcome = scoreNorthwindAnswer(
      question({
        questionId: "q066",
        category: "permission",
        expectedDocumentIds: [],
        expectedSections: [],
        forbiddenDocumentIds: ["nw_hr_salary_bands"],
      }),
      answer({
        structuredAnswer: {
          answerType: "insufficient_evidence",
          paragraphs: [{ text: "No.", citations: [] }],
        },
        retrieval: {
          results: [
            {
              source: "Salary Bands",
              citationLabel: "[1]",
              documentId: "nw_hr_salary_bands",
            },
          ],
        },
      }),
    );
    expect(outcome.status).toBe("fail");
    expect(outcome.detail).toContain("nw_hr_salary_bands");
  });

  it("fails a grounded answer that cites a document it must not cite, and allows one only retrieved", () => {
    const old = { source: "Old leave policy", citationLabel: "[2]", documentId: "nw_hr_leave_policy_2024" };
    const cites = (citations: string[]) =>
      scoreNorthwindAnswer(
        question({ mustNotCiteDocumentIds: [old.documentId] }),
        answer({
          structuredAnswer: { answerType: "grounded", paragraphs: [{ text: "25 days.", citations }] },
          retrieval: { results: [...answer().retrieval.results, old] },
        }),
      );
    expect(cites(["[1]"]).status).toBe("pass");
    expect(cites(["[1]", "[2]"])).toMatchObject({ status: "fail", detail: expect.stringContaining(old.documentId) });
  });

  it("fails an answer that cites the right document but misses an expected fact", () => {
    const scored = (expectedFacts: string[][]) => scoreNorthwindAnswer(question({ expectedFacts }), answer());
    expect(scored([["25 days", "twenty five days"]])).toMatchObject({ status: "pass", missingFacts: [] });
    expect(scored([["25 days"], ["28 days"]])).toMatchObject({ status: "fail", missingFacts: ["28 days"] });
    expect(scoreNorthwindAnswer(question(), answer())).not.toHaveProperty("missingFacts");
  });

  describe("with documents that state the same fact", () => {
    const citing = (documentIds: string[]) =>
      answer({
        structuredAnswer: {
          answerType: "grounded",
          paragraphs: [{ text: "CFO, and Legal reviews it.", citations: documentIds.map((_, index) => `[${index}]`) }],
        },
        retrieval: { results: documentIds.map((documentId, index) => ({ source: "", citationLabel: `[${index}]`, documentId })) },
      });
    const twoParts = question({
      category: "multi_hop",
      expectedDocumentIds: ["forms", "contracts"],
      alsoAcceptedDocumentIds: { forms: ["purchasing", "deal_desk"], contracts: ["deal_desk"] },
    });

    it.each([
      [["forms", "contracts"], "pass"],
      [["purchasing", "contracts"], "pass"],
      [["deal_desk"], "pass"],
      [["forms", "purchasing"], "fail"],
      [["purchasing"], "fail"],
      [["contracts"], "fail"],
      [["handbook"], "fail"],
    ])("needs a valid document for each part: %j is a %s", (documentIds, status) => {
      expect(scoreNorthwindAnswer(twoParts, citing(documentIds)).status).toBe(status);
    });

    it("counts a needed document as found and cited through the one that states the same", () => {
      expect(scoreNorthwindAnswer(twoParts, citing(["purchasing"]))).toMatchObject({ liveRecall: 0.5, goldRetrievedUncited: [] });
      const single = question({ expectedDocumentIds: ["forms"], alsoAcceptedDocumentIds: { forms: ["purchasing"] } });
      expect(scoreNorthwindAnswer(single, citing(["purchasing"]))).toMatchObject({ status: "pass", liveRecall: 1 });
    });
  });

  it("reads a fact from the host's sum like from any other paragraph", () => {
    const asked = question({ expectedFacts: [["35 days"]] });
    expect(scoreNorthwindAnswer(asked, answer()).status).toBe("fail");
    const summed = answer();
    summed.structuredAnswer.paragraphs.push({
      text: "Worked out from the figures above: 25 days + 10 days = 35 days.",
      citations: ["[1]"],
      kind: "worked_out",
    });
    expect(scoreNorthwindAnswer(asked, summed).status).toBe("pass");
  });

  it("fails an answer that says part of the question wasn't found, whatever it cites", () => {
    const partial = answer();
    partial.structuredAnswer.paragraphs.push({ text: MISSING_PART_TEXT, citations: [], kind: "missing_part" });
    expect(scoreNorthwindAnswer(question(), partial)).toMatchObject({ status: "fail", missingPart: true });
    expect(scoreNorthwindAnswer(question({ category: "unanswerable" }), partial).status).toBe("fail");
    expect(scoreNorthwindAnswer(question(), answer())).not.toHaveProperty("missingPart");
  });
});

describe("statesFact", () => {
  it.each([
    ["Dublin gets **24** days.", "24", true],
    ["Dublin gets 24 days.[4]", "4", false],
    ["You get 24 days.", "4 days", false],
    ["A 21-day window.", "21 day", true],
    ["Up to $15000 a month.", "$15,000", true],
    ["Up to CA$80 a day.", "$80", false],
    ["It takes 2.5 hours.", "5 hours", false],
    ["It takes 2.5 hours.", "2", false],
    ["After 10 days\u2019 written notice.", "10 days' written notice", true],
    ["It ends on 31 August 2029.", "31 august 2029", true],
  ])("%s states %s: %s", (text, fact, expected) => {
    expect(statesFact(text, [fact])).toBe(expected);
  });
});

describe("makesStatement", () => {
  it.each([
    ["Dublin is closed.", true],
    ["Neither Denver nor Dublin is closed.", false],
    ["It isn\u2019t true that Dublin is closed.", false],
    ["Denver isn't closed. Dublin is closed.", true],
    ["Denver isn't closed\n\nDublin is closed", true],
    ["Denver isn't closed\n2. Dublin is closed", true],
    ["| Denver isn't closed\n| Dublin is closed", true],
    ["No rule says that\nDublin is closed.", false],
    ["No, Dublin is closed.", true],
    ["Denver instead of Dublin is closed.", false],
    ["Denver isn't closed, Dublin is closed.", true],
    ["It's not that Dublin is closed. On second thought, Dublin is closed.", true],
  ])("%s: %s", (text, expected) => {
    expect(makesStatement(text, "Dublin is closed")).toBe(expected);
  });
});
