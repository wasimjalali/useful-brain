/**
 * Eval-only Worker for the `stack-*` steps of evals/openrouter, started by its stack.ts and never deployed. It's the real
 * Brain with its real models on local data, with two things swapped: the app's own OpenRouter client talks to the gateway
 * that started this Worker, which holds the key and the cap, and the library's vectors are kept locally.
 */
import { createOpenRouterRunner, OPENROUTER_URL } from "../../../src/lib/models/openrouter";
import type { VectorizeIndex } from "../../../src/lib/retrieve/cloudflare-pipeline";
import brain, { type BrainEnv } from "../src";
import { openLocalVectors } from "./local-vectors";

export { ApprovalWorkflow, ConversationRunLock } from "../src";

type StackEvalEnv = Omit<BrainEnv, "VECTORIZE"> & { LEDGER: D1Database; MODEL_GATEWAY: string };

let vectors: VectorizeIndex | null = null;

const worker = {
  async fetch(request: Request, env: StackEvalEnv, ctx: ExecutionContext): Promise<Response> {
    const models = createOpenRouterRunner({
      apiKey: "the-gateway-has-it",
      fetch: (url, init) => fetch(String(url).replace(OPENROUTER_URL, env.MODEL_GATEWAY), init),
    });
    const swapped = { ...env, MODELS: models, VECTORIZE: (vectors ??= await openLocalVectors(env.LEDGER)) };
    return brain.fetch(request as never, swapped as never, ctx);
  },
};

export default worker;
