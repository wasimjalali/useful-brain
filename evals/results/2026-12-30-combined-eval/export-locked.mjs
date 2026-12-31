/**
 * The locked run as it ships (run 2), in the two files the Evals page's score is checked against (full-check.test.ts).
 * Usage, from the repo root: node evals/results/2026-12-30-combined-eval/export-locked.mjs
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";

const here = import.meta.dirname;
const lines = gunzipSync(readFileSync(path.join(here, "turns.jsonl.gz"))).toString("utf8").trim().split("\n").map((line) => JSON.parse(line));
const finished = new Set(lines.filter(({ kind }) => kind === "finished").map(({ attempt }) => attempt));
const rows = lines
  .filter(({ kind, unit, attempt }) => kind === "asked" && unit.startsWith("locked/main/2/") && finished.has(attempt))
  .sort((left, right) => left.id.localeCompare(right.id));
const same = (name, values) => {
  const all = [...new Set(values)];
  if (all.length !== 1) throw new Error(`${name} isn't the same in every row: ${all.join(", ")}`);
  return all[0];
};
if (rows.length !== 120 || new Set(rows.map(({ id }) => id)).size !== 120) throw new Error(`expected 120 questions, got ${rows.length} rows`);

const byCategory = {};
for (const { category, right } of rows) {
  const kind = (byCategory[category] ??= { scored: 0, passed: 0 });
  kind.scored += 1;
  kind.passed += right ? 1 : 0;
}
const documents = (results) => [...new Set(results.map(({ documentId }) => documentId))];
const out = {
  findings: {
    corpus: "brightwell",
    model: same("model", rows.map(({ response }) => response.answerModel)),
    pipelineVersion: same("pipelineVersion", rows.map(({ pipelineVersion }) => pipelineVersion)),
    live: {
      scored: rows.length,
      passed: rows.filter(({ right }) => right).length,
      byCategory,
      failures: rows.filter(({ right }) => !right).map(({ id, category, detail }) => ({ questionId: id, category, detail })),
    },
  },
  "live-summary": {
    results: rows.map(({ id, category, answerType, right, response }) => {
      const found = response.retrieval?.results ?? [];
      const labels = new Set((response.structuredAnswer?.paragraphs ?? []).flatMap(({ citations }) => citations));
      return {
        questionId: id,
        category,
        answerType,
        status: right ? "pass" : "fail",
        retrievedDocumentIds: documents(found),
        citedDocumentIds: documents(found.filter(({ citationLabel }) => labels.has(citationLabel))),
      };
    }),
  },
};
mkdirSync(path.join(here, "locked-2"), { recursive: true });
for (const [name, value] of Object.entries(out)) {
  writeFileSync(path.join(here, "locked-2", `${name}.json.gz`), gzipSync(`${JSON.stringify(value, null, 1)}\n`));
}
