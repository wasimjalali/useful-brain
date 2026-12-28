import type { WorkersAiRunner, WorkersAiRunOptions } from "../embeddings/workers-ai-embed";
import { fingerprintId, REAL_STACK_FINGERPRINT } from "../retrieve/fingerprint";
import type { OperationsDatabase } from "../store/conversations";
import { AI_GATEWAY_SERVICE } from "./ai-health";
import { withAiHealth } from "./ai-health-wrap";
import type { ChatBackendConfig } from "./chat-backend";
import { evalChatModel } from "./eval-override";
import { ANSWER_REASONING_EFFORT, CHAT_MODEL_ID, type ReasoningEffort } from "./selection";
import { meteredChatRunner, TokenMeter } from "./token-usage";
import {
  createVertexGatewayRunner,
  gemini38FlashModel,
  VERTEX_DEFAULT_REASONING_EFFORT,
} from "./vertex-gateway-chat-model";
import { workersAiChatModel } from "./workers-ai-chat-model";

/** Which model answers and how hard it thinks. */
export type AnswerModelChoice = {
  /** Loopback evals only: always a Workers AI candidate. */
  evalModelOverride?: string;
  /** Loopback evals only: the production model at another effort. */
  evalReasoningEffort?: ReasoningEffort;
  chatBackend?: ChatBackendConfig;
};

/** The effort the agent loop's calls carry. Undefined for another eval candidate, which runs at its own default. */
export function answerReasoningEffort(choice: AnswerModelChoice): string | undefined {
  const { evalModelOverride, evalReasoningEffort, chatBackend } = choice;
  if (evalReasoningEffort) {
    return evalReasoningEffort;
  }
  if (evalModelOverride) {
    return evalModelOverride === CHAT_MODEL_ID ? ANSWER_REASONING_EFFORT : undefined;
  }
  return chatBackend?.backend === "vertex-gateway" ? VERTEX_DEFAULT_REASONING_EFFORT : ANSWER_REASONING_EFFORT;
}

/** The configuration version stored with an answer or an eval run: the retrieval profile and the answer model's effort. */
export function answerConfigVersion(choice: AnswerModelChoice): string {
  return `${fingerprintId(REAL_STACK_FINGERPRINT)}|effort-${answerReasoningEffort(choice) ?? "default"}`;
}

/** The model answers run on and the runner that reaches it, chosen in one place for every use of it. */
export function answerModel(input: AnswerModelChoice & {
  ai: WorkersAiRunner;
  meter?: TokenMeter;
  /** When given, every AI Gateway call records its outcome as an ai_gateway health event. */
  operations?: OperationsDatabase;
}) {
  const { ai, evalModelOverride, chatBackend = { backend: "workers-ai" }, meter = new TokenMeter(), operations } = input;
  const vertex = chatBackend.backend === "vertex-gateway" && !evalModelOverride ? chatBackend.gateway : null;
  const model = vertex
    ? gemini38FlashModel(vertex)
    : evalModelOverride
      ? evalChatModel(evalModelOverride)
      : workersAiChatModel(CHAT_MODEL_ID);
  const runner = meteredChatRunner(
    vertex
      ? operations
        ? withAiHealth(operations, createVertexGatewayRunner(vertex), AI_GATEWAY_SERVICE)
        : createVertexGatewayRunner(vertex)
      : {
          run: (id: string, payload: Record<string, unknown>, options?: WorkersAiRunOptions) =>
            ai.run(id, payload, options),
        },
    meter,
  );
  return { model, runner, onVertex: vertex !== null };
}
