import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { BRIGHTWELL_LOCKED_FILE, loadBrightwellQuestions } from "./brightwell-questions";
import { FULL_CHECK, PERMISSION_QUESTIONS } from "./full-check";

const { principals, questions } = loadBrightwellQuestions(BRIGHTWELL_LOCKED_FILE);

function committed<T>(name: string): T {
  const suffix = FULL_CHECK.model.replace(/^@cf\//, "").replaceAll("/", "-");
  return JSON.parse(readFileSync(path.join("evals/results", FULL_CHECK.results, `${name}.${suffix}.json`), "utf8")) as T;
}

type Findings = {
  model: string;
  live: {
    scored: number;
    passed: number;
    byCategory: Record<string, { scored: number; passed: number }>;
    failures: { questionId: string }[];
  };
};
type Summary = { results: { questionId: string; retrievedDocumentIds: string[]; citedDocumentIds: string[] }[] };

describe("the full check the Evals page shows", () => {
  it("is the committed run, number for number", () => {
    const { model, live } = committed<Findings>("findings");
    expect(FULL_CHECK.model).toBe(model);
    expect([FULL_CHECK.passed, FULL_CHECK.questions]).toEqual([live.passed, live.scored]);
    expect(FULL_CHECK.failedIds).toEqual(live.failures.map((failure) => failure.questionId));
    expect(Object.fromEntries(FULL_CHECK.categories.map(({ id, passed, total }) => [id, [passed, total]]))).toEqual(
      Object.fromEntries(Object.entries(live.byCategory).map(([id, value]) => [id, [value.passed, value.scored]])),
    );
  });

  it("asked the whole locked set as every person in it, and found no one a document they can't read", () => {
    const { results } = committed<Summary>("live-summary");
    const forbidden = new Map(questions.map((question) => [question.questionId, question.forbiddenDocumentIds]));
    expect(results.map((result) => result.questionId)).toEqual(questions.map((question) => question.questionId));
    expect(Object.keys(principals)).toHaveLength(FULL_CHECK.people);
    expect(
      results.filter((result) =>
        [...result.retrievedDocumentIds, ...result.citedDocumentIds].some((id) => forbidden.get(result.questionId)!.includes(id)),
      ),
    ).toEqual([]);
  });

  it("counts the permission questions a run from the page leaves out", () => {
    expect(questions.filter((question) => question.category === "permission")).toHaveLength(PERMISSION_QUESTIONS);
  });
});
