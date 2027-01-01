import { usageFromChatResponse } from "../../src/lib/models/token-usage";

export type CallUsage = { inputTokens: number; cachedTokens: number; outputTokens: number; usd: number };

/** What one call cost, as its reply says. Throws when it doesn't: an unmetered call can't be held to a budget. */
export function callUsage(model: string, response: unknown): CallUsage {
  const { inputTokens, cachedTokens, outputTokens, costUsd } = usageFromChatResponse(response);
  if (inputTokens === null || costUsd === null) {
    throw new Error(`${model} reported no token usage or no cost`);
  }
  return { inputTokens, cachedTokens: cachedTokens ?? 0, outputTokens: outputTokens ?? 0, usd: costUsd };
}
