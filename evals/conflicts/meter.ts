import { EMBEDDING_MODEL } from "../../src/lib/embeddings/instructions";
import { countTokens } from "../../src/lib/ingest/tokenizer";
import { CHAT_MODEL_ID } from "../../src/lib/models/selection";
import { usageFromChatResponse } from "../../src/lib/models/token-usage";

/** Workers AI list prices in dollars per million tokens, read on 2026-12-23. */
export const PRICES = {
  source: "https://developers.cloudflare.com/workers-ai/platform/pricing/",
  chatInput: 0.3,
  chatCachedInput: 0.006,
  chatOutput: 1.2,
  embeddingInput: 0.012,
};

export type CallUsage = { inputTokens: number; cachedTokens: number; outputTokens: number; usd: number };

/** What one call cost. Throws when a chat response reports no usage: an unmetered call can't be held to a budget. */
export function callUsage(model: string, input: Record<string, unknown>, response: unknown): CallUsage {
  if (model === EMBEDDING_MODEL) {
    const contexts = input.contexts as Array<{ text: string }>;
    // An estimate: the chunker's token count runs up to 18% low, so it's rounded up.
    const inputTokens = Math.ceil(contexts.reduce((sum, { text }) => sum + countTokens(text), 0) * 1.2);
    return { inputTokens, cachedTokens: 0, outputTokens: 0, usd: (inputTokens * PRICES.embeddingInput) / 1e6 };
  }
  if (model !== CHAT_MODEL_ID) {
    throw new Error(`no price for ${model}`);
  }
  const usage = usageFromChatResponse(response);
  if (usage.inputTokens === null || usage.outputTokens === null) {
    throw new Error(`${model} reported no token usage`);
  }
  const cachedTokens = usage.cachedTokens ?? 0;
  const usd =
    ((usage.inputTokens - cachedTokens) * PRICES.chatInput +
      cachedTokens * PRICES.chatCachedInput +
      usage.outputTokens * PRICES.chatOutput) /
    1e6;
  return { inputTokens: usage.inputTokens, cachedTokens, outputTokens: usage.outputTokens, usd };
}
