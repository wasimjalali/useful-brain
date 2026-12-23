import type { WorkersAiRunner, WorkersAiRunOptions } from "../embeddings/workers-ai-embed";
import type { OperationsDatabase } from "../store/conversations";
import { AI_GATEWAY_SERVICE } from "./ai-health";
import { withAiHealth } from "./ai-health-wrap";
import type { ChatBackendConfig } from "./chat-backend";
import { evalChatModel } from "./eval-override";
import { CHAT_MODEL_ID } from "./selection";
import { meteredChatRunner, TokenMeter } from "./token-usage";
import { createVertexGatewayRunner, gemini38FlashModel } from "./vertex-gateway-chat-model";
import { workersAiChatModel } from "./workers-ai-chat-model";

/** The model answers run on and the runner that reaches it, chosen in one place for every use of it. */
export function answerModel(input: {
  ai: WorkersAiRunner;
  /** Loopback evals only: always a Workers AI candidate. */
  evalModelOverride?: string;
  chatBackend?: ChatBackendConfig;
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
