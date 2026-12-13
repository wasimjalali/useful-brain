import { describe, expect, it } from "vitest";

import { BRIGHTWELL_ROOT } from "./brightwell-corpus";
import { loadBrightwellQuestions } from "./brightwell-questions";
import { EVAL_PRINCIPALS } from "./eval-principals";
import { loadNorthwindCorpus } from "./northwind-loader";

function sorted(principals: Record<string, { userId: string; roles: string[]; departments: string[] }>) {
  return Object.entries(principals)
    .map(([key, principal]) => ({ key, userId: principal.userId, roles: principal.roles, departments: principal.departments }))
    .sort((left, right) => left.key.localeCompare(right.key));
}

describe("eval principals constant", () => {
  it("stays in sync with content/brightwell/questions.json and the frozen Northwind set", () => {
    const declared = [...EVAL_PRINCIPALS].sort((left, right) => left.key.localeCompare(right.key));
    expect(declared).toEqual(sorted(loadBrightwellQuestions(`${BRIGHTWELL_ROOT}/questions.json`).principals));
    expect(declared).toEqual(sorted(loadNorthwindCorpus().principals));
  });
});
