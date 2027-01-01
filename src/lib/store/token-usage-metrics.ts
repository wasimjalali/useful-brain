import type { OverviewTokenUsage, TokenTotals } from "../contracts/admin-metrics";
import type { OperationsDatabase } from "./conversations";

const DAY_MS = 24 * 60 * 60 * 1000;
const DAYS = 7;

/** The Overview week: UTC midnight six days before today's, the same days as its KPIs. */
function weekStart(now: number): number {
  return Math.floor(now / DAY_MS) * DAY_MS - (DAYS - 1) * DAY_MS;
}

export type TokenUsageRow = {
  created_at: number;
  answer_model: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  cached_tokens: number | null;
  reasoning_tokens: number | null;
  cost_usd: number | null;
};

function empty(): TokenTotals {
  return { answers: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0, reasoningTokens: 0, costUsd: 0 };
}

function add(totals: TokenTotals, row: TokenUsageRow): void {
  totals.answers += 1;
  totals.inputTokens += row.input_tokens ?? 0;
  totals.outputTokens += row.output_tokens ?? 0;
  totals.cachedTokens += row.cached_tokens ?? 0;
  totals.reasoningTokens += row.reasoning_tokens ?? 0;
  totals.costUsd += row.cost_usd ?? 0;
}

/** Pure: rows are this week's completed answers and failed or stopped turns that called a model. An answer counts once it reported input and output. */
export function computeTokenUsage(rows: TokenUsageRow[], now: number): OverviewTokenUsage {
  const start = weekStart(now);
  const daily = Array.from({ length: DAYS }, (_, index) => ({
    day: new Date(start + index * DAY_MS).toISOString().slice(0, 10),
    ...empty(),
  }));
  const byModel = new Map<string, TokenTotals & { model: string }>();
  let unreported = 0;
  for (const row of rows) {
    const index = Math.floor((row.created_at - start) / DAY_MS);
    if (index < 0 || index >= DAYS || row.created_at > now) {
      continue;
    }
    if (row.input_tokens === null || row.output_tokens === null) {
      unreported += 1;
      continue;
    }
    add(daily[index], row);
    const model = row.answer_model ?? "unknown";
    const totals = byModel.get(model) ?? { model, ...empty() };
    add(totals, row);
    byModel.set(model, totals);
  }
  return {
    daily,
    byModel: [...byModel.values()].sort(
      (left, right) => right.inputTokens - left.inputTokens || left.model.localeCompare(right.model),
    ),
    unreported,
  };
}

/**
 * This week's token usage. `owner` limits it to one principal's own chats
 * (the public demo), like the rest of Overview; null reads every chat.
 */
export async function loadTokenUsage(
  db: OperationsDatabase,
  now: number,
  owner: string | null = null,
): Promise<OverviewTokenUsage> {
  const { results } = await db
    .prepare(
      `SELECT m.created_at AS created_at, m.answer_model AS answer_model,
              m.input_tokens AS input_tokens, m.output_tokens AS output_tokens,
              m.cached_tokens AS cached_tokens, m.reasoning_tokens AS reasoning_tokens,
              m.cost_usd AS cost_usd
       FROM messages m
       WHERE m.role = 'assistant'
         AND (m.status = 'completed' OR (m.status = 'failed' AND m.answer_model IS NOT NULL))
         AND m.created_at >= ? AND m.created_at <= ?
         AND (? IS NULL OR m.conversation_id IN (SELECT id FROM conversations WHERE owner_principal_id = ?))`,
    )
    .bind(weekStart(now), now, owner, owner)
    .all<TokenUsageRow>();
  return computeTokenUsage(results, now);
}
