import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { CHAT_MODEL_ID } from "../models/selection";
import { BRIGHTWELL_LOCKED_FILE, loadBrightwellQuestions } from "./brightwell-questions";
import { FULL_CHECK, PERMISSION_QUESTIONS } from "./full-check";

const { principals, questions } = loadBrightwellQuestions(BRIGHTWELL_LOCKED_FILE);

function committed<T>(name: string): T {
  const suffix = `${FULL_CHECK.model.replace(/^@cf\//, "").replaceAll("/", "-")}.effort-${FULL_CHECK.effort}`;
  return JSON.parse(readFileSync(path.join("evals/results", FULL_CHECK.results, `${name}.${suffix}.json`), "utf8")) as T;
}

type Findings = {
  model: string;
  pipelineVersion: string;
  live: {
    scored: number;
    passed: number;
    byCategory: Record<string, { scored: number; passed: number }>;
    failures: { questionId: string }[];
  };
};
type Summary = { results: { questionId: string; retrievedDocumentIds: string[]; citedDocumentIds: string[] }[] };

/**
 * The run's files arrive with #403, which also moves the app to the model it measured. Until then there's no file to
 * read. With #403 in, this line stops compiling: delete it and both `skipIf`.
 */
const beforeItsModel = CHAT_MODEL_ID === "@cf/deepseek-ai/deepseek-v4.1-flash-1017";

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

  it.skipIf(beforeItsModel)("is the committed run, number for number", () => {
    const { model, pipelineVersion, live } = committed<Findings>("findings");
    expect(FULL_CHECK.model).toBe(model);
    expect(pipelineVersion.endsWith(`|effort-${FULL_CHECK.effort}`)).toBe(true);
    expect([FULL_CHECK.passed, FULL_CHECK.questions]).toEqual([live.passed, live.scored]);
    expect(FULL_CHECK.failedIds).toEqual(live.failures.map((failure) => failure.questionId));
    expect(Object.fromEntries(FULL_CHECK.categories.map(({ id, passed, total }) => [id, [passed, total]]))).toEqual(
      Object.fromEntries(Object.entries(live.byCategory).map(([id, value]) => [id, [value.passed, value.scored]])),
    );
  });

  it.skipIf(beforeItsModel)("asked the whole locked set, and found no one a document they can't read", () => {
    const { results } = committed<Summary>("live-summary");
    const forbidden = new Map(questions.map((question) => [question.questionId, question.forbiddenDocumentIds]));
    expect(results.map((result) => result.questionId)).toEqual(questions.map((question) => question.questionId));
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
