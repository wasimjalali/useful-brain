import { EMBEDDING_MODEL } from "../../src/lib/embeddings/instructions";
import { VISION_MODEL } from "../../src/lib/ingest/vision";
import { CHAT_MODEL_ID } from "../../src/lib/models/selection";
import { usageFromChatResponse } from "../../src/lib/models/token-usage";
import { parseQuotesObject } from "../../src/lib/models/workers-ai-citation-repair";
import { RERANKER_MODEL } from "../../src/lib/retrieve/rerank";

/** The most this eval may ever spend on one checkout, all runs together. */
export const ATTACH_CAP_USD = 1.5;

/**
 * Workers AI list prices in dollars per million tokens, read on 2026-12-31 from
 * https://developers.cloudflare.com/workers-ai/platform/pricing/
 */
const PRICES: Record<string, { input: number; cached?: number; output: number }> = {
  [CHAT_MODEL_ID]: { input: 0.3, cached: 0.006, output: 1.2 },
  [VISION_MODEL]: { input: 0.351, output: 0.555 },
  [EMBEDDING_MODEL]: { input: 0.012, output: 0 },
  [RERANKER_MODEL]: { input: 0.003, output: 0 },
};
/** What the answer model may write when a call sets no limit itself. Without one, a call has no worst price. */
export const MAX_OUTPUT_TOKENS = 16_384;
/** More than the vision model makes of its largest picture. */
const PICTURE_TOKENS = 5_000;
/** More than a model's own template adds around the messages. */
const TEMPLATE_TOKENS = 1_000;

export class CapReached extends Error {}

