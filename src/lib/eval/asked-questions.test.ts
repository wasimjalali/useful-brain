import { describe, expect, it } from "vitest";

import { MISSING_PART_TEXT } from "../answer/contract";
import {
  ANSWER_KEY,
  EXPECTED_DOCUMENT_IDS,
  askedQuestion,
  citedExpected,
  answerKeyOf,
  neededDocuments,
  questionsFor,
  scoreAskedQuestion,
  withAnswerKey,
  type AskedQuestion,
} from "./asked-questions";
import { BRIGHTWELL_LOCKED_FILE, loadBrightwellQuestions } from "./brightwell-questions";
import { FULL_CHECK, PERMISSION_QUESTIONS } from "./full-check";
import { scoreBrightwellAnswer, toEvalQuestion } from "./live-brightwell-eval";
import { questionSetDigest } from "./live-northwind-eval";

const locked = new Map(loadBrightwellQuestions(BRIGHTWELL_LOCKED_FILE).questions.map((question) => [question.questionId, question]));
const every = new Set(EXPECTED_DOCUMENT_IDS);

/** An answer that states every fact the question needs. */
const factsOf = (question: AskedQuestion) => (question.expectedFacts ?? []).map(([spelling]) => spelling).join(", ");

const answer = (answerType: "grounded" | "insufficient_evidence", documentIds: string[], text = "An answer.") => ({
  answer: text,
  structuredAnswer: {
    answerType,
    paragraphs: [{ text, citations: documentIds.map((_, index) => `S${index}`) }],
  },
  retrieval: {
    results: documentIds.map((documentId, index) => ({ source: `${documentId}.md`, citationLabel: `S${index}`, documentId })),
  },
});

describe("the questions a run from the page asks", () => {
  it("is the locked set without its permission questions, for someone who can read every document", () => {
    const asked = questionsFor(every);
    expect(asked).toHaveLength(FULL_CHECK.questions - PERMISSION_QUESTIONS);
    for (const question of asked) {
      expect(locked.get(question.id)).toMatchObject({ query: question.query, category: question.category });
      expect(question.category).not.toBe("permission");
    }
  });

  it("leaves out a question as soon as one of its documents can't be read", () => {
    const pair = questionsFor(every).find((question) => question.category === "cross_doc")!;
    const without = new Set(EXPECTED_DOCUMENT_IDS.filter((id) => id !== pair.expectedDocumentIds[1]));
    const asked = questionsFor(without);
    expect(asked.map((question) => question.id)).not.toContain(pair.id);
    expect(asked.every((question) => question.expectedDocumentIds.every((id) => without.has(id)))).toBe(true);
  });

  it("has nothing to ask someone who can read none of the documents", () => {
    expect(questionsFor(new Set())).toEqual([]);
  });

  it("scores every answer as the full check does", () => {
    const right = (question: AskedQuestion) =>
      question.category === "unanswerable" ? answer("insufficient_evidence", []) : answer("grounded", question.expectedDocumentIds, factsOf(question));
    for (const question of questionsFor(every)) {
      const full = toEvalQuestion(locked.get(question.id)!);
      const tries = [
        right(question),
        answer("insufficient_evidence", []),
        answer("grounded", ["bw_other"]),
        answer("grounded", question.expectedDocumentIds.slice(0, 1), factsOf(question)),
        answer("grounded", question.expectedDocumentIds),
        answer("grounded", question.expectedDocumentIds, `${factsOf(question)}. ${full.wrongStatements?.[0] ?? ""}`),
        answer("grounded", neededDocuments(question, Object.values(question.alsoAcceptedDocumentIds ?? {}).flatMap((ids) => ids ?? [])), factsOf(question)),
      ];
      expect(scoreAskedQuestion(question, tries[0]).status, question.id).toBe("pass");
      expect(tries.map((given) => scoreAskedQuestion(question, given).status), question.id).toEqual(
        tries.map((given) => scoreBrightwellAnswer(full, given).status),
      );
    }
  });

  it("never passes an answer that says part of the question wasn't found, whatever it cites", () => {
    for (const question of questionsFor(every)) {
      const { structuredAnswer, ...rest } = answer("grounded", question.expectedDocumentIds, factsOf(question));
      const paragraphs = [...structuredAnswer.paragraphs, { text: MISSING_PART_TEXT, citations: [], kind: "missing_part" }];
      const partial = { ...rest, structuredAnswer: { ...structuredAnswer, paragraphs } };
      expect(scoreAskedQuestion(question, partial).status, question.id).toBe("fail");
      expect(scoreBrightwellAnswer(toEvalQuestion(locked.get(question.id)!), partial).status, question.id).toBe("fail");
    }
  });

  it("counts a two-document answer as cited only with both documents", () => {
    const pair = questionsFor(every).find((question) => question.category === "cross_doc")!;
    expect(citedExpected(pair, pair.expectedDocumentIds)).toBe(true);
    expect(citedExpected(pair, pair.expectedDocumentIds.slice(0, 1))).toBe(false);
  });

  it("counts a document that states the same, for the part it states and no other", () => {
    const question: AskedQuestion = {
      id: "bw999",
      category: "cross_doc",
      query: "Who approves it, and does Legal review it?",
      expectedDocumentIds: ["bw_forms", "bw_contracts"],
      alsoAcceptedDocumentIds: { bw_forms: ["bw_purchasing"] },
    };
    expect(neededDocuments(question, ["bw_purchasing"])).toEqual(["bw_purchasing", "bw_contracts"]);
    expect(citedExpected(question, ["bw_purchasing", "bw_contracts"])).toBe(true);
    expect(citedExpected(question, ["bw_purchasing", "bw_forms"])).toBe(false);
  });

  it("records the locked set's own fingerprint, so a changed key is never compared with this one", () => {
    expect(ANSWER_KEY).toBe(questionSetDigest([...locked.values()].map(toEvalQuestion)).slice(0, 12));
  });

  it("reads a run's answer key back from its settings, and none from a run that recorded none", () => {
    expect(answerKeyOf(withAnswerKey("real-stack|effort-high"))).toBe(ANSWER_KEY);
    expect([answerKeyOf("real-stack|effort-high"), answerKeyOf(null)]).toEqual([null, null]);
  });

  it("fails loud on a stored id the set doesn't hold", () => {
    expect(() => askedQuestion("eval-01")).toThrow("eval-01");
  });
});
