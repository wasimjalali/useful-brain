/**
 * Free. Proves live-floor-speed-eval.ts and score-speed.ts with a stand-in for both Brains: alternating order, a pair
 * that fails halfway, the resume, a wrong floor, the spending limit and a known slowdown the scorer has to find.
 * Usage: jiti prove-speed.ts <new folder>
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { CHAT_MODEL_ID } from "../../../src/lib/models/selection";
import { SpendLimit, measure, pairsOf, parseTurns, type Side } from "./live-floor-speed-eval";
import { medianInterval, speedReport } from "./score-speed";

const URLS: Record<Side, string> = { "0.05": "http://high", "0.035": "http://low" };
const SLOWER_MS = 30;
const folder = process.argv[2];
if (!folder) throw new Error("usage: prove-speed.ts <new folder>");
mkdirSync(folder);

let asked: Array<{ side: Side; question: string }> = [];
let failAt = Infinity;
let inputTokens = 1000;
let floors: Record<Side, string> = { "0.05": "0.05", "0.035": "0.035" };

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const side: Side = String(input).startsWith(URLS["0.05"]) ? "0.05" : "0.035";
  const body = JSON.parse(String(init?.body)) as { question: string; assumePrincipal: { userId: string }; evalReasoningEffort: string };
  assert.equal(body.evalReasoningEffort, "high");
  asked.push({ side, question: body.question });
  if (asked.length === failAt) return Response.json({ message: "stand-in outage" }, { status: 400 });
  await new Promise((resolve) => setTimeout(resolve, side === "0.035" ? 5 + SLOWER_MS : 5));
  const answer = "I do not have enough retrieved evidence to answer that question.";
  return Response.json({
    answer,
    structuredAnswer: { answerType: "insufficient_evidence", paragraphs: [{ text: answer, citations: [] }] },
    retrieval: { results: [], citations: [], evidence: [] },
    citations: [],
    answerModel: CHAT_MODEL_ID,
    promptVersion: "grounded-answer.v18",
    retrievalConfigVersion: `real-stack|floor${floors[side]}|top8|effort-high`,
    assumedPrincipal: { userId: body.assumePrincipal.userId },
    evalTrace: { modelCalls: 2, inputTokens, cachedTokens: 0, outputTokens: 100, brainMs: 4, searches: [{ query: "q", hits: 3, ms: 2 }] },
  });
}) as typeof fetch;

const read = (file: string) => parseTurns(readFileSync(file, "utf8"));

async function main() {
  const file = path.join(folder, "turns.jsonl");
  // Two warm-ups and three pairs, then the second half of the fourth pair fails.
  failAt = 10;
  await assert.rejects(measure(URLS, file, 0), /stand-in outage/);
  assert.equal(pairsOf(read(file)).size, 3, "a half pair doesn't count");
  assert.equal(read(file).filter((turn) => "failed" in turn).length, 1);
  const order = asked.slice(2).map((turn) => turn.side);
  assert.deepEqual(order, ["0.05", "0.035", "0.035", "0.05", "0.05", "0.035", "0.035", "0.05"], "the first side alternates");
  for (let at = 2; at < 10; at += 2) assert.equal(asked[at].question, asked[at + 1].question, "a pair is one question, back to back");

  failAt = Infinity;
  asked = [];
  await measure(URLS, file, 0);
  assert.equal(asked.length, 2 + 97 * 2, "a resume warms up again and asks what's missing, the half pair in full");
  assert.equal(pairsOf(read(file)).size, 100);
  asked = [];
  await measure(URLS, file, 0);
  assert.equal(asked.length, 0, "a finished run asks nothing");

  const report = speedReport(read(file));
  assert.match(report, /^100 of 100 pairs\. 206 turns asked, 1 failed/);
  const median = Number(/## Both sets[\s\S]*?median \+([\d.]+) s \(95% interval \+/.exec(report)?.[1]);
  assert.ok(Math.abs(median * 1000 - SLOWER_MS) <= 15, `the scorer found ${median} s of a ${SLOWER_MS} ms slowdown`);

  // By hand: for 100 values the 95% interval runs from the 40th smallest to the 40th largest, and 5 are too few.
  assert.deepEqual(medianInterval(Array.from({ length: 100 }, (_, index) => index + 1)), [40, 61]);
  assert.equal(medianInterval([1, 2, 3, 4, 5]), null);

  floors = { "0.05": "0.035", "0.035": "0.035" };
  await assert.rejects(measure(URLS, path.join(folder, "wrong-floor.jsonl"), 0), /the 0\.05 Brain runs/);
  floors = { "0.05": "0.05", "0.035": "0.035" };

  // 20,000 tokens a turn is $0.0061, so the limit comes long before the last pair.
  inputTokens = 20_000;
  const dear = path.join(folder, "dear.jsonl");
  await assert.rejects(measure(URLS, dear, 0), (error) => error instanceof SpendLimit);
  const spent = read(dear).reduce((sum, turn) => sum + turn.usd, 0);
  assert.ok(spent > 0.42 && spent <= 0.4522, `stopped at $${spent.toFixed(4)}`);
  assert.match(speedReport(read(dear)), /NOT FINISHED/);
  console.log(`PROVED. The spending limit stopped at $${spent.toFixed(3)}. The numbers below are the stand-in's.\n\n${report.split("\n").slice(0, 16).join("\n")}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
