/**
 * Compares the two floors on the pairs live-floor-speed-eval.ts finished. No model call. A difference is always 0.035
 * minus 0.05, on the same question. Usage: jiti score-speed.ts <turns.jsonl or .gz>
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";

import { canAccessChunk } from "../../../src/lib/acl/access";
import { brightwellSeedDocuments } from "../../../src/lib/eval/brightwell-seed";
import { SETS, SIDES, pairsOf, parseTurns, questionsOf, type FinishedTurn, type Pair, type Side, type SpeedTurn } from "./live-floor-speed-eval";

type Row = Pair & { id: string; leaks: Side[] };

const sorted = (values: number[]) => [...values].sort((left, right) => left - right);
/** The harness's percentile: the value at floor(q × n) of the sorted sample. */
const at = (values: number[], q: number) => sorted(values)[Math.min(values.length - 1, Math.floor(q * values.length))];
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const median = (values: number[]) => (sorted(values)[Math.floor((values.length - 1) / 2)] + sorted(values)[Math.floor(values.length / 2)]) / 2;
const seconds = (ms: number) => `${(ms / 1000).toFixed(2)} s`;
const signed = (ms: number) => `${ms >= 0 ? "+" : ""}${seconds(ms)}`;

/**
 * An interval that holds the true median at least 95% of the time whatever the shape: from the k-th smallest to the k-th
 * largest value, for the largest k a fair coin allows. Null when there are too few values for one.
 */
export function medianInterval(values: number[]): [number, number] | null {
  const n = values.length;
  let term = 0.5 ** n;
  let tail = term;
  let k = 0;
  while (tail <= 0.025) {
    k += 1;
    term *= (n - k + 1) / k;
    tail += term;
  }
  const list = sorted(values);
  return k === 0 ? null : [list[k - 1], list[n - k]];
}

function section(name: string, rows: Row[]): string[] {
  const out = ["", `## ${name}, ${rows.length} pairs`, ""];
  if (rows.length === 0) return out;
  out.push(
    "| Floor | Right | Leaks | Mean | p50 | p90 | Model calls | Searches | Time in searches | Passages | Input tokens | From cache | Output tokens |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|---|",
  );
  for (const side of SIDES) {
    const own = rows.map((row) => row[side]);
    const ms = own.map((turn) => turn.ms);
    const average = (value: (turn: FinishedTurn) => number) => mean(own.map(value));
    const cells = [
      side,
      `${own.filter((turn) => turn.right).length}/${own.length}`,
      rows.filter((row) => row.leaks.includes(side)).length,
      seconds(mean(ms)),
      seconds(at(ms, 0.5)),
      seconds(at(ms, 0.9)),
      average((turn) => turn.modelCalls).toFixed(2),
      average((turn) => turn.searches.length).toFixed(2),
      seconds(average((turn) => turn.searches.reduce((sum, search) => sum + search.ms, 0))),
      average((turn) => turn.searches.reduce((sum, search) => sum + search.hits, 0)).toFixed(1),
      average((turn) => turn.inputTokens).toFixed(0),
      average((turn) => turn.cachedTokens).toFixed(0),
      average((turn) => turn.outputTokens).toFixed(0),
    ];
    out.push(`| ${cells.join(" | ")} |`);
  }
  const change = (group: Row[]) => group.map((row) => row["0.035"].ms - row["0.05"].ms);
  const interval = medianInterval(change(rows));
  out.push(
    "",
    `Paired difference (0.035 minus 0.05): median ${signed(median(change(rows)))}` +
      (interval ? ` (95% interval ${signed(interval[0])} to ${signed(interval[1])})` : "") +
      `, mean ${signed(mean(change(rows)))}, slower on ${change(rows).filter((ms) => ms > 0).length} of ${rows.length}.`,
    "",
  );
  // The side asked second finds the start of the same prompt in the model's cache, so the order matters.
  for (const first of SIDES) {
    const group = rows.filter((row) => row[first].position === 1);
    if (group.length > 0) out.push(`- ${first} asked first, ${group.length} pairs: median ${signed(median(change(group)))}`);
  }
  const same = rows.filter((row) => row["0.05"].modelCalls === row["0.035"].modelCalls);
  if (same.length > 0) out.push(`- Same number of model calls, ${same.length} pairs: median ${signed(median(change(same)))}`);
  const only = (winner: Side, loser: Side) => rows.filter((row) => row[winner].right && !row[loser].right).map((row) => row.id).join(", ") || "none";
  out.push(`- Right only at 0.05: ${only("0.05", "0.035")}`, `- Right only at 0.035: ${only("0.035", "0.05")}`);
  return out;
}

export function speedReport(turns: SpeedTurn[]): string {
  const pairs = pairsOf(turns);
  const documents = new Map(brightwellSeedDocuments().map((document) => [document.documentId, document]));
  const sets = SETS.map((set) => ({
    set,
    rows: questionsOf(set).flatMap((question): Row[] => {
      const pair = pairs.get(`${set} ${question.questionId}`);
      if (!pair) return [];
      // The tuning sets name no forbidden documents, so a leak is any document the asker may not read.
      const leaks = SIDES.filter((side) =>
        pair[side].retrievedDocumentIds.some((id) => {
          const document = documents.get(id);
          return !document || !canAccessChunk(question.principal, document).allowed;
        }),
      );
      return [{ ...pair, id: question.questionId, leaks }];
    }),
  }));
  const rows = sets.flatMap((entry) => entry.rows);
  const total = SETS.reduce((sum, set) => sum + questionsOf(set).length, 0);
  const usd = turns.reduce((sum, turn) => sum + turn.usd, 0);
  const out = [
    `${rows.length} of ${total} pairs${rows.length < total ? " (NOT FINISHED)" : ""}. ${turns.length} turns asked, ${turns.filter((turn) => "failed" in turn).length} failed, about $${usd.toFixed(3)} of DeepSeek.`,
    ...section("Both sets", rows),
    ...sets.flatMap((entry) => section(entry.set === "two" ? "Two-document questions" : "Tuning questions", entry.rows)),
    "",
    "## Every question",
    "",
    "| Question | 0.05 | 0.035 | Difference | Model calls | Searches | Input tokens |",
    "|---|---|---|---|---|---|---|",
  ];
  for (const row of rows) {
    const [high, low] = [row["0.05"], row["0.035"]];
    const time = (turn: FinishedTurn) => `${seconds(turn.ms)}${turn.right ? "" : " (wrong)"}`;
    out.push(
      `| ${[row.id, time(high), time(low), signed(low.ms - high.ms), `${high.modelCalls}, ${low.modelCalls}`, `${high.searches.length}, ${low.searches.length}`, `${high.inputTokens}, ${low.inputTokens}`].join(" | ")} |`,
    );
  }
  return out.join("\n");
}

if (path.basename(process.argv[1] ?? "") === "score-speed.ts") {
  const file = process.argv[2];
  if (!file) throw new Error("usage: score-speed.ts <turns.jsonl or .gz>");
  const bytes = readFileSync(file);
  process.stdout.write(`${speedReport(parseTurns((file.endsWith(".gz") ? gunzipSync(bytes) : bytes).toString("utf8")))}\n`);
}
