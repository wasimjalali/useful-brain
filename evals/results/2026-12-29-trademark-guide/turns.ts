/** The recorded turns of queries.json, each with its tuning question. */
import { readFileSync } from "node:fs";
import path from "node:path";

import type { Principal } from "../../../src/lib/acl/access";
import { AGENT_BUDGETS } from "../../../src/lib/agent/budgets";
import { EVAL_PRINCIPALS } from "../../../src/lib/eval/eval-principals";

const ROOT = path.resolve(__dirname, "../../..");
export const TUNING_FILES = ["tuning-questions.json", "tuning-two-document-questions.json"];

export type Question = {
  id: string;
  query: string;
  principal: string;
  expected_document_ids: string[];
  evidence?: Array<{ document_id: string; quote: string }>;
};
export type Turn = { run: string; set: "tuning" | "two"; id: string; queries: string[]; retrieved: string[] | null; question: Question; wantedMore: boolean };

export function loadTurns(): Turn[] {
  const questions = new Map<string, Question>();
  for (const file of TUNING_FILES) {
    const { questions: listed } = JSON.parse(readFileSync(path.join(ROOT, "content/brightwell", file), "utf8")) as { questions: Question[] };
    for (const question of listed) questions.set(question.id, question);
  }
  const turns = JSON.parse(readFileSync(path.join(__dirname, "queries.json"), "utf8")) as Array<Omit<Turn, "question" | "wantedMore">>;
  return turns.map((turn) => {
    const question = questions.get(turn.id);
    if (!question) throw new Error(`${turn.id} isn't a tuning question`);
    // A trace also lists the searches a turn asked for past its cap. Those were refused and never ran.
    const queries = turn.queries.slice(0, AGENT_BUDGETS.maxSearchKnowledge);
    return { ...turn, queries, question, wantedMore: turn.queries.length > queries.length };
  });
}

export function principalFor(key: string): Principal {
  const person = EVAL_PRINCIPALS.find((item) => item.key === key);
  if (!person) throw new Error(`unknown principal ${key}`);
  return { userId: person.userId, roles: person.roles, departments: person.departments };
}
