import type { WorkersAiRunner, WorkersAiRunOptions } from "../embeddings/workers-ai-embed";
import { fingerprintId, REAL_STACK_FINGERPRINT } from "../retrieve/fingerprint";
import { evalChatModel } from "./eval-override";
import { ANSWER_REASONING_EFFORT, chatModel, CHAT_MODEL_ID, type ReasoningEffort } from "./selection";
import { meteredChatRunner, TokenMeter } from "./token-usage";

/** Which model answers and how hard it thinks. */
export type AnswerModelChoice = {
  /** Loopback evals only: another chat model. */
  evalModelOverride?: string;
  /** Loopback evals only: the production model at another effort. */
  evalReasoningEffort?: ReasoningEffort;
};

/** The effort the agent loop's calls carry. Undefined for another eval candidate, which runs at its own default. */
export function answerReasoningEffort({ evalModelOverride, evalReasoningEffort }: AnswerModelChoice): string | undefined {
  if (evalReasoningEffort) {
    return evalReasoningEffort;
  }
  return evalModelOverride === undefined || evalModelOverride === CHAT_MODEL_ID ? ANSWER_REASONING_EFFORT : undefined;
}

/** The configuration version stored with an answer or an eval run: the retrieval profile and the answer model's effort. */
export function answerConfigVersion(choice: AnswerModelChoice = {}): string {
  return `${fingerprintId(REAL_STACK_FINGERPRINT)}|effort-${answerReasoningEffort(choice) ?? "default"}`;
}

/** The model answers run on and the runner that reaches it, chosen in one place for every use of it. */
export function answerModel({ ai, evalModelOverride, meter = new TokenMeter() }: AnswerModelChoice & { ai: WorkersAiRunner; meter?: TokenMeter }) {
  return {
    model: evalModelOverride ? evalChatModel(evalModelOverride) : chatModel(CHAT_MODEL_ID),
    runner: meteredChatRunner<WorkersAiRunOptions>(ai, meter),
  };
}
