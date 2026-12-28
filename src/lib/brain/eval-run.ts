import { PROMPT_VERSION } from "../answer/contract";
import { isAdminPrincipal } from "../auth/admin";
import type { DirectoryRecord } from "../auth/principal";
import { parseBoundedId } from "../cf/bounded-id";
import { EXPECTED_DOCUMENT_IDS, questionsFor, scoreAskedQuestion, type AskedQuestion } from "../eval/asked-questions";
import { answerConfigVersion, answerModel } from "../models/answer-model";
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

export type EvalTurnDeps = Omit<
  ExecuteTurnInput,
  "question" | "requestId" | "persistConversation" | "principal" | "operations"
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
 * What this build answers with: its prompt, and its retrieval settings with the model's reasoning effort. A run records
 * both and stops when a later build differs.
 */
function buildVersions({ chatBackend }: AnswerModelDeps) {
  return { promptVersion: PROMPT_VERSION, retrievalConfigVersion: answerConfigVersion({ chatBackend }) };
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
 * runs are used up, or when the admin can read none of the documents the questions need. A failed enqueue interrupts
 * the new run so it never holds the slot.
 */
export async function startEvalRun(input: {
  operations: OperationsDatabase;
  corpus: SqlExecutor;
  principal: DirectoryRecord;
  queue: EvalRunQueue;
  turn: AnswerModelDeps;
  now: number;
}): Promise<EvalRunCreated | { status: "nothing_to_ask" }> {
  const { generationId, questions } = await askableQuestions(input.corpus, input.principal);
  if (questions.length === 0) {
    return { status: "nothing_to_ask" };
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
  const base = { id: question.id, category: question.category };
  const started = clock();
  try {
    const answer = await executeTurn({
      ...input.turn,
      operations: input.operations,
      principal: input.principal,
      question: question.query,
      requestId: `eval-${input.runId}-${question.id}`,
      persistConversation: false,
    });
    const score = scoreAskedQuestion(question, answer);
    return {
      result: {
        ...base,
        status: score.status === "pass" ? "pass" : "fail",
        answerType: answer.structuredAnswer.answerType,
        citedDocumentIds: score.citedDocumentIds,
        latencyMs: Math.max(0, clock() - started),
      },
      answerModel: answer.answerModel || null,
    };
  } catch (error) {
    // A question that errors is a failed question, never a failed run: the next one still runs. Its message can quote
    // what the model wrote, so only the error's name is logged and nothing of it is stored.
    console.error("eval_question_failed", question.id, error instanceof Error ? error.name : "unknown");
    return {
      result: { ...base, status: "fail", answerType: "error", citedDocumentIds: [], latencyMs: Math.max(0, clock() - started) },
      answerModel: null,
    };
  }
}

/**
 * Answers one question of a running run, stores it and queues the step after it. The run answers as the admin who
 * started it, with the rights they have now.
 *
 * A step delivered again asks nothing: its answer is stored. When that's the run's last answer so far, it queues the
 * next step once more, because the first delivery may have failed to. A second step for one question is harmless, as
 * each question is still asked once and after the full wait.
 *
 * The run stops if its starter is no longer an admin, or if the library, what they can read, the prompt, the retrieval
 * settings, the answer model or its reasoning effort changed, so a completed run always asked one set of questions of
 * one library and one app.
 */
export async function advanceEvalRun(input: {
  operations: OperationsDatabase;
  corpus: SqlExecutor;
  runId: string;
  /** Null for a step queued before steps had an index: its run asked the old questions, so it stops. */
  index: number | null;
  queue: EvalRunQueue;
  turn: EvalTurnDeps;
  clock?: () => number;
}): Promise<void> {
  const clock = input.clock ?? Date.now;
  const run = await loadEvalRunState(input.operations, input.runId);
  if (!run || run.status !== "running") {
    return;
  }
  const { index } = input;
  const stop = () => interruptEvalRun(input.operations, run.id, clock());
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
    return;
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
  const answer = await answerQuestion(
    question,
    { operations: input.operations, principal, turn: input.turn, runId: run.id },
    clock,
  );
  const stored = await appendEvalCase(input.operations, {
    runId: run.id,
    index,
    stored: run.cases,
    result: answer.result,
    total: run.total,
    answerModel: answer.answerModel,
    now: clock(),
  });
  if (stored && index + 1 < run.total) {
    await queueStep(index + 1);
  }
}
