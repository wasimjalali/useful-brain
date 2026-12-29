/**
 * Scores the pairs run.sh finished. No model call. Exits 1 when a pair misses the gate, fixed before any run:
 * right answers not lower in host mode, p50 to the full answer at least 0.8 s faster, 0 leaks.
 *
 *   npx jiti evals/results/2026-12-29-host-first-rewrite/score.ts evals/results/2026-12-29-host-first-rewrite/runs 1 2
 *
 * It reads run.sh's own folder (verify/host-first-rewrite/out) or the compressed runs kept here.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";

import { canAccessChunk } from "../../../src/lib/acl/access";
import { loadBrightwellQuestions } from "../../../src/lib/eval/brightwell-questions";
import { brightwellSeedDocuments } from "../../../src/lib/eval/brightwell-seed";
import type { BrightwellAnswerScore } from "../../../src/lib/eval/live-brightwell-eval";

const FASTER_MS = 800;
const MODES = ["model", "host"] as const;
const SETS = { two: "tuning-two-document-questions.json", tuning: "tuning-questions.json" };

type Trace = { question: string; thin?: true; modelCalls?: number; searches?: unknown[] };
type Turn = { id: string; right: boolean; leaked: string[]; fullMs: number; firstMs: number; thin: boolean; modelCalls: number; searches: number };

const documents = new Map(brightwellSeedDocuments().map((document) => [document.documentId, document]));

function turnsOf(out: string, mode: string, pair: string): Turn[] {
  return Object.entries(SETS).flatMap(([set, file]) => {
    const dir = path.join(out, `${mode}-${set}-${pair}`);
    const read = (name: string) => {
      const file = path.join(dir, name);
      return existsSync(file) ? readFileSync(file, "utf8") : gunzipSync(readFileSync(`${file}.gz`)).toString("utf8");
    };
    const results = (JSON.parse(read("live-summary.json")) as { results: BrightwellAnswerScore[] }).results;
    const { latenciesMs } = JSON.parse(read("live-checkpoint.json")) as { latenciesMs: Record<string, number> };
    // A thin line comes before its turn's own line, and a question asked again after a stop counts its last turn only.
    const traced = new Map<string, Trace & { thin?: true }>();
    let thin = new Set<string>();
    for (const line of read("trace.txt").trim().split("\n")) {
      const trace = JSON.parse(line.slice("TRACE ".length)) as Trace;
      if (trace.modelCalls === undefined) {
        thin.add(trace.question);
        continue;
      }
      traced.set(trace.question, { ...trace, ...(thin.has(trace.question) ? { thin: true } : {}) });
      thin = new Set();
    }
    const { questions } = loadBrightwellQuestions(path.join(process.cwd(), "content/brightwell", file));
    return questions.map((question) => {
      const id = question.questionId;
      const result = results.find((row) => row.questionId === id);
      const trace = traced.get(question.query);
      const fullMs = latenciesMs[id];
      if (!result || !trace || fullMs === undefined) {
        throw new Error(`${dir}: ${id} has no ${!result ? "score" : !trace ? "trace" : "latency"}`);
      }
      // The tuning sets name no forbidden documents, so a leak is any document the asker may not read.
      const leaked = result.retrievedDocumentIds.filter((documentId) => {
        const document = documents.get(documentId);
        return !document || !canAccessChunk(question.principal, document).allowed;
      });
      return {
        id,
        right: result.status === "pass",
        leaked,
        fullMs,
        // An answer with nothing shown early (a table, a refusal) shows its first word when it's finished.
        firstMs: result.earlyParagraphs?.firstMs ?? fullMs,
        thin: trace.thin === true,
        modelCalls: trace.modelCalls!,
        searches: trace.searches?.length ?? 0,
      };
    });
  });
}

/** The harness's percentile: the value at floor(q × n) of the sorted sample. */
const at = (values: number[], q: number) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(q * values.length))];
const seconds = (ms: number) => `${(ms / 1000).toFixed(2)}s`;
const mean = (values: number[]) => (values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(2);

const [out, ...pairs] = process.argv.slice(2);
if (!out || pairs.length === 0) throw new Error("usage: score.ts <out folder> <pair> [<pair> ...]");
let passed = true;
for (const pair of pairs) {
  const runs = Object.fromEntries(MODES.map((mode) => [mode, turnsOf(out, mode, pair)])) as Record<(typeof MODES)[number], Turn[]>;
  for (const mode of MODES) {
    const turns = runs[mode];
    const thin = turns.filter((turn) => turn.thin);
    const first = turns.map((turn) => turn.firstMs);
    const full = turns.map((turn) => turn.fullMs);
    console.log(
      `${mode}-${pair}: right ${turns.filter((turn) => turn.right).length}/${turns.length}, leaks ${turns.filter((turn) => turn.leaked.length > 0).length}, ` +
        `first word p50 ${seconds(at(first, 0.5))} p90 ${seconds(at(first, 0.9))}, full answer p50 ${seconds(at(full, 0.5))} p90 ${seconds(at(full, 0.9))}, ` +
        `model calls ${mean(turns.map((turn) => turn.modelCalls))}, searches ${mean(turns.map((turn) => turn.searches))}` +
        (mode === "host" ? `, thin ${thin.length}/${turns.length} (${thin.filter((turn) => turn.right).length} right)` : ""),
    );
    for (const turn of turns) if (turn.leaked.length > 0) console.log(`  LEAK ${turn.id}: ${turn.leaked.join(", ")}`);
  }
  const { model, host } = runs;
  const moved = (from: Turn[], to: Turn[]) =>
    from.filter((turn, index) => turn.right && !to[index].right).map((turn) => `${turn.id}${host.find((h) => h.id === turn.id)?.thin ? " (thin)" : ""}`).join(", ") || "none";
  console.log(`  right only in model: ${moved(model, host)}\n  right only in host: ${moved(host, model)}`);
  const gained = at(model.map((turn) => turn.fullMs), 0.5) - at(host.map((turn) => turn.fullMs), 0.5);
  const right = (turns: Turn[]) => turns.filter((turn) => turn.right).length;
  const checks = {
    "right answers not lower": right(host) >= right(model),
    [`p50 ${seconds(gained)} faster (needs ${seconds(FASTER_MS)})`]: gained >= FASTER_MS,
    "0 leaks": [...model, ...host].every((turn) => turn.leaked.length === 0),
  };
  for (const [check, ok] of Object.entries(checks)) console.log(`  ${ok ? "PASS" : "MISS"} ${check}`);
  passed &&= Object.values(checks).every(Boolean);
}
process.exitCode = passed ? 0 : 1;
