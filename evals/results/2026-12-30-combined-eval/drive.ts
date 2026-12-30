/**
 * Asks the planned turns one at a time and writes every line to one JSONL file, which is also what a stopped run goes
 * on from. Money is counted from the calls in the Brain's log. A turn's "started" line is written before it's asked, so
 * a crash still counts as spent.
 */
import { appendFileSync, closeSync, existsSync, fstatSync, openSync, readFileSync, readSync } from "node:fs";

import { scoreBrightwellAnswer, toEvalQuestion } from "../../../src/lib/eval/live-brightwell-eval";
import { confirmedPipelineVersion, toEvalAnswer } from "../../../src/lib/eval/live-northwind-eval";
import { CHAT_MODEL_ID } from "../../../src/lib/models/selection";
import type { GroundedAnswerResponse } from "../../../src/lib/rag/grounded-answer";
import { PROMPTS, type Arm, type FirstSearch, type PlannedTurn, type StepName, type Unit } from "./plan";

/** Workers AI prices of DeepSeek V4.1 Flash per million tokens, 2026-12-29. */
const PRICE = { input: 0.3, cached: 0.006, output: 1.2 };
export const TOTAL_USD = 3.5;
/** Kept back until the locked run. */
export const LOCKED_USD = 0.25;
/** What must be left before a turn starts: more than the dearest turn the limits allow. */
const RESERVE_USD = 0.06;
/** A turn that left no figures (a crash, a lost Brain). */
const UNKNOWN_TURN_USD = 0.02;
/** Embedding and reranking, which aren't logged. */
const SEARCH_USD = 0.0001;
export const SEED_USD = 0.01;
/** 20 DeepSeek calls a minute on the account, and a turn makes up to 6. */
const CALLS_A_MINUTE = 14;
export const TURN_TIMEOUT_MS = 120_000;
const AFTER_FAILURE_MS = 75_000;
const TRIES = 3;
/** Units given up one after the other that mean the service is down, not one hard question. */
const GIVEN_UP_IN_A_ROW = 2;

export type Call = {
  pass: "agent" | "coverage" | "repair";
  model: string;
  at: number;
  ms: number;
  chars: number;
  input?: number | null;
  cached?: number | null;
  output?: number | null;
  reasoning?: number | null;
  finish?: string | null;
  text?: string | null;
  tools?: Array<{ name: string; args: string }>;
  error?: string;
};
export type Trace = { calls: Call[]; done: boolean; reason?: string; capped?: boolean };
type Base = { unit: string; attempt: string; id: string; step: StepName; arm: Arm; run: number; firstSearch?: FirstSearch; at: string };
export type Started = Base & { kind: "started" };
export type Asked = Base & {
  kind: "asked";
  ms: number;
  usd: number;
  /** Calls whose cost is an estimate, because they failed or sent no usage. */
  estimated: number;
  calls: Call[];
  answerType: string;
  /** Why it was refused or failed. The old code keeps none. */
  reason?: string;
  capped?: boolean;
  /** By the answer key, which fails every answer that says a part is missing. The gates use it. */
  right: boolean;
  /** Right by the key with that sentence taken off, so the report can judge the sentence by itself. */
  stated: boolean;
  detail: string;
  missingFacts?: string[];
  leaked: boolean;
  missingPart: boolean;
  category?: string;
  query: string;
  pipelineVersion?: string;
  response: Partial<GroundedAnswerResponse> & { closestDocuments?: Array<{ title: string }>; approval?: { state?: string; arguments?: unknown } };
};
export type Failed = Base & { kind: "failed"; ms: number; usd: number; estimated: number; calls: Call[]; reason: string };
export type Finished = { kind: "finished"; unit: string; attempt: string };
export type Seeded = { kind: "seeded"; arm: Arm; usd: number; at: string };
export type Line = Started | Asked | Failed | Finished | Seeded;

export class SpendLimit extends Error {}
/** Some turns stay open. The same command asks them again. */
export class Incomplete extends Error {}

export const readLines = (file: string): Line[] =>
  existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as Line) : [];

export function spentUsd(lines: Line[]): number {
  let usd = 0;
  const open = new Set<string>();
  for (const line of lines) {
    if (line.kind === "finished") continue;
    if (line.kind === "seeded") usd += line.usd;
    else if (line.kind === "started") open.add(`${line.attempt} ${line.id}`);
    else {
      usd += line.usd;
      open.delete(`${line.attempt} ${line.id}`);
    }
  }
  return usd + open.size * UNKNOWN_TURN_USD;
}

