import type { WorkersAiRunner } from "../embeddings/workers-ai-embed";
import { workersAiRerankRequest } from "../retrieve/workers-ai-rerank";
import { MODELS } from "./models";

/**
 * The way back to Workers AI (`MODEL_BACKEND=workers-ai`), until OpenRouter's last eval has passed. The app speaks
 * OpenRouter everywhere; this file alone turns a request into Workers AI's words and its reply back. It's deleted, with
 * the `ai` bindings, once staging answers through OpenRouter.
 */
const CF_MODELS: Record<string, string> = {
  "deepseek/deepseek-v4.1-flash-1214": "@cf/deepseek-ai/deepseek-v4.1-flash-1214",
};
const CF_PICTURES = "@cf/mistralai/mistral-small-3.1-24b-instruct";
const CF_EMBEDDING = "@cf/baai/bge-m3";
const CF_RERANKER = "@cf/baai/bge-reranker-base";
/** The floor measured for that re-ranker (evals/system-evals/2026-12-29-trademark-guide.md). */
const CF_FLOOR = 0.035;

export function createWorkersAiRunner(ai: WorkersAiRunner): WorkersAiRunner {
  return {
    run: async (model, input, options) => {
      if ("documents" in input) {
        const reply = (await ai.run(CF_RERANKER, workersAiRerankRequest(String(input.query), input.documents as string[]), options)) as {
          response?: Array<{ id: number; score: number }>;
        } | null;
        // Moved so that this re-ranker's floor lands on the one the search uses, and 1 stays 1. The order stays.
        const { floor } = MODELS.rerank;
        const moved = (score: number) => (score < CF_FLOOR ? (score * floor) / CF_FLOOR : floor + ((score - CF_FLOOR) * (1 - floor)) / (1 - CF_FLOOR));
        return { results: reply?.response?.map(({ id, score }) => ({ index: id, relevance_score: moved(score) })) };
      }
      if (!("messages" in input)) {
        // Vectors of two setups are never mixed: without a measurement that says they're the same, search runs on keywords.
        if (!MODELS.embedding.sameVectorsAs.includes(CF_EMBEDDING)) {
          throw new Error(`${CF_EMBEDDING} isn't known to make the same vectors as ${model}`);
        }
        const reply = (await ai.run(CF_EMBEDDING, { contexts: (input.input as string[]).map((text) => ({ text })) }, options)) as {
          data?: number[][];
        } | null;
        return { data: reply?.data?.map((embedding, index) => ({ index, embedding })) };
      }
      const { reasoning, ...rest } = input as { reasoning?: { effort?: string }; provider?: unknown };
      delete rest.provider;
      if (hasPicture(input.messages)) return pictureReply(await ai.run(CF_PICTURES, rest, options), input.max_completion_tokens);
      const effort = reasoning?.effort;
      const thinking = effort === "none" ? { chat_template_kwargs: { enable_thinking: false } } : effort ? { reasoning_effort: effort } : {};
      return ai.run(CF_MODELS[model] ?? model, { ...rest, ...thinking }, options);
    },
  };
}

/** Pictures are read by a model of their own here, and at OpenRouter by the one that answers. */
const hasPicture = (messages: unknown) =>
  (messages as Array<{ content?: unknown }>).some(({ content }) => Array.isArray(content) && content.some((part: { type?: string }) => part.type === "image_url"));

/** The picture model answers with bare text, and says it was cut off only by having used every token. */
function pictureReply(reply: unknown, limit: unknown): unknown {
  const { response, usage } = (reply ?? {}) as { response?: unknown; usage?: { completion_tokens?: number } };
  const cutOff = typeof limit === "number" && (usage?.completion_tokens ?? 0) >= limit;
  return { choices: [{ finish_reason: cutOff ? "length" : "stop", message: { content: response } }], usage };
}
