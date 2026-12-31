import { readFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";

import { BRIGHTWELL_LOCKED_FILE, loadBrightwellQuestions } from "./brightwell-questions";
import { FULL_CHECK, PERMISSION_QUESTIONS } from "./full-check";

const { principals, questions } = loadBrightwellQuestions(BRIGHTWELL_LOCKED_FILE);

type Turn = {
  id: string;
  unit: string;
  attempt: string;
  kind: string;
  step?: string;
  category: string;
  right: boolean;
  pipelineVersion: string;
  calls: { model: string }[];
  response: {
    retrieval: { results: { documentId: string; citationLabel: string }[] };
    structuredAnswer: { paragraphs: { citations: string[] }[] };
  };
};

/** The run's locked turns, as its locked-report.py counts them: those of each question's first finished attempt. */
function lockedTurns(): Turn[] {
  const file = readFileSync(path.join("evals/results", FULL_CHECK.results, "locked-turns.jsonl.gz"));
  const lines = gunzipSync(file).toString("utf8").trim().split("\n").map((line) => JSON.parse(line) as Turn);
  const finished = new Map<string, string>();
  for (const line of lines) if (line.kind === "finished" && !finished.has(line.unit)) finished.set(line.unit, line.attempt);
  return lines.filter((line) => line.kind === "asked" && line.step === "locked" && finished.get(line.unit) === line.attempt);
}

describe("the full check the Evals page shows", () => {
  it("adds up over the locked questions", () => {
    const failed = new Set(FULL_CHECK.failedIds);
    const kinds = FULL_CHECK.categories.map(({ id }) => {
      const asked = questions.filter((question) => question.category === id);
      return { id, passed: asked.filter((question) => !failed.has(question.questionId)).length, total: asked.length };
    });
    expect(FULL_CHECK.categories).toEqual(kinds);
    expect(FULL_CHECK.questions).toBe(questions.length);
    expect(kinds.reduce((sum, { total }) => sum + total, 0)).toBe(FULL_CHECK.questions);
    expect(kinds.reduce((sum, { passed }) => sum + passed, 0)).toBe(FULL_CHECK.passed);
    expect(FULL_CHECK.passed + FULL_CHECK.failedIds.length).toBe(FULL_CHECK.questions);
    expect(Object.keys(principals)).toHaveLength(FULL_CHECK.people);
  });

  it("is the committed run, number for number", () => {
    const turns = lockedTurns();
    expect(new Set(turns.flatMap(({ calls }) => calls.map(({ model }) => model)))).toEqual(new Set([FULL_CHECK.model]));
    expect(turns.filter(({ pipelineVersion }) => !pipelineVersion.endsWith(`|effort-${FULL_CHECK.effort}`))).toEqual([]);
    expect([FULL_CHECK.passed, FULL_CHECK.questions]).toEqual([turns.filter(({ right }) => right).length, turns.length]);
    expect(FULL_CHECK.failedIds).toEqual(turns.filter(({ right }) => !right).map(({ id }) => id));
    const kinds = FULL_CHECK.categories.map(({ id }) => {
      const asked = turns.filter(({ category }) => category === id);
      return { id, passed: asked.filter(({ right }) => right).length, total: asked.length };
    });
    expect(FULL_CHECK.categories).toEqual(kinds);
  });

  it("asked the whole locked set, and found no one a document they can't read", () => {
    const turns = lockedTurns();
    const forbidden = new Map(questions.map((question) => [question.questionId, question.forbiddenDocumentIds]));
    expect(turns.map(({ id }) => id)).toEqual(questions.map((question) => question.questionId));
    expect(
      turns.filter(({ id, response }) => {
        const { results } = response.retrieval;
        const cited = response.structuredAnswer.paragraphs
          .flatMap(({ citations }) => citations)
          .map((label) => results.find(({ citationLabel }) => citationLabel === label)!.documentId);
        return [...results.map(({ documentId }) => documentId), ...cited].some((documentId) => forbidden.get(id)!.includes(documentId));
      }),
    ).toEqual([]);
  });

  it("counts the permission questions a run from the page leaves out", () => {
    expect(questions.filter((question) => question.category === "permission")).toHaveLength(PERMISSION_QUESTIONS);
  });
});
