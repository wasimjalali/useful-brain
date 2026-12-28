import { PROMPT_VERSION } from "../answer/contract";
import { isAdminPrincipal } from "../auth/admin";
import type { DirectoryRecord } from "../auth/principal";
import { parseBoundedId } from "../cf/bounded-id";
import { evaluateCase } from "../eval/run-eval";
import { MANUAL_EVAL_SET, type ManualEvalCase } from "../eval/manual-eval-set";
import { answerConfigVersion } from "../models/answer-model";
import type { ChatBackendConfig } from "../models/chat-backend";
import type { OperationsDatabase } from "../store/conversations";
import { activeGenerationId, type SqlExecutor } from "../store/corpus-d1";
import {
  appendEvalCase,
  createEvalRun,
  interruptEvalRun,
  loadEvalRunPrincipal,
  loadEvalRunState,
  type StoredEvalCase,
} from "../store/eval-runs";
import { executeTurn, type ExecuteTurnInput } from "./execute-turn";

/**
 * One step of a background eval run: answer the run's next case. Steps ride the
 * Brain's existing queue, one model turn per delivery, never all ten in one request.
 */
export type EvalRunMessage = { kind: "eval_run"; runId: string };

export type EvalRunQueue = { send(message: EvalRunMessage): Promise<unknown> };

export type EvalTurnDeps = Omit<
  ExecuteTurnInput,
  "question" | "requestId" | "persistConversation" | "principal" | "operations"
>;

/** An eval step, or null for any other message on the queue. A malformed eval step throws. */
export function parseEvalRunMessage(value: unknown): EvalRunMessage | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const message = value as Record<string, unknown>;
  if (message.kind !== "eval_run") {
    return null;
  }
  if (Object.keys(message).length !== 2 || typeof message.runId !== "string") {
    throw new Error("eval run message must contain its kind and run id only");
  }
  return { kind: "eval_run", runId: parseBoundedId(message.runId, "eval run id") };
}

/**
 * Starts a run as the admin who asked and queues its first step. Returns null
 * when another run is still running. A failed enqueue interrupts the new run so
 * it never holds the slot.
 */
export async function startEvalRun(input: {
  operations: OperationsDatabase;
  corpus?: SqlExecutor;
  principal: DirectoryRecord;
  queue: EvalRunQueue;
  /** The backend its steps will answer on. */
  chatBackend: ChatBackendConfig;
  now: number;
}): Promise<string | null> {
  const runId = await createEvalRun(input.operations, {
    ownerPrincipalId: input.principal.id,
    total: MANUAL_EVAL_SET.length,
    now: input.now,
    corpusGenerationId: input.corpus ? await activeGenerationId(input.corpus) : null,
    promptVersion: PROMPT_VERSION,
    retrievalConfigVersion: answerConfigVersion({ chatBackend: input.chatBackend }),
  });
  if (!runId) {
    return null;
  }
  try {
    await input.queue.send({ kind: "eval_run", runId });
  } catch (error) {
    await interruptEvalRun(input.operations, runId, input.now);
    throw error;
  }
  return runId;
}

async function answerCase(
  evalCase: ManualEvalCase,
  input: { operations: OperationsDatabase; principal: DirectoryRecord; turn: EvalTurnDeps; runId: string },
  clock: () => number,
): Promise<{ result: StoredEvalCase; answerModel: string | null }> {
  const expectedSource = "mustCiteSource" in evalCase.assertion ? evalCase.assertion.mustCiteSource : null;
  const base = {
    id: evalCase.id,
    question: evalCase.question,
    category: evalCase.category,
    expectation: evalCase.expectation,
    expectedSource,
  };
  const started = clock();
  try {
    const answer = await executeTurn({
      ...input.turn,
      operations: input.operations,
      principal: input.principal,
      question: evalCase.question,
      requestId: `eval-${input.runId}-${evalCase.id}`,
      persistConversation: false,
    });
    const outcome = evaluateCase(evalCase.assertion, answer);
    return {
      result: {
        ...base,
        status: outcome.status,
        answerType: outcome.answerType,
        citedSources: outcome.citedSources,
        detail: outcome.detail,
        latencyMs: Math.max(0, clock() - started),
      },
      answerModel: answer.answerModel || null,
    };
  } catch (error) {
    // A case that errors is a failed case, never a failed run: the next case still runs.
    return {
      result: {
        ...base,
        status: "fail",
        answerType: "error",
        citedSources: [],
        detail: error instanceof Error ? error.message : "The evaluation case could not be completed.",
        latencyMs: Math.max(0, clock() - started),
      },
      answerModel: null,
    };
  }
}

/**
 * Runs the next case of a running run, stores it and queues the step after it.
 * Idempotent: a repeated delivery finds the case stored (or the run finished)
 * and does nothing more. The run answers as the admin who started it, and
 * stops if they're no longer an admin.
 */
export async function advanceEvalRun(input: {
  operations: OperationsDatabase;
  runId: string;
  queue: EvalRunQueue;
  turn: EvalTurnDeps;
  clock?: () => number;
}): Promise<void> {
  const clock = input.clock ?? Date.now;
  const run = await loadEvalRunState(input.operations, input.runId);
  if (!run || run.status !== "running") {
    return;
  }
  const principal = await loadEvalRunPrincipal(input.operations, run.ownerPrincipalId);
  const index = run.cases.length;
  const evalCase = MANUAL_EVAL_SET[index];
  if (!principal || !isAdminPrincipal(principal) || index >= run.total || !evalCase) {
    await interruptEvalRun(input.operations, run.id, clock());
    return;
  }
  const { result, answerModel } = await answerCase(
    evalCase,
    { operations: input.operations, principal, turn: input.turn, runId: run.id },
    clock,
  );
  const stored = await appendEvalCase(input.operations, {
    runId: run.id,
    index,
    stored: run.cases,
    result,
    total: run.total,
    answerModel,
    now: clock(),
  });
  if (stored && index + 1 < run.total) {
    await input.queue.send({ kind: "eval_run", runId: run.id });
  }
}
