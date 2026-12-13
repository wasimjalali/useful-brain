import type { WorkersAiRunner } from "../embeddings/workers-ai-embed";
import type { OperationsDatabase } from "../store/conversations";
import { recordedAiRun, WORKERS_AI_SERVICE, type RecordedAiRunOptions } from "./ai-health";

/** At most one success write per minute; every failure is written. */
const AI_HEALTH_SUCCESS_INTERVAL_MS = 60_000;

/**
 * Wrap a model runner so every call records its outcome: the Workers AI binding (chat, embedding and rerank), or the
 * AI Gateway runner under its own service. The wrapped runner returns or throws exactly what the inner one does.
 */
export function withAiHealth(
  operations: OperationsDatabase,
  ai: WorkersAiRunner,
  service: RecordedAiRunOptions["service"] = WORKERS_AI_SERVICE,
): WorkersAiRunner {
  return {
    run: (model, input, options) =>
      recordedAiRun(operations, () => ai.run(model, input, options), Date.now, {
        successMinIntervalMs: AI_HEALTH_SUCCESS_INTERVAL_MS,
        signal: options?.signal,
        service,
      }),
  };
}
