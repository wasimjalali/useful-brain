import { OPENROUTER_URL } from "./openrouter";

/** What the health check can say about the key and its credits, before or after answers stop. */
export type OpenRouterAccountCode =
  | "OPENROUTER_KEY_REFUSED"
  | "OPENROUTER_KEY_ENDING"
  | "OPENROUTER_CREDITS_USED_UP"
  | "OPENROUTER_CREDITS_LOW";

const TIMEOUT_MS = 5_000;
/** Time to make a new key and deploy it. */
const ENDING_MS = 14 * 24 * 60 * 60 * 1000;
/** Below this there's too little left, or below a tenth of a spending limit when that's less. */
const LOW_USD = 5;
const LOW_SHARE = 0.1;

const numberOf = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);

/** What's left of one limit or balance, as a problem or null. */
function moneyProblem(left: unknown, low: number): OpenRouterAccountCode | null {
  const usd = numberOf(left);
  if (usd === null) return null;
  if (usd <= 0) return "OPENROUTER_CREDITS_USED_UP";
  return usd < low ? "OPENROUTER_CREDITS_LOW" : null;
}

const lowOf = (limit: unknown) => Math.min(LOW_USD, (numberOf(limit) ?? Infinity) * LOW_SHARE);

/**
 * Asks OpenRouter about the key itself: whether it works, when it ends and what's left of its limits. The account's
 * balance is readable only by a key its owner or an admin made; any other key is refused there, and that's no problem.
 * When OpenRouter doesn't answer, nothing is known and nothing is reported: failing calls have a code of their own.
 */
export async function openRouterAccountProblems(input: {
  apiKey: string;
  now: number;
  fetch?: typeof fetch;
}): Promise<OpenRouterAccountCode[]> {
  const read = async (path: string): Promise<{ status: number; data: Record<string, unknown> | null }> => {
    const response = await (input.fetch ?? fetch)(`${OPENROUTER_URL}${path}`, {
      headers: { authorization: `Bearer ${input.apiKey}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: "manual",
    });
    const body = response.ok ? ((await response.json()) as { data?: Record<string, unknown> } | null) : null;
    return { status: response.status, data: body?.data ?? null };
  };
  try {
    const [key, credits] = await Promise.all([read("/key"), read("/credits")]);
    if (key.status === 401) return ["OPENROUTER_KEY_REFUSED"];
    if (!key.data) {
      console.error("openrouter_account_check_failed", key.status);
      return [];
    }
    const { limit, limit_remaining, expires_at } = key.data;
    // Of the limits an admin set for the workspace or the guardrail, the one that stops requests first.
    const budget = (key.data.effective_budget ?? {}) as Record<string, unknown>;
    const bought = numberOf(credits.data?.total_credits) ?? 0;
    const balance = bought > 0 ? bought - (numberOf(credits.data?.total_usage) ?? 0) : null;
    const money = [
      moneyProblem(limit_remaining, lowOf(limit)),
      moneyProblem(budget.remaining_usd, lowOf(budget.limit_usd)),
      moneyProblem(balance, LOW_USD),
    ];
    const ends = typeof expires_at === "string" ? Date.parse(expires_at) : Number.NaN;
    const codes: OpenRouterAccountCode[] = [];
    if (ends - input.now < ENDING_MS) codes.push("OPENROUTER_KEY_ENDING");
    if (money.includes("OPENROUTER_CREDITS_USED_UP")) codes.push("OPENROUTER_CREDITS_USED_UP");
    else if (money.includes("OPENROUTER_CREDITS_LOW")) codes.push("OPENROUTER_CREDITS_LOW");
    return codes;
  } catch {
    // The error itself isn't logged: the platform's message can hold a header.
    console.error("openrouter_account_check_failed");
    return [];
  }
}
