/**
 * Asks each tuning question of two Brains that differ only in the relevance floor, back to back and one call at a time,
 * so both sides see the same load. The side that goes first alternates by question. Every turn is one JSON line. A pair
 * counts only when both turns came through at the first try: a pair that stopped halfway is asked again in full.
 * The two-document set runs first. Run it through run-speed.sh; score-speed.ts reads the lines.
 *
 * Usage: jiti live-floor-speed-eval.ts <Brain at 0.05> <Brain at 0.035> <turns.jsonl>
 * (The name matches the pattern the other eval drivers look for before they start.)
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { loadBrightwellQuestions, type BrightwellQuestion } from "../../../src/lib/eval/brightwell-questions";
import { brightwellSeedDocuments } from "../../../src/lib/eval/brightwell-seed";
import { assertBrightwellCorpus, scoreBrightwellAnswer, toEvalQuestion } from "../../../src/lib/eval/live-brightwell-eval";
import {
  assertNoFailedCalls,
  confirmedPipelineVersion,
  ensureSeeded,
  liveTurn,
  toEvalAnswer,
  waitForPace,
} from "../../../src/lib/eval/live-northwind-eval";
import { CHAT_MODEL_ID } from "../../../src/lib/models/selection";

export const SETS = ["two", "tuning"] as const;
export const SIDES = ["0.05", "0.035"] as const;
export type SetName = (typeof SETS)[number];
export type Side = (typeof SIDES)[number];

const FILES: Record<SetName, string> = { two: "tuning-two-document-questions.json", tuning: "tuning-questions.json" };
const PACE_MS = 10_000;
/** Workers AI prices of DeepSeek V4.1 Flash per million tokens, 2026-12-29. */
const PRICE = { input: 0.3, cached: 0.006, output: 1.2 };
/** The most this may spend on DeepSeek, warm-ups and discarded turns included. */
const MAX_USD = 0.45;
/** What an attempt with no figures is counted as, and what must be left before a pair starts. */
const UNKNOWN_TURN_USD = 0.005;
const PAIR_USD = 0.01;

type Search = { query: string; hits: number; ms: number };
type EvalTrace = {
  modelCalls: number;
  brainMs: number;
  searches: Search[];
  inputTokens: number | null;
  cachedTokens: number | null;
  outputTokens: number | null;
};
type Asked = {
  set: SetName | "warm";
  id: string;
  side: Side;
  /** The attempt both turns of a pair share. */
  pair: string;
  /** 1 for the side asked first. */
  position: number;
  startedAt: string;
  usd: number;
};
export type FinishedTurn = Asked & {
  ms: number;
  brainMs: number;
  modelCalls: number;
  searches: Search[];
  inputTokens: number;
  cachedTokens: number;
  outputTokens: number;
  right: boolean;
  detail: string;
  answerType: string;
  retrievedDocumentIds: string[];
  pipelineVersion: string;
  given: unknown;
};
export type SpeedTurn = FinishedTurn | (Asked & { failed: string });
export type Pair = Record<Side, FinishedTurn>;

/** The money is spent, so there's nothing to resume. */
export class SpendLimit extends Error {}

export function questionsOf(set: SetName): BrightwellQuestion[] {
  return loadBrightwellQuestions(path.join(process.cwd(), "content/brightwell", FILES[set])).questions;
}

export function parseTurns(text: string): SpeedTurn[] {
  return text.split("\n").filter(Boolean).map((line) => JSON.parse(line) as SpeedTurn);
}

/** The finished pairs, by "<set> <question>". */
export function pairsOf(turns: SpeedTurn[]): Map<string, Pair> {
  const attempts = new Map<string, FinishedTurn[]>();
  for (const turn of turns) {
    if (!("failed" in turn) && turn.set !== "warm") attempts.set(turn.pair, [...(attempts.get(turn.pair) ?? []), turn]);
  }
  const pairs = new Map<string, Pair>();
  for (const both of attempts.values()) {
    const [high, low] = SIDES.map((side) => both.find((turn) => turn.side === side));
    if (high && low) pairs.set(`${high.set} ${high.id}`, { "0.05": high, "0.035": low });
  }
  return pairs;
}

