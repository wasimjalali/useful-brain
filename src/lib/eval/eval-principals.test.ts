import { readdirSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { parseAssumedPrincipal } from "../auth/worker-identity";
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

describe("loopback assumed principals", () => {
  // The live evals send these tuples to a real Brain, so one it refuses would stop a paid run.
  const sets = readdirSync("content", { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".json"))
    .map((file) => ({ file, principals: JSON.parse(readFileSync(`content/${file}`, "utf8")).principals }))
    .filter((set) => set.principals !== undefined);

  it("finds the question sets", () => {
    expect(sets.map((set) => set.file)).toEqual(
      expect.arrayContaining(["brightwell/questions.json", "northwind/questions.json", "policy-dates/questions.json"]),
    );
  });

  it.each(sets)("accepts everyone $file asks as", ({ principals }) => {
    for (const person of Object.values<{ user_id: string; roles: string[]; departments: string[] }>(principals)) {
      const tuple = { userId: person.user_id, roles: person.roles, departments: person.departments };
      expect(parseAssumedPrincipal("loopback", tuple)).toEqual(tuple);
    }
  });
});
