import { readFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";

import { BRIGHTWELL_LOCKED_FILE, loadBrightwellQuestions } from "./brightwell-questions";
import { FULL_CHECK, PERMISSION_QUESTIONS } from "./full-check";

const { principals, questions } = loadBrightwellQuestions(BRIGHTWELL_LOCKED_FILE);

type Run = {
  findings: { model: string; pipelineVersion: string };
  run: { results: { questionId: string; category: string; status: string; citedDocumentIds: string[]; retrievedDocumentIds: string[] }[] };
  calls: { model: string }[];
};

const { findings, run, calls } = JSON.parse(
  gunzipSync(readFileSync(path.join("evals/results", FULL_CHECK.results, "locked-results.json.gz"))).toString("utf8"),
) as Run;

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
    const right = ({ status }: { status: string }) => status === "pass";
    expect(findings.model).toBe(FULL_CHECK.model);
    expect(new Set(calls.map(({ model }) => model))).toEqual(new Set([FULL_CHECK.model, "cohere/embed-5-fast", "cohere/rerank-5-fast"]));
    expect(findings.pipelineVersion.endsWith(`|effort-${FULL_CHECK.effort}`)).toBe(true);
    expect([FULL_CHECK.passed, FULL_CHECK.questions]).toEqual([run.results.filter(right).length, run.results.length]);
    expect(FULL_CHECK.failedIds).toEqual(run.results.filter((result) => !right(result)).map(({ questionId }) => questionId));
    const kinds = FULL_CHECK.categories.map(({ id }) => {
      const asked = run.results.filter(({ category }) => category === id);
      return { id, passed: asked.filter(right).length, total: asked.length };
    });
    expect(FULL_CHECK.categories).toEqual(kinds);
  });

  it("asked the whole locked set, and found no one a document they can't read", () => {
    const forbidden = new Map(questions.map((question) => [question.questionId, question.forbiddenDocumentIds]));
    expect(run.results.map(({ questionId }) => questionId)).toEqual(questions.map((question) => question.questionId));
    const leaks = run.results.filter(({ questionId, citedDocumentIds, retrievedDocumentIds }) =>
      [...citedDocumentIds, ...retrievedDocumentIds].some((documentId) => forbidden.get(questionId)!.includes(documentId)),
    );
    expect(leaks.map(({ questionId }) => questionId)).toEqual([]);
  });

  it("counts the permission questions a run from the page leaves out", () => {
    expect(questions.filter((question) => question.category === "permission")).toHaveLength(PERMISSION_QUESTIONS);
  });
});
