/**
 * Free check of the thin rule: the code's own isThinFirstSearch over the 100 tuning questions, each searched as asked.
 * question-searches.json holds what every search returned and its reranked candidates (documents and scores only), cut
 * from the 770 searches recorded for #431 on 2026-12-29.
 *
 *   npx jiti evals/results/2026-12-29-host-first-rewrite/thin-rule.ts
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { FIRST_SEARCH_MIN_SCORE, isThinFirstSearch } from "../../../src/lib/agent/first-search";
import { isMultiPartQuestion } from "../../../src/lib/agent/run";

type Scored = [documentId: string, score: number | null];
type Search = { id: string; question: string; expected: string[]; returned: Scored[]; candidates: Scored[] };

const searches = JSON.parse(readFileSync(path.join(__dirname, "question-searches.json"), "utf8")) as Search[];
const missing = (search: Search) => search.expected.filter((id) => !search.returned.some(([found]) => found === id));
const thin = (search: Search, hits: Scored[]) =>
  isThinFirstSearch(hits.map(([documentId, score]) => ({ documentId, score })), isMultiPartQuestion(search.question));
const ids = (list: Search[]) => `${list.length} (${list.map((search) => search.id).join(", ")})`;

const flagged = searches.filter((search) => thin(search, search.returned));
const incomplete = searches.filter((search) => missing(search).length > 0);
const noAnswer = flagged.filter((search) => search.expected.length === 0);
const caught = flagged.filter((search) => incomplete.includes(search));
console.log(`${searches.length} questions searched as asked, ${incomplete.length} of them without a document the answer needs`);
console.log(`thin at a minimum score of ${FIRST_SEARCH_MIN_SCORE}: ${ids(flagged)}`);
console.log(`  a needed document was missing: ${ids(caught)}`);
console.log(`  no document answers the question: ${ids(noAnswer)}`);
console.log(`  complete, so the rewrite only costs time: ${ids(flagged.filter((search) => !caught.includes(search) && !noAnswer.includes(search)))}`);
console.log(`incomplete and not caught: ${ids(incomplete.filter((search) => !flagged.includes(search)))}`);
for (const floor of [0.005, 0.01, 0.02, 0.05, 0.1]) {
  const at = searches.filter((search) => thin(search, search.candidates.filter(([, score]) => (score ?? 0) >= floor).slice(0, 8)));
  console.log(`relevance floor ${floor}: ${at.length} thin, same questions: ${at.map((s) => s.id).join() === flagged.map((s) => s.id).join()}`);
}
