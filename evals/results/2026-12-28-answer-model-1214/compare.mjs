// Builds comparison.md from the runs in this folder: node evals/results/2026-12-28-answer-model-1214/compare.mjs
// Run it from the repo root. Leaks are recounted here from each question's forbidden documents, not read from the score.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const dir = import.meta.dirname;
const EFFORTS = ["high", "low", "none"];
const LOCKED = [1, 2].flatMap((round) => EFFORTS.map((effort) => `${effort}-${round}`)).sort();
const TUNING = ["t", "d"].flatMap((set) => EFFORTS.map((effort) => `${set}-${effort}`));
const questions = (file) => JSON.parse(readFileSync(`content/brightwell/${file}.json`, "utf8")).questions;
const forbidden = new Map(
  ["questions", "tuning-questions", "tuning-two-document-questions"]
    .flatMap(questions)
    .map((question) => [question.id, question.forbidden_document_ids ?? []]),
);
// The harness's own percentile (latencySummary).
const pct = (values, q) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
};
const load = (label) => {
  const read = (prefix) => {
    const files = readdirSync(path.join(dir, label)).filter((file) => file.startsWith(prefix));
    if (files.length !== 1) throw new Error(`${label}: expected one ${prefix} file, found ${files.length}`);
    return JSON.parse(readFileSync(path.join(dir, label, files[0]), "utf8"));
  };
  const { results } = read("live-summary.");
  const latencies = Object.values(read("live-checkpoint.").latenciesMs);
  if (latencies.length !== results.length) throw new Error(`${label}: ${latencies.length} latencies for ${results.length} rows`);
  const leaks = results.filter((row) => {
    const denied = forbidden.get(row.questionId);
    if (!denied) throw new Error(`${label}: unknown question ${row.questionId}`);
    return [...row.retrievedDocumentIds, ...row.citedDocumentIds].some((id) => denied.includes(id));
  }).length;
  return { label, results, latencies, leaks, live: read("findings.").live };
};
const table = (heads, rows) =>
  [heads, heads.map(() => "---"), ...rows].map((cells) => `| ${cells.join(" | ")} |`).join("\n");
const summary = (runs) =>
  table(
    ["", ...runs.map((run) => run.label)],
    [
      ["Pass", ...runs.map((run) => `${run.live.passed}/${run.live.scored}`)],
      ["Forbidden-document leaks", ...runs.map((run) => run.leaks)],
      ["Unavailable", ...runs.map((run) => run.live.unavailable)],
      ["Keyword-only turns", ...runs.map((run) => run.live.vectorDegradedTurns)],
      ["Retrieved recall", ...runs.map((run) => run.live.retrievedRecall.toFixed(3))],
      ["Refused with evidence", ...runs.map((run) => run.live.refusedWithEvidence)],
      ["Also cites another document", ...runs.map((run) => run.live.citedOtherCount)],
      ["p50 ms", ...runs.map((run) => pct(run.latencies, 0.5))],
      ["p95 ms", ...runs.map((run) => pct(run.latencies, 0.95))],
    ],
  );

const locked = LOCKED.map(load);
const tuning = TUNING.map(load);
const pooled = EFFORTS.map((effort) => {
  const runs = locked.filter((run) => run.label.startsWith(effort));
  const all = runs.flatMap((run) => run.latencies);
  return [effort, runs.reduce((sum, run) => sum + run.live.passed, 0) / runs.length, pct(all, 0.5), pct(all, 0.95)];
});
const rowOf = (run, id) => run.results.find((row) => row.questionId === id);
const missed = locked[0].results.filter(({ questionId }) => locked.some((run) => rowOf(run, questionId).status === "fail"));
const outcome = (row) =>
  row.status === "pass" ? "pass" : row.answerType === "insufficient_evidence" ? "refused" : row.goldRetrievedUncited.length ? "uncited" : "wrong";

writeFileSync(
  path.join(dir, "comparison.md"),
  `# Comparison (made by compare.mjs)

## Locked 120

${summary(locked)}

## Both runs of an effort together

${table(["Effort", "Average pass", "p50 ms", "p95 ms"], pooled)}

## Locked, by category

${table(
  ["Category", ...LOCKED],
  Object.keys(locked[0].live.byCategory).map((category) => [
    category,
    ...locked.map(({ live }) => `${live.byCategory[category].passed}/${live.byCategory[category].scored}`),
  ]),
)}

## Every locked question that missed at least once

"uncited": answered, and an expected document was retrieved but not cited. "refused": said there isn't enough evidence.
"wrong": any other miss.

${table(
  ["Question", "Category", ...LOCKED, "Missed"],
  missed.map(({ questionId, category }) => {
    const cells = locked.map((run) => outcome(rowOf(run, questionId)));
    return [questionId, category, ...cells, `${cells.filter((cell) => cell !== "pass").length} of 6`];
  }),
)}

## Tuning (t) and two-document (d) questions

${summary(tuning)}

${tuning.map((run) => `- ${run.label} missed: ${run.live.failures.map((failure) => failure.questionId).join(", ")}`).join("\n")}
`,
);