export type MeteredCall = {
  id: number;
  model: string;
  usd: number;
  inputTokens: number | null;
  outputTokens: number | null;
  /** The tool calls the model asked for, as it wrote them. */
  searches: string[];
  /** What the model quoted from the file, before code looked for it there. Null for every other call. */
  quotes: string[] | null;
};
export type Ledger = {
  prepare(query: string): {
    bind(...values: unknown[]): { first<T>(column: string): Promise<T | null>; run(): Promise<unknown>; all<T>(): Promise<{ results: T[] }> };
    first<T>(column: string): Promise<T | null>;
    run(): Promise<unknown>;
  };
};
export type Ai = { run(model: string, input: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown> };

const bytes = (text: string) => new TextEncoder().encode(text).byteLength;

/** The call as it will be sent, and the most it can cost: a token is at least one byte. Throws for a model without a price. */
export function worstPrice(model: string, input: Record<string, unknown>): { input: Record<string, unknown>; usd: number } {
  const price = PRICES[model];
  if (!price) throw new Error(`no price for ${model}, so it isn't called`);
  let pictures = 0;
  const text = JSON.stringify(input, (key, value: unknown) => (key === "image_url" ? ((pictures += 1), null) : value));
  // The reranker reads the query again beside every passage.
  const repeated = model === RERANKER_MODEL ? bytes(String(input.query)) * (input.contexts as unknown[]).length : 0;
  const inputTokens = bytes(text) + pictures * PICTURE_TOKENS + repeated + TEMPLATE_TOKENS;
  const limit = input.max_completion_tokens ?? input.max_tokens;
  const sent = price.output > 0 && limit === undefined ? { ...input, max_completion_tokens: MAX_OUTPUT_TOKENS } : input;
  const outputTokens = price.output > 0 ? Number(limit ?? MAX_OUTPUT_TOKENS) : 0;
  const usd = (inputTokens * price.input + outputTokens * price.output) / 1e6;
  if (!(usd > 0 && Number.isFinite(usd))) throw new Error(`no worst price for this ${model} call`);
  return { input: sent, usd };
}

/** What a call really cost, or null when its reply doesn't say. */
function realPrice(model: string, response: unknown) {
  const price = PRICES[model];
  const { inputTokens, outputTokens, cachedTokens } = usageFromChatResponse(response);
  if (price.output === 0 || inputTokens === null || outputTokens === null) return null;
  const cached = price.cached === undefined ? 0 : (cachedTokens ?? 0);
  const usd = ((inputTokens - cached) * price.input + cached * (price.cached ?? 0) + outputTokens * price.output) / 1e6;
  return { inputTokens, outputTokens, usd };
}

type ChatReply = { choices?: Array<{ message?: { content?: unknown; tool_calls?: Array<{ function?: { arguments?: unknown } }> } }> };

function saidIn(response: unknown): { searches: string[]; quotes: string[] | null } {
  const message = (response as ChatReply | null)?.choices?.[0]?.message;
  // Beside a file only the file pass answers with a quotes object: the repair and coverage passes are off.
  const reply = typeof message?.content === "string" ? parseQuotesObject(message.content) : null;
  return {
    searches: (message?.tool_calls ?? []).map((call) => String(call.function?.arguments ?? "")),
    quotes: reply ? reply.quotes.filter((quote) => typeof quote === "string") : null,
  };
}

export async function openLedger(ledger: Ledger): Promise<void> {
  await ledger
    .prepare(
      `CREATE TABLE IF NOT EXISTS eval_calls (id INTEGER PRIMARY KEY AUTOINCREMENT, model TEXT NOT NULL, usd REAL NOT NULL, input_tokens INTEGER, output_tokens INTEGER, searches TEXT NOT NULL DEFAULT '[]', quotes TEXT)`,
    )
    .run();
}

export async function ledgerState(ledger: Ledger): Promise<{ usd: number; lastCall: number }> {
  return {
    usd: (await ledger.prepare(`SELECT COALESCE(SUM(usd), 0) AS usd FROM eval_calls`).first<number>("usd")) ?? 0,
    lastCall: (await ledger.prepare(`SELECT COALESCE(MAX(id), 0) AS id FROM eval_calls`).first<number>("id")) ?? 0,
  };
}

export async function callsAfter(ledger: Ledger, id: number): Promise<MeteredCall[]> {
  const { results } = await ledger
    .prepare(`SELECT id, model, usd, input_tokens AS inputTokens, output_tokens AS outputTokens, searches, quotes FROM eval_calls WHERE id > ? ORDER BY id`)
    .bind(id)
    .all<Omit<MeteredCall, "searches" | "quotes"> & { searches: string; quotes: string | null }>();
  return results.map((call) => ({
    ...call,
    searches: JSON.parse(call.searches) as string[],
    quotes: call.quotes === null ? null : (JSON.parse(call.quotes) as string[]),
  }));
}

/**
 * Workers AI behind a hard stop. A call's worst price is booked before it's sent, in the statement that also checks the
 * cap, so calls side by side can't pass it together. The booking is lowered to the real price once the reply names it.
 * A call that fails, or whose reply never comes, stays booked at its worst price: it may have been billed. The ledger is
 * a database on disk, so a run that's started again goes on from what the earlier ones booked.
 */
export function meteredAi(ai: Ai, ledger: Ledger, onRefused: () => void = () => {}): Ai {
  return {
    async run(model, input, options) {
      const worst = worstPrice(model, input);
      const id = await ledger
        .prepare(`INSERT INTO eval_calls (model, usd) SELECT ?1, ?2 WHERE (SELECT COALESCE(SUM(usd), 0) FROM eval_calls) + ?2 <= ?3 RETURNING id`)
        .bind(model, worst.usd, ATTACH_CAP_USD)
        .first<number>("id");
      if (id === null) {
        onRefused();
        throw new CapReached(`the $${ATTACH_CAP_USD.toFixed(2)} cap is reached`);
      }
      const response = await ai.run(model, worst.input, options);
      const real = realPrice(model, response);
      const { searches, quotes } = saidIn(response);
      await ledger
        .prepare(`UPDATE eval_calls SET usd = COALESCE(?, usd), input_tokens = ?, output_tokens = ?, searches = ?, quotes = ? WHERE id = ?`)
        .bind(real?.usd ?? null, real?.inputTokens ?? null, real?.outputTokens ?? null, JSON.stringify(searches), quotes && JSON.stringify(quotes), id)
        .run();
      return response;
    },
  };
}
