import { splitTokens } from "../ingest/chunker";
import { countTokens } from "../ingest/tokenizer";

const DEFAULT_MAX_INPUT_TOKENS = 512;

const ESTIMATOR_WORST_CASE = 1.18;
const RESERVED_TOKENS = 8;
const QUERY_SHARE = 0.25;

export class RerankError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RerankError";
  }
}

function deflatedBudget(maxInputTokens: number): number {
  return Math.trunc((maxInputTokens - RESERVED_TOKENS) / ESTIMATOR_WORST_CASE);
}

export function fitQuery(query: string, maxInputTokens = DEFAULT_MAX_INPUT_TOKENS): string {
  const deflated = deflatedBudget(maxInputTokens);
  if (deflated < 2) {
    throw new RerankError(
      `max_input_tokens=${maxInputTokens} leaves no room for a query and a passage together once the estimator's error is allowed for`,
    );
  }
  const cap = Math.max(1, Math.trunc(deflated * QUERY_SHARE));
  if (countTokens(query) <= cap) {
    return query;
  }
  const windows = splitTokens(query, { maxTokens: cap, overlapTokens: 0 });
  return windows[0] ?? query.slice(0, cap * 4);
}

function fitToBudget(
  query: string,
  passage: string,
  maxInputTokens = DEFAULT_MAX_INPUT_TOKENS,
): string {
  const budget = deflatedBudget(maxInputTokens) - countTokens(query);
  if (budget < 1) {
    throw new RerankError(
      `the query is ${countTokens(query)} estimated tokens, which leaves no room under the reranker's ${maxInputTokens}-token cap`,
    );
  }
  if (countTokens(passage) <= budget) {
    return passage;
  }
  const windows = splitTokens(passage, { maxTokens: budget, overlapTokens: 0 });
  if (windows.length === 0) {
    throw new RerankError(
      `a ${countTokens(passage)}-token passage produced no window at a budget of ${budget}`,
    );
  }
  return windows[0];
}

export function workersAiRerankRequest(
  query: string,
  passages: string[],
  maxInputTokens = DEFAULT_MAX_INPUT_TOKENS,
): { query: string; contexts: Array<{ text: string }> } {
  const fittedQuery = fitQuery(query, maxInputTokens);
  return {
    query: fittedQuery,
    contexts: passages.map((passage) => ({ text: fitToBudget(fittedQuery, passage, maxInputTokens) })),
  };
}
