// Compares Brightwell runs: node compare.mjs <runs dir> <label> [<label> ...]
// Labels starting "model" and "host" are also pooled per mode, and paired per question.
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const [dir, ...labels] = process.argv.slice(2);
const pick = (folder, prefix) => {
  const files = readdirSync(folder).filter((f) => f.startsWith(prefix));
  if (files.length !== 1) throw new Error(`${folder}: expected one ${prefix}* file, found ${files.length}`);
  return JSON.parse(readFileSync(path.join(folder, files[0]), "utf8"));
};
// The harness's own percentile (latencySummary): the value at floor(q * n) of the sorted sample.
const pct = (values, p) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
};

const runs = labels.map((label) => {
  const folder = path.join(dir, label, "locked");
  const findings = pick(folder, "findings.");
  const summary = pick(folder, "live-summary.");
  const checkpoint = pick(folder, "live-checkpoint.");
  const lat = Object.values(checkpoint.latenciesMs).sort((a, b) => a - b);
  if (lat.length !== summary.results.length) throw new Error(`${label}: ${lat.length} latencies for ${summary.results.length} results`);
  const leaks = summary.results.filter((r) => /forbidden/i.test(r.detail ?? "")).length;
  const status = Object.fromEntries(summary.results.map((r) => [r.questionId, r.status]));
  return { label, findings, lat, leaks, status, results: summary.results };
});

const row = (name, f) => console.log(`| ${name} | ${runs.map(f).join(" | ")} |`);
console.log(`| | ${labels.join(" | ")} |`);
console.log(`| --- | ${labels.map(() => "---").join(" | ")} |`);
row("Pass", (r) => `${r.findings.live.passed}/${r.findings.live.scored}`);
row("Forbidden-document leaks", (r) => r.leaks);
row("Refused with evidence", (r) => r.findings.live.refusedWithEvidence);
row("Unavailable", (r) => r.findings.live.unavailable);
row("Keyword-only turns", (r) => r.findings.live.vectorDegradedTurns);
row("Retrieved recall", (r) => r.findings.live.retrievedRecall.toFixed(3));
row("Latency p50", (r) => `${(pct(r.lat, 50) / 1000).toFixed(2)} s`);
row("Latency p90", (r) => `${(pct(r.lat, 90) / 1000).toFixed(2)} s`);
row("Latency p95", (r) => `${(pct(r.lat, 95) / 1000).toFixed(2)} s`);
row("Latency mean", (r) => `${(r.lat.reduce((a, b) => a + b, 0) / r.lat.length / 1000).toFixed(2)} s`);
row("Latency sum", (r) => `${(r.lat.reduce((a, b) => a + b, 0) / 1000).toFixed(0)} s`);
console.log();
console.log(`| Category | ${labels.join(" | ")} |`);
console.log(`| --- | ${labels.map(() => "---").join(" | ")} |`);
for (const category of Object.keys(runs[0].findings.live.byCategory)) {
  row(category, (r) => `${r.findings.live.byCategory[category].passed}/${r.findings.live.byCategory[category].scored}`);
}
console.log();
const ids = Object.keys(runs[0].status);
const differing = ids.filter((id) => new Set(runs.map((r) => r.status[id])).size > 1);
console.log(`Questions whose outcome differs between runs (${differing.length}):`);
for (const id of differing) {
  const category = runs[0].results.find((r) => r.questionId === id).category;
  console.log(`- ${id} (${category}): ${runs.map((r) => `${r.label} ${r.status[id]}`).join(", ")}`);
}
for (const r of runs) {
  console.log(`\n${r.label} failures:`);
  for (const f of r.findings.live.failures) console.log(`- ${f.questionId} (${f.category}): ${f.detail}`);
}

const modes = ["model", "host"].map((mode) => ({ mode, runs: runs.filter((r) => r.label.startsWith(mode)) }));
console.log("\nPooled per mode (all turns of its runs):");
for (const { mode, runs: group } of modes) {
  const all = group.flatMap((r) => r.lat);
  const s = (p) => `${(pct(all, p) / 1000).toFixed(2)} s`;
  console.log(`- ${mode}: n=${all.length}, p50 ${s(50)}, p90 ${s(90)}, p95 ${s(95)}`);
}
const meanOf = (group, id) => group.reduce((sum, r) => sum + r.latencyById[id], 0) / group.length;
for (const r of runs) {
  const folder = path.join(dir, r.label, "locked");
  r.latencyById = pick(folder, "live-checkpoint.").latenciesMs;
}
const deltas = ids.map((id) => meanOf(modes[1].runs, id) - meanOf(modes[0].runs, id));
console.log(
  `Paired per question (host mean minus model mean): median ${(pct(deltas, 50) / 1000).toFixed(2)} s, host faster on ${
    deltas.filter((d) => d < 0).length
  } of ${deltas.length}`,
);