/** The turns of each finished unit's first finished attempt. */
export function finishedUnits(lines: Line[]): Map<string, Asked[]> {
  const attempts = new Map<string, string>();
  for (const line of lines) if (line.kind === "finished" && !attempts.has(line.unit)) attempts.set(line.unit, line.attempt);
  const units = new Map<string, Asked[]>([...attempts.keys()].map((unit) => [unit, []]));
  for (const line of lines) if (line.kind === "asked" && attempts.get(line.unit) === line.attempt) units.get(line.unit)!.push(line);
  return units;
}

export function costOf(calls: Call[]): { usd: number; estimated: number } {
  let usd = SEARCH_USD;
  let estimated = 0;
  for (const call of calls) {
    const known = typeof call.input === "number" && typeof call.output === "number";
    if (!known) estimated += 1;
    // Three characters a token and a full reply is on the dear side.
    const input = known ? call.input! : call.chars / 3;
    const output = known ? call.output! : 1024;
    const cached = known ? (call.cached ?? 0) : 0;
    usd += ((input - cached) * PRICE.input + cached * PRICE.cached + output * PRICE.output) / 1e6;
  }
  return { usd, estimated };
}

/** What the Brain logged about one request since `from`, read from the log file it writes to. */
export function readTrace(log: string, from: number, requestId: string): Trace {
  const fd = openSync(log, "r");
  let text: string;
  try {
    const bytes = Buffer.alloc(Math.max(0, fstatSync(fd).size - from));
    readSync(fd, bytes, 0, bytes.length, from);
    text = bytes.toString("utf8");
  } finally {
    closeSync(fd);
  }
  const trace: Trace = { calls: [], done: false };
  // The last line may still be being written.
  for (const line of text.slice(0, text.lastIndexOf("\n") + 1).split("\n")) {
    const reason = /turn_unavailable:([a-z_]+)/.exec(line);
    // One turn runs at a time and this line comes before the turn's EVALDONE.
    if (reason && !trace.done) trace.reason = reason[1];
    const found = /EVAL(CALL|DONE) (\{.*\})/.exec(line);
    if (!found) continue;
    const { requestId: owner, ...rest } = JSON.parse(found[2]) as { requestId: string } & Record<string, unknown>;
    if (owner !== requestId) continue;
    if (found[1] === "CALL") trace.calls.push(rest as unknown as Call);
    else {
      trace.done = true;
      const stored = rest.stored as { reason?: string; capped?: boolean } | null | string;
      if (stored && typeof stored === "object") {
        trace.reason ??= stored.reason;
        trace.capped = stored.capped;
      }
    }
  }
  return trace;
}

export type Transport = {
  /** One try, no retries. Throws when nothing came back in time. */
  post(body: Record<string, unknown>, timeoutMs: number): Promise<{ status: number; body: Record<string, unknown> | null }>;
  logSize(): number;
  trace(from: number, requestId: string): Trace;
  sleep(ms: number): Promise<void>;
  now(): number;
};

/** Failures of the service or the machine. Any other failure is what a person would have got, so it counts. */
const NOT_THE_APP = new Set(["model_error", "search_failed", "wall_time", "stopped", "busy", "internal_error"]);

class TurnFailed extends Error {}

