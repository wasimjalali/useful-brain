import { PROMPT_VERSION } from "../answer/contract";
import { isAdminPrincipal } from "../auth/admin";
import type { DirectoryRecord } from "../auth/principal";
import { parseBoundedId } from "../cf/bounded-id";
import {
  EXPECTED_DOCUMENT_IDS,
  questionsFor,
  scoreAskedQuestion,
  withAnswerKey,
  type AskedQuestion,
} from "../eval/asked-questions";
import { QUESTIONS_PER_COMPANY } from "../contracts/question-limits";
import { answerConfigVersion, answerModel } from "../models/answer-model";
import { TokenMeter } from "../models/token-usage";
import type { OperationsDatabase } from "../store/conversations";
import type { SqlExecutor } from "../store/corpus-d1";
import {
  appendEvalCase,
  createEvalRun,
  interruptEvalRun,
  loadEvalRunPrincipal,
  loadEvalRunState,
  type EvalRunCreated,
  type StoredEvalCase,
} from "../store/eval-runs";
import { companyQuestionsToday, countQuestion } from "../store/question-counts";
import { readableTitles } from "../store/library-queries";
import { executeTurn, type ExecuteTurnInput } from "./execute-turn";

/**
 * One step of a background eval run: answer the run's question at `index`. Steps ride the
 * Brain's existing queue, one model turn per delivery, never the whole set in one request.
 */
export type EvalRunMessage = { kind: "eval_run"; runId: string; index: number };

/** A step as it arrives: null for one queued by the code before steps had an index. */
export type EvalRunStep = { kind: "eval_run"; runId: string; index: number | null };

export type EvalRunQueue = { send(message: EvalRunMessage, options?: { delaySeconds: number }): Promise<unknown> };

/**
 * The wait between two questions. Workers AI allows 20 calls a minute to the chat model for the whole account, and a
 * question makes about 3, so back to back a run would take all of them. With this and the queue's own batching a
 * question starts about every 24 seconds: under half the limit, the rest is left for people chatting.
 */
export const EVAL_STEP_DELAY_SECONDS = 15;

/** How often one question is asked while its turn has a failed model call or search. The queue's own retries must allow it. */
export const EVAL_QUESTION_TRIES = 3;

/** The most extra asks a whole run spends on failed calls and searches, about $0.04. Past it, a failed turn isn't asked again. */
export const EVAL_EXTRA_ASKS_PER_RUN = 20;

export type EvalTurnDeps = Omit<
  ExecuteTurnInput,
  "question" | "requestId" | "persistConversation" | "uncounted" | "principal" | "operations" | "meter"
>;

/** An eval step, or null for any other message on the queue. A malformed eval step throws. */
export function parseEvalRunMessage(value: unknown): EvalRunStep | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const message = value as Record<string, unknown>;
  if (message.kind !== "eval_run") {
    return null;
  }
  const { runId, index = null } = message;
  const isIndex = index === null || (Number.isSafeInteger(index) && (index as number) >= 0);
  const known = Object.keys(message).every((key) => key === "kind" || key === "runId" || key === "index");
  if (!known || typeof runId !== "string" || !isIndex) {
    throw new Error("eval run message must contain its kind, run id and question index only");
  }
  return { kind: "eval_run", runId: parseBoundedId(runId, "eval run id"), index: index as number | null };
}

/** The questions this admin can be asked now, and the generation that was read from. */
export async function askableQuestions(
  corpus: SqlExecutor,
  principal: DirectoryRecord,
): Promise<{ generationId: string | null; questions: AskedQuestion[] }> {
  const { generationId, titles } = await readableTitles(
    corpus,
    { userId: principal.id, roles: principal.roles, departments: principal.departments },
    EXPECTED_DOCUMENT_IDS,
  );
  return { generationId, questions: questionsFor(titles) };
}

/** What decides the model a turn answers on. */
type AnswerModelDeps = Pick<EvalTurnDeps, "runtime" | "ai" | "chatBackend">;

