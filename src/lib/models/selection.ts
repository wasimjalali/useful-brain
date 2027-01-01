import type { Model } from "@earendil-works/pi-ai";

import { MODELS } from "./models";

export const CHAT_MODEL_ID: string = MODELS.answer.id;
export const CHAT_MODEL_PROVIDER = "openrouter";

/** The efforts an eval may run the answer model at. */
export const EVAL_REASONING_EFFORTS = ["high", "low", "none"] as const;
export type ReasoningEffort = (typeof EVAL_REASONING_EFFORTS)[number];

/**
 * How hard the answer model thinks in the agent loop, sent with every call. `high` is also the model's own default.
 * It's part of an answer's recorded configuration version and changes only through a measured eval. Quote extraction,
 * coverage, fixes and conflicts turn thinking off themselves.
 */
export const ANSWER_REASONING_EFFORT: ReasoningEffort = "high";

/**
 * A chat model as pi's agent loop names it on each message. Our own client makes the calls, so nothing reads the
 * address, the limits or the prices: usage is reported as 0 here and recorded from the replies (`token-usage.ts`).
 */
export function chatModel(id: string): Model<"openai-completions"> {
  return {
    id,
    name: id,
    api: "openai-completions",
    provider: CHAT_MODEL_PROVIDER,
    baseUrl: "https://openrouter.ai/api/v1",
    reasoning: true,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 1_048_576,
    maxTokens: 131_072,
  };
}