export async function measure(urls: Record<Side, string>, file: string, paceMs = PACE_MS): Promise<void> {
  const turns = existsSync(file) ? parseTurns(readFileSync(file, "utf8")) : [];
  const versions: Partial<Record<Side, string>> = {};
  for (const turn of turns) if (!("failed" in turn)) versions[turn.side] = turn.pipelineVersion;
  const done = new Set(pairsOf(turns).keys());
  let spent = turns.reduce((sum, turn) => sum + turn.usd, 0);
  let lastStartedAt: number | undefined;
  const save = (turn: SpeedTurn) => {
    spent += turn.usd;
    appendFileSync(file, `${JSON.stringify(turn)}\n`);
  };

  const ask = async (question: BrightwellQuestion, asked: Pick<Asked, "set" | "side" | "pair" | "position">) => {
    await waitForPace(lastStartedAt, paceMs);
    const { questionId: id, principal } = question;
    const base = { ...asked, id, startedAt: new Date().toISOString() };
    let tries = 0;
    let startedAt = 0;
    let usd: number | undefined;
    try {
      const body = JSON.stringify({
        question: question.query,
        requestId: `eval-speed-${id}-${Date.now()}`,
        persistConversation: false,
        assumePrincipal: { userId: principal.userId, roles: principal.roles, departments: principal.departments },
        evalReasoningEffort: "high",
      });
      const response = await liveTurn(urls[asked.side], id, () => {
        tries += 1;
        startedAt = lastStartedAt = Date.now();
        return { method: "POST", body };
      });
      const ms = Date.now() - startedAt;
      const trace = (response as typeof response & { evalTrace?: EvalTrace }).evalTrace;
      if (!trace || trace.inputTokens === null || trace.outputTokens === null) {
        throw new Error(`${id}: the Brain sent no usage: does it run with speed-trace.patch?`);
      }
      const { inputTokens, outputTokens } = trace;
      const cachedTokens = trace.cachedTokens ?? 0;
      usd = ((inputTokens - cachedTokens) * PRICE.input + cachedTokens * PRICE.cached + outputTokens * PRICE.output) / 1e6;
      if (tries > 1) throw new Error(`${id}: answered at try ${tries}, so its time doesn't count`);
      if (response.assumedPrincipal?.userId !== principal.userId) throw new Error(`${id}: the Brain didn't answer as ${principal.userId}`);
      const pipelineVersion = confirmedPipelineVersion(id, response, CHAT_MODEL_ID, versions[asked.side], "high");
      if (!pipelineVersion.includes(`|floor${asked.side}|`)) throw new Error(`${id}: the ${asked.side} Brain runs ${pipelineVersion}`);
      versions[asked.side] = pipelineVersion;
      assertNoFailedCalls(id, response);
      const given = toEvalAnswer(response);
      const score = scoreBrightwellAnswer(toEvalQuestion(question), given);
      if (score.vectorDegradedCount > 0) throw new Error(`${id}: a vector search failed inside the turn`);
      save({
        ...base,
        usd,
        ms,
        brainMs: trace.brainMs,
        modelCalls: trace.modelCalls,
        searches: trace.searches,
        inputTokens,
        cachedTokens,
        outputTokens,
        right: score.status === "pass",
        detail: score.detail,
        answerType: score.answerType,
        retrievedDocumentIds: score.retrievedDocumentIds,
        pipelineVersion,
        given,
      });
    } catch (error) {
      // Attempts that sent no figures are counted at a dear turn's price.
      const unknown = usd === undefined ? Math.max(1, tries) : tries - 1;
      save({ ...base, usd: (usd ?? 0) + unknown * UNKNOWN_TURN_USD, failed: error instanceof Error ? error.message : String(error) });
      throw error;
    }
  };

  const waiting = SETS.flatMap((set) => questionsOf(set).map((question, index) => ({ set, question, index })));
  const total = waiting.length;
  const left = waiting.filter(({ set, question }) => !done.has(`${set} ${question.questionId}`));
  const mayAsk = () => {
    if (spent + PAIR_USD > MAX_USD) {
      throw new SpendLimit(`stopped before $${MAX_USD}: about $${spent.toFixed(3)} spent, ${done.size} of ${total} pairs done`);
    }
  };
  if (left.length === 0) return;
  // The Brains have just started: one question of another set warms each side and is never scored.
  mayAsk();
  const [warm] = loadBrightwellQuestions(path.join(process.cwd(), "content/brightwell/tuning-whole-questions.json")).questions;
  const warmPair = `warm-${Date.now()}`;
  for (const [at, side] of SIDES.entries()) await ask(warm, { set: "warm", side, pair: warmPair, position: at + 1 });
  for (const { set, question, index } of left) {
    mayAsk();
    const order = index % 2 === 0 ? SIDES : [...SIDES].reverse();
    const pair = `${question.questionId}-${Date.now()}`;
    for (const [at, side] of order.entries()) await ask(question, { set, side, pair, position: at + 1 });
    done.add(`${set} ${question.questionId}`);
    process.stderr.write(`${done.size} of ${total} pairs, about $${spent.toFixed(3)}\n`);
  }
}

async function main() {
  const [high, low, file] = process.argv.slice(2);
  if (!high || !low || !file) throw new Error("usage: live-floor-speed-eval.ts <Brain at 0.05> <Brain at 0.035> <turns.jsonl>");
  const urls: Record<Side, string> = { "0.05": high, "0.035": low };
  const seed = brightwellSeedDocuments();
  const ids = seed.map((document) => document.documentId);
  for (const side of SIDES) {
    await ensureSeeded(urls[side], async () => seed);
    await assertBrightwellCorpus(urls[side], ids);
  }
  await measure(urls, file);
}

if (path.basename(process.argv[1] ?? "") === "live-floor-speed-eval.ts") {
  main().catch((error: Error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = error instanceof SpendLimit ? 4 : 1;
  });
}