/**
 * What this build answers and scores with: its prompt, and its retrieval settings with the model's reasoning effort and
 * the answer key. A run records both and stops when a later build differs.
 */
function buildVersions({ chatBackend }: AnswerModelDeps) {
  return { promptVersion: PROMPT_VERSION, retrievalConfigVersion: withAnswerKey(answerConfigVersion({ chatBackend })) };
}

/** The model a turn would answer on, without calling it; null when there's none to call. */
function answerModelId(turn: AnswerModelDeps): string | null {
  if (turn.runtime) {
    return turn.runtime.model.id;
  }
  return turn.ai ? answerModel({ ai: turn.ai, chatBackend: turn.chatBackend }).model.id : null;
}

/**
 * Starts a run as the admin who asked and queues its first step. Refused while another run is running, when today's
 * runs are used up, when the company's day has too few questions left for a whole run, or when the admin can read none of
 * the documents the questions need. A failed enqueue interrupts
 * the new run so it never holds the slot.
 */
export async function startEvalRun(input: {
  operations: OperationsDatabase;
  corpus: SqlExecutor;
  principal: DirectoryRecord;
  queue: EvalRunQueue;
  turn: AnswerModelDeps;
  now: number;
}): Promise<EvalRunCreated | { status: "nothing_to_ask" | "company_limit" }> {
  const { generationId, questions } = await askableQuestions(input.corpus, input.principal);
  if (questions.length === 0) {
    return { status: "nothing_to_ask" };
  }
  if ((await companyQuestionsToday(input.operations, input.now)) + questions.length > QUESTIONS_PER_COMPANY) {
    return { status: "company_limit" };
  }
  const created = await createEvalRun(input.operations, {
    ownerPrincipalId: input.principal.id,
    total: questions.length,
    now: input.now,
    corpusGenerationId: generationId,
    answerModel: answerModelId(input.turn),
    ...buildVersions(input.turn),
  });
  if (created.status !== "started") {
    return created;
  }
  try {
    await input.queue.send({ kind: "eval_run", runId: created.runId, index: 0 });
  } catch (error) {
    await interruptEvalRun(input.operations, created.runId, input.now);
    throw error;
  }
  return created;
}

async function answerQuestion(
  question: AskedQuestion,
  input: { operations: OperationsDatabase; principal: DirectoryRecord; turn: EvalTurnDeps; runId: string },
  clock: () => number,
): Promise<{ result: StoredEvalCase; answerModel: string | null }> {
  // A refused or errored model call (chat, embedding or rerank) leaves a turn without its answer, or with a weaker
  // one. Neither is scored, and nor is an answer that came back with a failed search or a turn that ended on one, the
  // search's own time limit included: slow infrastructure can't be told from a slow search yet. A model call that ran
  // into our own deadline is scored: a person would get the same slow turn. So is an exhausted budget.
  const base = { id: question.id, category: question.category };
  const started = clock();
  const meter = new TokenMeter();
  try {
    const answer = await executeTurn({
      ...input.turn,
      meter,
      operations: input.operations,
      principal: input.principal,
      question: question.query,
      requestId: `eval-${input.runId}-${question.id}`,
      persistConversation: false,
      uncounted: true,
    });
    const score = meter.serviceFailures > 0 || answer.searchFailed ? null : scoreAskedQuestion(question, answer);
    return {
      result: {
        ...base,
        status: score === null ? "unchecked" : score.status === "pass" ? "pass" : "fail",
        answerType: answer.structuredAnswer.answerType,
        citedDocumentIds: score?.citedDocumentIds ?? [],
        latencyMs: Math.max(0, clock() - started),
      },
      answerModel: answer.answerModel || null,
    };
  } catch (error) {
    // A question that errors is a failed or unchecked question, never a failed run: the next one still runs. Its message can quote
    // what the model wrote, so only the error's name is logged and nothing of it is stored.
    console.error("eval_question_failed", question.id, error instanceof Error ? error.name : "unknown");
    const unchecked = meter.serviceFailures > 0 || meter.endedByFailedSearch;
    return {
      result: { ...base, status: unchecked ? "unchecked" : "fail", answerType: "error", citedDocumentIds: [], latencyMs: Math.max(0, clock() - started) },
      answerModel: null,
    };
  }
}

