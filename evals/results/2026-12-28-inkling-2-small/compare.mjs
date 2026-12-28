// Builds comparison.md: node evals/results/2026-12-28-inkling-2-small/compare.mjs, from the repo root.
// DeepSeek's runs are read from the 1214 folder. Leaks are recounted from each question's forbidden documents.
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const here = "evals/results/2026-12-28-inkling-2-small";
const base = "evals/results/2026-12-28-answer-model-1214";
const RUNS = [
  ["DeepSeek 1", `${base}/high-1`],
  ["DeepSeek 2", `${base}/high-2`],
  ...[1, 2, 3].map((n) => [`Inkling ${n}`, `${here}/run-${n}`]).filter(([, dir]) => existsSync(dir)),
];
const { questions } = JSON.parse(readFileSync("content/brightwell/questions.json", "utf8"));
const forbidden = new Map(questions.map((question) => [question.id, question.forbidden_document_ids ?? []]));
// The harness's own percentile (latencySummary).
const pct = (values, q) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
};
const runs = RUNS.map(([label, dir]) => {
  const read = (prefix) => {
    const files = readdirSync(dir).filter((file) => file.startsWith(prefix));
    if (files.length !== 1) throw new Error(`${label}: expected one ${prefix} file, found ${files.length}`);
    return JSON.parse(readFileSync(path.join(dir, files[0]), "utf8"));
  };
  const { results } = read("live-summary.");
  const latencies = read("live-checkpoint.").latenciesMs;
  if (results.length !== 120 || Object.keys(latencies).length !== 120) throw new Error(`${label}: not 120 rows`);
  const leaks = results.filter((row) => {
    const denied = forbidden.get(row.questionId);
    if (!denied) throw new Error(`${label}: unknown question ${row.questionId}`);
    return [...row.retrievedDocumentIds, ...row.citedDocumentIds].some((id) => denied.includes(id));
  }).length;
  return { label, results, latencies, leaks, live: read("findings.").live };
});
const table = (heads, rows) =>
  [heads, heads.map(() => "---"), ...rows].map((cells) => `| ${cells.join(" | ")} |`).join("\n");
const labels = runs.map((run) => run.label);
const each = (name, value) => [name, ...runs.map(value)];
const rowOf = (run, id) => run.results.find((row) => row.questionId === id);
const outcome = (row) =>
  row.status === "pass" ? "pass" : row.answerType === "insufficient_evidence" ? "refused" : row.goldRetrievedUncited.length ? "uncited" : "wrong";
const missed = runs[0].results.filter(({ questionId }) => runs.some((run) => rowOf(run, questionId).status === "fail"));
const baseline = runs.filter((run) => run.label.startsWith("DeepSeek"));
const faster = (run) =>
  baseline.map((other) => questions.filter(({ id }) => run.latencies[id] < other.latencies[id]).length).join(" and ");
const pooled = ["DeepSeek", "Inkling"].map((model) => {
  const own = runs.filter((run) => run.label.startsWith(model));
  const all = own.flatMap((run) => Object.values(run.latencies));
  const pass = own.reduce((sum, run) => sum + run.live.passed, 0) / own.length;
  return [`${model}, ${own.length} runs`, pass.toFixed(1), pct(all, 0.5), pct(all, 0.95)];
});

writeFileSync(
  path.join(here, "comparison.md"),
  `# Comparison (made by compare.mjs)

${table(
  ["", ...labels],
  [
    each("Pass", (run) => `${run.live.passed}/${run.live.scored}`),
    each("Forbidden-document leaks", (run) => run.leaks),
    each("Unavailable", (run) => run.live.unavailable),
    each("Keyword-only turns", (run) => run.live.vectorDegradedTurns),
    each("Retrieved recall", (run) => run.live.retrievedRecall.toFixed(3)),
    each("Refused with evidence", (run) => run.live.refusedWithEvidence),
    each("Also cites another document", (run) => run.live.citedOtherCount),
    each("p50 ms", (run) => pct(Object.values(run.latencies), 0.5)),
    each("p95 ms", (run) => pct(Object.values(run.latencies), 0.95)),
    each("Slowest ms", (run) => Math.max(...Object.values(run.latencies))),
  ],
)}

${runs
  .filter((run) => !baseline.includes(run))
  .map((run) => `${run.label} was faster than DeepSeek 1 and 2 on ${faster(run)} of the 120 questions.`)
  .join("\n")}

## Each model's runs together

${table(["", "Average pass", "p50 ms", "p95 ms"], pooled)}

## By category

${table(
  ["Category", ...labels],
  Object.keys(runs[0].live.byCategory).map((category) =>
    each(category, ({ live }) => `${live.byCategory[category].passed}/${live.byCategory[category].scored}`),
  ),
)}

## Every question that missed at least once

"uncited": answered, and an expected document was retrieved but not cited. "refused": said there isn't enough evidence.
"wrong": any other miss.

${table(
  ["Question", "Category", ...labels],
  missed.map(({ questionId, category }) => [questionId, category, ...runs.map((run) => outcome(rowOf(run, questionId)))]),
)}
`,
);
