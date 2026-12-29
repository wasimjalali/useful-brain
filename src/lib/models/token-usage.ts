import { runUntilAborted } from "./workers-ai-chat";

/**
 * Tokens one answer spent across every chat call of its turn (the agent loop
 * plus citation repair and coverage). Null means the provider did not report
 * that figure for at least one call: a partial sum would undercount, and a 0
 * would claim a call was free.
 *
 * - inputTokens: every prompt token, cached ones included.
 * - cachedTokens: the part of inputTokens read from the provider's cache.
 * - outputTokens: every completion token, reasoning included.
 * - reasoningTokens: the part of outputTokens spent thinking.
 */
export type TokenUsage = {
  inputTokens: number | null;
  outputTokens: number | null;
  cachedTokens: number | null;
  reasoningTokens: number | null;
};

const FIELDS = ["inputTokens", "outputTokens", "cachedTokens", "reasoningTokens"] as const;

export const UNKNOWN_USAGE: TokenUsage = {
  inputTokens: null,
  outputTokens: null,
  cachedTokens: null,
  reasoningTokens: null,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

/**
 * The usage of one OpenAI-shaped chat completion, top-level or inside the
 * Workers AI `result` envelope. Figures the response leaves out stay null.
 */
export function usageFromChatResponse(response: unknown): TokenUsage {
  const body = isRecord(response) ? response : {};
  const usage = isRecord(body.usage)
    ? body.usage
    : isRecord(body.result) && isRecord(body.result.usage)
      ? body.result.usage
      : null;
  if (!usage) {
    return UNKNOWN_USAGE;
  }
  const prompt = isRecord(usage.prompt_tokens_details) ? usage.prompt_tokens_details : {};
  const completion = isRecord(usage.completion_tokens_details) ? usage.completion_tokens_details : {};
  return {
    inputTokens: count(usage.prompt_tokens),
    outputTokens: count(usage.completion_tokens),
    cachedTokens: count(prompt.cached_tokens),
    reasoningTokens: count(completion.reasoning_tokens),
  };
}

/** Sums the usage of a turn's chat calls. One meter per turn. */
export class TokenMeter {
  private calls = 0;
  /** Calls that threw or ran past their deadline, not ones a person stopped. A failed repair or coverage call doesn't fail its turn, so this is the only sign of it. */
  failedCalls = 0;
  /** Failures that weren't our doing: the service refused or errored. Not a Stop, not our own deadline. */
  serviceFailures = 0;
  /** The turn has no answer because a search failed (D1, or the search's time limit), not a model call or an exhausted budget. */
  endedByFailedSearch = false;
  private readonly sums: Record<(typeof FIELDS)[number], number | null> = {
    inputTokens: 0,
    outputTokens: 0,
    cachedTokens: 0,
    reasoningTokens: 0,
  };
  /** Calls someone's Stop ended before they answered: they may have cost tokens, but the provider reported no figure. */
  stoppedCalls = 0;

  record(usage: TokenUsage): void {
    this.calls += 1;
    for (const field of FIELDS) {
      const value = usage[field];
      const sum = this.sums[field];
      this.sums[field] = value === null || sum === null ? null : sum + value;
    }
  }

  /** Whether the turn called a model at all, even if every call failed or was stopped. */
  get ran(): boolean {
    return this.calls + this.failedCalls + this.stoppedCalls > 0;
  }

  /** All null until a call is recorded: a turn with no model call reports nothing. */
  totals(): TokenUsage {
    return this.calls === 0 ? UNKNOWN_USAGE : { ...this.sums };
  }
}

type ChatRunner<Options> = {
  run(model: string, input: Record<string, unknown>, options?: Options): Promise<unknown>;
};

/** The call ended because someone stopped the turn. A deadline aborts with a TimeoutError, and that is a failure. */
function stoppedByCaller(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true && !(signal.reason instanceof Error && signal.reason.name === "TimeoutError");
}

/**
 * A chat runner that records each response's usage, or its failure, on the meter, then returns or throws it unchanged.
 * It settles on the call's signal, as its callers do: a provider that ignores the signal would otherwise never be counted.
 */
export function meteredChatRunner<Options extends { signal?: AbortSignal }>(runner: ChatRunner<Options>, meter: TokenMeter): ChatRunner<Options> {
  return {
    run: async (model, input, options) => {
      let response: unknown;
      try {
        response = await runUntilAborted(runner.run(model, input, options), options?.signal);
      } catch (error) {
        if (stoppedByCaller(options?.signal)) meter.stoppedCalls += 1;
        else meter.failedCalls += 1;
        if (!options?.signal?.aborted) meter.serviceFailures += 1;
        throw error;
      }
      meter.record(usageFromChatResponse(response));
      return response;
    },
  };
}

/**
 * Counts the service's failures of embedding and rerank calls on the meter. Their usage isn't recorded, and they aren't
 * in `failedCalls`, so what a turn reports and stores is unchanged.
 */
export function watchedRunner<Options extends { signal?: AbortSignal }>(runner: ChatRunner<Options>, meter: TokenMeter): ChatRunner<Options> {
  return {
    run: async (model, input, options) => {
      try {
        return await runner.run(model, input, options);
      } catch (error) {
        if (!options?.signal?.aborted) meter.serviceFailures += 1;
        throw error;
      }
    },
  };
}