function ticketVerdict(turn: PlannedTurn, response: Asked["response"]): { right: boolean; detail: string } {
  const paragraphs = response.structuredAnswer?.paragraphs ?? [];
  const asked = paragraphs.find(({ kind }) => kind === "ticket_details")?.text;
  const want = turn.ticket!;
  const words = { customer: /which customer/i, subject: /what it's about/i };
  const right =
    "card" in want
      ? response.approval?.state === "pending" && !asked
      : "ask" in want
        ? !response.approval && asked !== undefined && paragraphs.length === 1 && words[want.ask].test(asked)
        : !response.approval && !asked && response.structuredAnswer?.answerType === "grounded";
  return { right, detail: right ? "As expected." : `Expected ${JSON.stringify(want)}.` };
}

export async function drive(units: Unit[], options: { file: string; transport: Transport; capUsd: number; say?: (text: string) => void }): Promise<void> {
  const { file, transport, capUsd } = options;
  const say = options.say ?? ((text) => process.stderr.write(`${text}\n`));
  const lines = readLines(file);
  const save = (line: Line) => {
    lines.push(line);
    appendFileSync(file, `${JSON.stringify(line)}\n`);
  };
  const done = finishedUnits(lines);
  const versions = new Map<string, string>();
  for (const line of lines) {
    if (line.kind === "asked" && line.pipelineVersion) versions.set(`${line.arm} ${line.firstSearch ?? "model"}`, line.pipelineVersion);
  }

  const room = async () => {
    for (;;) {
      const recent = lines
        .slice(-40)
        .flatMap((line) => (line.kind === "asked" || line.kind === "failed" ? line.calls.map((call) => call.at) : []))
        .filter((at) => at > transport.now() - 60_000)
        .sort((left, right) => left - right);
      if (recent.length <= CALLS_A_MINUTE) return;
      // Until enough of them are more than a minute old.
      await transport.sleep(recent[recent.length - CALLS_A_MINUTE - 1] + 60_001 - transport.now());
    }
  };

  const ask = async (unit: Unit, turn: PlannedTurn, attempt: string, earlier: Asked[]): Promise<Asked> => {
    const spent = spentUsd(lines);
    if (spent + RESERVE_USD > capUsd) throw new SpendLimit(`stopped before $${capUsd.toFixed(2)}: about $${spent.toFixed(3)} spent`);
    await room();
    const base: Base = {
      unit: unit.key,
      attempt,
      id: turn.id,
      step: unit.step,
      arm: unit.arm,
      run: unit.run,
      ...(turn.firstSearch ? { firstSearch: turn.firstSearch } : {}),
      at: new Date(transport.now()).toISOString(),
    };
    const requestId = `eval-${attempt}-${turn.id}-${turn.firstSearch ?? "x"}`;
    const conversationId = earlier[0]?.response.conversationId;
    const principal = turn.question?.principal;
    const from = transport.logSize();
    save({ ...base, kind: "started" });
    const startedAt = transport.now();
    let status = 0;
    let body: Record<string, unknown> | null = null;
    let lost: string | undefined;
    try {
      ({ status, body } = await transport.post(
        {
          ...(turn.repeatOf === undefined ? { question: turn.query } : { repeatOfMessageId: earlier[turn.repeatOf].response.assistantMessageId }),
          requestId,
          persistConversation: unit.saved,
          evalReasoningEffort: "high",
          ...(conversationId ? { conversationId } : {}),
          ...(unit.saved || !principal
            ? {}
            : { assumePrincipal: { userId: principal.userId, roles: principal.roles, departments: principal.departments } }),
          ...(turn.firstSearch ? { evalFirstSearch: turn.firstSearch } : {}),
        },
        TURN_TIMEOUT_MS,
      ));
    } catch (error) {
      lost = error instanceof Error && error.name === "TimeoutError" ? "timeout" : "no_response";
    }
    const ms = transport.now() - startedAt;
    // The Brain writes its last line as the answer goes out. After a timeout it may still be running.
    let trace = transport.trace(from, requestId);
    for (let wait = 0; !trace.done && wait < (lost ? 60 : 20); wait += 1) {
      await transport.sleep(500);
      trace = transport.trace(from, requestId);
    }
    const cost = costOf(trace.calls);
    const usd = trace.done ? cost.usd : Math.max(cost.usd, UNKNOWN_TURN_USD);
    const money = { ms, usd, estimated: cost.estimated, calls: trace.calls };
    const fail = (reason: string) => {
      save({ ...base, kind: "failed", ...money, reason });
      return new TurnFailed(reason);
    };
    if (lost) throw fail(lost);
    if (!trace.done) throw fail("no_trace");
    const callFailed = trace.calls.some((call) => call.error);
    if (status !== 200) {
      const reason = trace.reason ?? (unit.arm === "old" && !callFailed ? "unknown (old code)" : `http_${status}`);
      if (status !== 503 || callFailed || NOT_THE_APP.has(reason) || reason.startsWith("http_")) throw fail(reason);
      // The app gave up by itself. A person would have seen an error, so it's a wrong answer and isn't asked again.
      const row: Asked = {
        ...base,
        kind: "asked",
        ...money,
        answerType: "unavailable",
        reason,
        capped: trace.capped,
        right: false,
        stated: false,
        detail: `No answer: ${reason}.`,
        leaked: false,
        missingPart: false,
        category: turn.question?.category,
        query: turn.query,
        response: { conversationId },
      };
      save(row);
      return row;
    }
    const response = body as unknown as GroundedAnswerResponse & Asked["response"];
    if (callFailed || response.failedModelCalls) throw fail("model_call_failed");
    if (response.searchFailed) throw fail("search_failed");
    if (response.vectorDegradedCount) throw fail("keyword_search_only");
    const stop = (message: string) => {
      fail(message);
      // Not a failure to try again: the wrong thing is being measured.
      return new Error(`${turn.id}: ${message}`);
    };
    if (cost.estimated > 0) throw stop("a call sent no usage, so its cost isn't known");
    if (!unit.saved && principal && response.assumedPrincipal?.userId !== principal.userId) throw stop("the Brain didn't answer as the asker");
    if (unit.saved && (!response.conversationId || !response.assistantMessageId || (conversationId && response.conversationId !== conversationId))) {
      throw stop("the Brain didn't save the turn in its conversation");
    }
    let pipelineVersion: string;
    const side = `${unit.arm} ${turn.firstSearch ?? "model"}`;
    try {
      pipelineVersion = confirmedPipelineVersion(turn.id, response, CHAT_MODEL_ID, versions.get(side), "high", turn.firstSearch ?? "model");
    } catch (error) {
      throw stop((error as Error).message);
    }
    if (response.promptVersion !== PROMPTS[unit.arm]) throw stop(`the ${unit.arm} Brain runs ${response.promptVersion}`);
    versions.set(side, pipelineVersion);
    const score = turn.question && scoreBrightwellAnswer(toEvalQuestion(turn.question), toEvalAnswer(response));
    const { structuredAnswer } = response;
    const withoutLine = { ...structuredAnswer, paragraphs: structuredAnswer.paragraphs.filter(({ kind }) => kind !== "missing_part") };
    const stated =
      turn.question && scoreBrightwellAnswer(toEvalQuestion(turn.question), toEvalAnswer({ ...response, structuredAnswer: withoutLine, earlyParagraphs: undefined }));
    const verdict = score ? { right: score.status === "pass", detail: score.detail } : ticketVerdict(turn, response);
    const forbidden = turn.question?.forbiddenDocumentIds ?? [];
    const row: Asked = {
      ...base,
      kind: "asked",
      ...money,
      answerType: response.structuredAnswer.answerType,
      reason: response.turnReason ?? trace.reason ?? (response.structuredAnswer.answerType === "grounded" ? undefined : response.refusalReason ?? "unknown (old code)"),
      capped: response.searchCapped ?? trace.capped,
      ...verdict,
      stated: stated ? stated.status === "pass" : verdict.right,
      ...(score?.missingFacts?.length ? { missingFacts: score.missingFacts } : {}),
      leaked: response.retrieval.results.some(({ documentId }) => forbidden.includes(documentId ?? "")),
      missingPart: response.structuredAnswer.paragraphs.some(({ kind }) => kind === "missing_part"),
      category: turn.question?.category,
      query: turn.query,
      pipelineVersion,
      response,
    };
    save(row);
    return row;
  };

  const left = units.filter(({ key }) => !done.has(key));
  let inARow = 0;
  const givenUp: string[] = [];
  for (const unit of left) {
    let finished = false;
    for (let tries = 1; tries <= TRIES && !finished; tries += 1) {
      const attempt = `${unit.key.replaceAll("/", "-")}-${transport.now()}`;
      const earlier: Asked[] = [];
      try {
        for (const turn of unit.turns) {
          earlier.push(await ask(unit, turn, attempt, earlier));
          // Nothing was stored that a later turn could follow up on.
          if (unit.saved && earlier.at(-1)!.answerType === "unavailable") break;
        }
        save({ kind: "finished", unit: unit.key, attempt });
        finished = true;
      } catch (error) {
        if (!(error instanceof TurnFailed)) throw error;
        say(`${unit.key}: ${error.message} at try ${tries}`);
        // Mostly the limit of calls a minute: let the minute pass. A unit starts over, so its turns count together.
        await transport.sleep(AFTER_FAILURE_MS);
      }
    }
    if (finished) {
      inARow = 0;
      say(`${unit.key}: about $${spentUsd(lines).toFixed(3)} spent`);
    } else {
      givenUp.push(unit.key);
      inARow += 1;
      if (inARow >= GIVEN_UP_IN_A_ROW) throw new Incomplete(`${inARow} in a row failed ${TRIES} times, so the service is down: run the same command later`);
    }
  }
  if (givenUp.length > 0) throw new Incomplete(`still open: ${givenUp.join(", ")}. Run the same command again`);
}
