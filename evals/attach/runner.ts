import type { ChatFile } from "../../src/lib/contracts/chat-files";
import type { GroundedAnswerResponse } from "../../src/lib/rag/grounded-answer";
import { ALL_FILES, type AttachCase, type EvalFile } from "./cases";
import { ATTACH_CAP_USD, type MeteredCall } from "./meter";
import { scoreAttach, type AttachReply, type AttachScore, type AttachTurn } from "./score";

export type AttachRow = {
  /** 1 for the first time the question was asked. */
  round: number;
  score: AttachScore;
  question: string;
  turn: AttachTurn;
  /** Everything the question cost, tries that failed included. */
  usd: number;
  seconds: number;
};
/** A try that gave no answer to score. A person would have seen it fail, so a run says how often that was and why. */
export type FailedTry = { round: number; id: string; why: string };
/** What a run saves after every question. `code` and `pipeline` say what was measured. */
export type AttachRun = { code: string; model: string; pipeline: string | null; rows: AttachRow[]; failedTries: FailedTry[] };

export type EvalState = { usd: number; lastCall: number; capReached: boolean; vectors: number };
export type RunnerInput = {
  cases: AttachCase[];
  /** How often each of them is asked. */
  rounds: number;
  run: AttachRun;
  send(path: string, init?: RequestInit): Promise<Response>;
  fileBytes(file: EvalFile): Promise<Uint8Array>;
  save(run: AttachRun): void;
  log(line: string): void;
  sleep(ms: number): Promise<void>;
  now(): number;
  /** The least time between two questions. Workers AI allows 20 requests a minute, and a question makes about 4. */
  paceMs: number;
};

/** What one question may be tried. A try that failed was booked and saved, and it isn't scored. */
const TRIES = 2;
const WAIT_AFTER_FAILURE_MS = 60_000;

/** Ends the run now: trying again would only spend more. */
export class RunStopped extends Error {}

/** The saved runs were paid from the ledger. With an empty one the cap would start again from 0, so nothing is asked then. */
export function assertLedgerHolds(saved: AttachRun[], usd: number): void {
  const paid = saved.flatMap(({ rows }) => rows).reduce((sum, row) => sum + row.usd, 0);
  if (paid > usd + 1e-6) {
    throw new RunStopped(`the saved runs cost $${paid.toFixed(4)} and the ledger holds $${usd.toFixed(4)}: it was deleted or replaced, so nothing is asked`);
  }
}

/** A run holds the answers to one set of questions, so that its summary counts them all. */
export function assertOneSet(run: AttachRun, cases: AttachCase[]): void {
  const other = run.rows.find(({ score }) => !cases.some(({ id }) => id === score.id));
  if (other) throw new RunStopped(`this run holds ${other.score.id}, which is in another set of questions: pick another --run`);
}

async function read<T>(response: Response, what: string): Promise<T> {
  const body = await response.text();
  if (!response.ok) throw new Error(`${what}: HTTP ${response.status} ${body.slice(0, 300)}`);
  return JSON.parse(body) as T;
}

const post = (body: unknown): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** Adds the file and asks the question as the app does. Throws for an answer that a failure had a part in. */
async function ask(input: RunnerInput, test: AttachCase): Promise<AttachTurn & { pipeline: string }> {
  const { send, run } = input;
  const file = ALL_FILES[test.file];
  const bytes = await input.fileBytes(file);
  const { lastCall } = await read<EvalState>(await send("/eval/state"), "state");
  const added = await read<ChatFile>(await send("/chat-files", post({ requestId: crypto.randomUUID(), name: file.name, size: bytes.byteLength, conversationId: null })), "adding the file");
  const content = { method: "PUT", headers: { "content-length": String(bytes.byteLength) }, body: bytes as BodyInit };
  const ready = await read<ChatFile>(await send(`/chat-files/${added.id}/content`, content), "reading the file");
  if (ready.state !== "ready") throw new Error(`the file is ${ready.state}`);
  const { text: fileText } = await read<{ text: string }>(await send(`/eval/file-text?id=${added.id}`), "the file's text");

  const answer = await read<GroundedAnswerResponse & AttachReply>(
    await send("/turns", post({ question: test.question, requestId: crypto.randomUUID(), chatFileId: added.id, persistConversation: true })),
    "asking",
  );
  if (answer.answerModel !== run.model) throw new RunStopped(`answered by ${answer.answerModel}, not ${run.model}`);
  if (answer.failedModelCalls || answer.searchFailed || answer.vectorDegradedCount) throw new Error("a model call or a search failed inside the answer");
  const pipeline = `${answer.promptVersion}|${answer.retrievalConfigVersion}`;
  if (run.pipeline !== null && run.pipeline !== pipeline) throw new RunStopped(`the answer pipeline changed from ${run.pipeline} to ${pipeline}`);

  const calls = await read<MeteredCall[]>(await send(`/eval/calls?after=${lastCall}`), "calls");
  const given = calls.findLast(({ quotes }) => quotes !== null)?.quotes;
  if (!given) throw new RunStopped("no call looked for quotes in the file, so this isn't the pipeline this eval is for");
  return {
    answer: { structuredAnswer: answer.structuredAnswer, retrieval: answer.retrieval, file: answer.file, approval: answer.approval },
    fileText,
    searches: calls.flatMap(({ searches }) => searches),
    given,
    pipeline,
  };
}

/** Asks what the run hasn't asked yet, one question at a time, and saves after each. Throws when it has to stop early. */
export async function runAttach(input: RunnerInput): Promise<AttachRun> {
  const { cases, rounds, run, send, save, log, sleep, now, paceMs } = input;
  const state = async () => read<EvalState>(await send("/eval/state"), "state");
  const booked = (usd: number) => `$${usd.toFixed(4)} of $${ATTACH_CAP_USD.toFixed(2)} booked`;
  const isDone = (round: number, id: string) => run.rows.some((row) => row.round === round && row.score.id === id);
  let startedAt: number | null = null;
  const all = Array.from({ length: rounds }, (_, index) => cases.map((test) => ({ round: index + 1, test }))).flat();
  for (const { round, test } of all.filter((one) => !isDone(one.round, one.test.id))) {
    const { usd: usdBefore } = await state();
    for (let attempt = 1; ; attempt += 1) {
      if (startedAt !== null) await sleep(Math.max(0, startedAt + paceMs - now()));
      startedAt = now();
      try {
        const { pipeline, ...turn } = await ask(input, test);
        const after = await state();
        if (after.capReached) throw new RunStopped("a call was refused");
        run.pipeline = pipeline;
        const score = scoreAttach(test, turn);
        run.rows.push({ round, score, question: test.question, turn, usd: after.usd - usdBefore, seconds: (now() - startedAt) / 1000 });
        save(run);
        log(`${round}:${test.id} ${score.pass ? "pass" : "FAIL"} (${test.kind}), ${booked(after.usd)}`);
        break;
      } catch (error) {
        const { usd, capReached } = await state();
        const why = error instanceof Error ? error.message : String(error);
        run.failedTries.push({ round, id: test.id, why });
        save(run);
        if (capReached) throw new RunStopped(`${test.id}: the money stop refused a call, ${booked(usd)}. This eval can't spend more.`);
        if (error instanceof RunStopped || attempt >= TRIES) throw new RunStopped(`${test.id}: ${why}. ${booked(usd)}. Run it again to go on from here.`);
        log(`${test.id} failed (${why}), trying once more in a minute`);
        await sleep(WAIT_AFTER_FAILURE_MS);
      }
    }
  }
  return run;
}