/**
 * Answers one question of a running run, stores it and queues the step after it. The run answers as the admin who
 * started it, with the rights they have now.
 *
 * A turn with a failed model call or a failed search isn't stored: "ask_again" has the caller put the same delivery back on the queue.
 * After EVAL_QUESTION_TRIES deliveries, or once the run has spent EVAL_EXTRA_ASKS_PER_RUN, it's stored as unchecked.
 *
 * A step delivered again after its answer is stored asks nothing. When that's the run's last answer so far, it queues
 * the next step once more, because the first delivery may have failed to. A second step for one question is harmless:
 * it stores one answer, and only a failed model call or search has a question asked more than once.
 *
 * The run stops if its starter is no longer an admin, or if the library, what they can read, the prompt, the retrieval
 * settings, the answer model or its reasoning effort changed, or if the company's questions for the day run out, so a completed run always asked one set of questions of
 * one library and one app.
 */
export async function advanceEvalRun(input: {
  operations: OperationsDatabase;
  corpus: SqlExecutor;
  runId: string;
  /** Null for a step queued before steps had an index: its run asked the old questions, so it stops. */
  index: number | null;
  /** Which delivery of this message this is, from 1, as the queue counts them. */
  attempt: number;
  queue: EvalRunQueue;
  turn: EvalTurnDeps;
  clock?: () => number;
}): Promise<"done" | "ask_again"> {
  const clock = input.clock ?? Date.now;
  const run = await loadEvalRunState(input.operations, input.runId);
  if (!run || run.status !== "running") {
    return "done";
  }
  const { index } = input;
  const stop = async () => {
    await interruptEvalRun(input.operations, run.id, clock());
    return "done" as const;
  };
  const queueStep = (next: number) =>
    input.queue.send({ kind: "eval_run", runId: run.id, index: next }, { delaySeconds: EVAL_STEP_DELAY_SECONDS });
  if (index === null) {
    return stop();
  }
  const answered = run.cases.length;
  if (index !== answered) {
    if (index === answered - 1) {
      await queueStep(answered);
    }
    return "done";
  }
  const principal = await loadEvalRunPrincipal(input.operations, run.ownerPrincipalId);
  if (!principal || !isAdminPrincipal(principal)) {
    return stop();
  }
  const { generationId, questions } = await askableQuestions(input.corpus, principal);
  const question = questions[index];
  const versions = buildVersions(input.turn);
  const model = answerModelId(input.turn);
  const unchanged =
    generationId === run.corpusGenerationId &&
    versions.promptVersion === run.promptVersion &&
    versions.retrievalConfigVersion === run.retrievalConfigVersion &&
    (run.answerModel === null || model === run.answerModel) &&
    questions.length === run.total &&
    run.cases.every((item, at) => item.id === questions[at].id);
  if (!question || !unchanged) {
    return stop();
  }
  // Each ask spends model calls, so one asked again counts again.
  if (!(await countQuestion(input.operations, { principalId: principal.id, now: clock(), isEval: true }))) {
    return stop();
  }
  const answer = await answerQuestion(
    question,
    { operations: input.operations, principal, turn: input.turn, runId: run.id },
    clock,
  );
  const { attempt } = input;
  const extraAsks = run.cases.reduce((sum, item) => sum + (item.tries ?? 1) - 1, attempt - 1);
  if (answer.result.status === "unchecked" && attempt < EVAL_QUESTION_TRIES && extraAsks < EVAL_EXTRA_ASKS_PER_RUN) {
    return "ask_again";
  }
  const stored = await appendEvalCase(input.operations, {
    runId: run.id,
    index,
    stored: run.cases,
    result: attempt > 1 ? { ...answer.result, tries: attempt } : answer.result,
    total: run.total,
    answerModel: answer.answerModel,
    now: clock(),
  });
  if (stored && index + 1 < run.total) {
    await queueStep(index + 1);
  }
  return "done";
}
