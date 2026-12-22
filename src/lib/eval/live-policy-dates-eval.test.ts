import { describe, expect, it } from "vitest";

import { inForceOn, needsInForceRule, policyFamily } from "../answer/in-force";
import { calendarDay } from "../calendar-day";
import { FAKE_PROVIDER_FINGERPRINT } from "../retrieve/fingerprint";
import { loadBrightwellQuestions } from "./brightwell-questions";
import { brightwellSeedDocuments } from "./brightwell-seed";
import { ingestNorthwind } from "./ingest-northwind";
import { scoreBrightwellAnswer, toEvalQuestion } from "./live-brightwell-eval";
import {
  POLICY_DATES_QUESTIONS_FILE,
  POLICY_DATES_ROOT,
  POLICY_DATES_TITLES_FILE,
  policyDatesSeedDocuments,
} from "./live-policy-dates-eval";
import { loadDocuments } from "./northwind-loader";
import { statesFact } from "./score-northwind-answer";

const TODAY = "2026-12-22";
const seed = new Map(policyDatesSeedDocuments().map((document) => [document.documentId, document]));
const { questions } = loadBrightwellQuestions(POLICY_DATES_QUESTIONS_FILE);
const { questions: tuning } = loadBrightwellQuestions(POLICY_DATES_TITLES_FILE);
const flat = (text: string) => text.replace(/\s+/g, " ");
const dateOf = (id: string) => calendarDay(seed.get(id)!.metadata?.effective_date);
const statusOf = (id: string) => inForceOn(TODAY, dateOf(id)).status;

/** What a question's right and wrong document look like today, by the case in its id. */
const CASES: Record<string, (right: string, wrong: string) => boolean> = {
  "old-new": (right, wrong) =>
    statusOf(right) === "in effect" && statusOf(wrong) === "in effect" && dateOf(right)! > dateOf(wrong)!,
  future: (right, wrong) => statusOf(right) === "in effect" && statusOf(wrong) === "not yet in effect",
  "asked-future": (right, wrong) => statusOf(right) === "not yet in effect" && statusOf(wrong) === "in effect",
  undated: (right, wrong) => statusOf(right) === "unknown" && statusOf(wrong) !== "unknown",
  title: (right, wrong) =>
    seed.get(right)!.title !== seed.get(wrong)!.title &&
    policyFamily(seed.get(right)!.title) === policyFamily(seed.get(wrong)!.title) &&
    statusOf(right) === "in effect" &&
    (statusOf(wrong) === "not yet in effect" || dateOf(right)! > dateOf(wrong)!),
  "other-topic": (right, wrong) =>
    statusOf(right) === "in effect" && dateOf(wrong)! > dateOf(right)! && seed.get(right)!.title !== seed.get(wrong)!.title,
};
const caseOf = (questionId: string) => questionId.replace(/^dates-/, "").replace(/-\d+$/, "");

describe("the policy-dates fixture", () => {
  it("covers every case three times, in documents of its own that give no year away", () => {
    const counts = Object.fromEntries(Object.keys(CASES).map((name) => [name, [...questions, ...tuning].filter((q) => caseOf(q.questionId) === name).length]));
    expect(counts).toEqual({ "old-new": 3, future: 3, "asked-future": 3, undated: 3, title: 3, "other-topic": 3 });
    const locked = new Set(brightwellSeedDocuments().map((document) => document.documentId));
    for (const document of seed.values()) {
      expect(locked.has(document.documentId)).toBe(false);
    }
    for (const id of questions.flatMap((question) => [...question.expectedDocumentIds, ...question.mustNotCiteDocumentIds!])) {
      const document = seed.get(id)!;
      expect(`${document.title} ${document.sourcePath} ${document.body}`).not.toMatch(/\b20\d\d\b/);
    }
  });

  it.each([...questions, ...tuning].map((question) => [question.questionId, question] as const))(
    "%s has one right document, and its fact isn't in the wrong one",
    (questionId, question) => {
      const [right] = question.expectedDocumentIds;
      const [wrong] = question.mustNotCiteDocumentIds!;
      expect(CASES[caseOf(questionId)](right, wrong)).toBe(true);
      const [quote] = question.evidence;
      expect(quote.documentId).toBe(right);
      expect(flat(seed.get(right)!.body)).toContain(quote.quote);
      for (const fact of question.expectedFacts!) {
        expect(statesFact(quote.quote, fact)).toBe(true);
        expect(statesFact(seed.get(wrong)!.body, fact)).toBe(false);
      }
    },
  );

  it("needs the version rule for every pair but those on different topics", () => {
    const evidence = (id: string) => ({ documentId: id, title: seed.get(id)!.title, inForce: inForceOn(TODAY, dateOf(id)) });
    const without = [...questions, ...tuning].filter(
      (question) => !needsInForceRule([...question.expectedDocumentIds, ...question.mustNotCiteDocumentIds!].map(evidence)),
    );
    expect(without.map((question) => question.questionId)).toEqual([
      "dates-undated-2",
      "dates-undated-3",
      "dates-other-topic-1",
      "dates-other-topic-2",
      "dates-other-topic-3",
    ]);
  });

  it("scores the right document as a pass, and citing the wrong one beside it as a failure", () => {
    const question = questions[0];
    const [right] = question.expectedDocumentIds;
    const [wrong] = question.mustNotCiteDocumentIds!;
    const answer = (citations: string[]) => ({
      answer: question.answer,
      structuredAnswer: { answerType: "grounded" as const, paragraphs: [{ text: question.answer, citations }] },
      retrieval: {
        results: [right, wrong].map((documentId, index) => ({ source: "s", citationLabel: `[${index + 1}]`, documentId })),
      },
    });
    expect(scoreBrightwellAnswer(toEvalQuestion(question), answer(["[1]"])).status).toBe("pass");
    expect(scoreBrightwellAnswer(toEvalQuestion(question), answer(["[1]", "[2]"]))).toMatchObject({
      status: "fail",
      detail: `Cited documents it must not cite: ${wrong}.`,
    });
  });

  it("brings both documents of every question to the model, with their dates", async () => {
    const { pipeline } = await ingestNorthwind(loadDocuments(POLICY_DATES_ROOT), {
      fingerprint: { ...FAKE_PROVIDER_FINGERPRINT, topK: 8 },
    });
    for (const question of [...questions, ...tuning]) {
      const { hits } = await pipeline.search({ query: question.query, principal: question.principal, topK: 8 });
      for (const id of [...question.expectedDocumentIds, ...question.mustNotCiteDocumentIds!]) {
        const found = hits.find((hit) => hit.citation.documentId === id);
        expect(found, `${question.questionId}: ${id}`).toBeDefined();
        expect(found!.effectiveDate).toBe(dateOf(id));
      }
    }
  });
});

describe("the locked Brightwell corpus", () => {
  it("never needs the version rule: no two documents are versions of one policy and none starts later", () => {
    const documents = brightwellSeedDocuments();
    expect(new Set(documents.map((document) => policyFamily(document.title) ?? document.documentId)).size).toBe(documents.length);
    expect(
      needsInForceRule(
        documents.map((document) => ({
          documentId: document.documentId,
          title: document.title,
          inForce: inForceOn(TODAY, calendarDay(document.metadata?.effective_date)),
        })),
      ),
    ).toBe(false);
  });
});
