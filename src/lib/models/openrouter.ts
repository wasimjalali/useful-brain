import type { WorkersAiRunner, WorkersAiRunOptions } from "../embeddings/workers-ai-embed";
import { routeOf } from "./models";

export const OPENROUTER_URL = "https://openrouter.ai/api/v1";
/** The longest any call may take. Callers with someone waiting pass a shorter deadline in their signal. */
const CALL_TIMEOUT_MS = 120_000;

/** Why a call to OpenRouter failed, as the code the log, the health events and the admin pages use. */
export type OpenRouterProblem =
  | "key_refused"
  | "credits_used_up"
  | "request_refused"
  | "rate_limited"
  | "no_provider"
  | "timeout"
  | "last_call_failed";

/** A failed call. It carries our code and the status only: what OpenRouter wrote can repeat the request's own text. */
export class OpenRouterError extends Error {
  constructor(
    readonly code: OpenRouterProblem,
    readonly status: number | null,
    /** How long OpenRouter asked us to wait before the next try. */
    readonly retryAfterSeconds: number | null = null,
  ) {
    super(`openrouter ${code}${status === null ? "" : ` (HTTP ${status})`}`);
    this.name = "OpenRouterError";
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Spending limits that answer 403: the key's own, or one an admin set for the workspace or a guardrail. */
const SPENT_LIMITS = new Set(["openrouter_key_limit", "openrouter_guardrail_budget", "openrouter_workspace_budget"]);

/** https://openrouter.ai/docs/api_reference/errors-and-debugging and .../limits */
function problemOf(status: number | null, error: unknown): OpenRouterProblem {
  const metadata = isRecord(error) && isRecord(error.metadata) ? error.metadata : {};
  const limit = String(metadata.limit_source);
  switch (status) {
    case 401:
      return "key_refused";
    case 402:
      // The cost of the calls running now, not the balance: it clears by itself.
      return limit === "openrouter_in_flight_budget" ? "rate_limited" : "credits_used_up";
    case 403:
      return SPENT_LIMITS.has(limit) ? "credits_used_up" : "request_refused";
    case 404:
    case 503:
      return "no_provider";
    case 408:
    case 504:
      return "timeout";
    case 429:
      return "rate_limited";
    default:
      return "last_call_failed";
  }
}

/** The error of a reply that started well: OpenRouter's status was sent before the provider failed. Null when there's none. */
export function openRouterErrorIn(body: unknown): OpenRouterError | null {
  if (!isRecord(body)) return null;
  const choice: unknown = Array.isArray(body.choices) ? body.choices[0] : undefined;
  const error = body.error ?? (isRecord(choice) ? choice.error : undefined);
  const cutOff = isRecord(choice) && choice.finish_reason === "error";
  if (!error && !cutOff) return null;
  const status = isRecord(error) && typeof error.code === "number" ? error.code : null;
  return new OpenRouterError(problemOf(status, error), status);
}

function retryAfter(headers: Headers): number | null {
  const seconds = Number(headers.get("retry-after") ?? Number.NaN);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

function pathOf(input: Record<string, unknown>): string {
  if ("messages" in input) return "/chat/completions";
  return "documents" in input ? "/rerank" : "/embeddings";
}

/** The plugins a request can turn off by name (https://openrouter.ai/docs/guides/features/plugins). The app uses none. */
const NO_PLUGINS = ["web", "file-parser", "response-healing", "context-compression", "armor"].map((id) => ({ id, enabled: false }));

/** The request, with who may see it. A caller can narrow the providers and never widen what they may keep. */
function requestBody(model: string, input: Record<string, unknown>): Record<string, unknown> {
  const provider = { ...routeOf(model), ...(isRecord(input.provider) ? input.provider : {}), zdr: true, data_collection: "deny" };
  if (!("messages" in input)) return { ...input, model, provider };
  const { max_completion_tokens: limit, ...rest } = input;
  return {
    ...rest,
    // The name every provider of ours lists, and the one the evals used. OpenRouter takes both for the same.
    ...(limit === undefined ? {} : { max_tokens: limit }),
    model,
    provider,
    // A provider's fast tier, and its cheaper, slower queue, answer to the same name.
    service_tier: "default",
    plugins: NO_PLUGINS,
    // Nothing reads the model's thinking, so it isn't sent back to us.
    ...(isRecord(input.reasoning) ? { reasoning: { ...input.reasoning, exclude: true } } : {}),
  };
}

/** One line for the log: what failed, never what was asked or answered. */
export function logFailedCall(error: unknown, model: string): void {
  if (error instanceof OpenRouterError) {
    console.error("openrouter_call_failed", JSON.stringify({ code: error.code, status: error.status, model }));
  }
}

/**
 * The end of a call as an error to throw: the caller's own Stop or deadline as it is, anything else as our code. What the
 * platform threw is dropped, as its message can hold a header or a piece of the reply.
 */
function endOf(error: unknown, caller: AbortSignal | undefined, timeout: AbortSignal): unknown {
  if (error instanceof OpenRouterError) return error;
  if (caller?.aborted) return caller.reason;
  return new OpenRouterError(timeout.aborted ? "timeout" : "last_call_failed", null);
}

/**
 * The one way to a model: chat, embeddings, re-ranking and pictures through OpenRouter, each told apart by what the
 * request holds. Every request asks for providers that keep nothing, and names no person, company or app. It never tries
 * again by itself: OpenRouter already goes to the next provider, and the work that may be repeated repeats itself.
 *
 * A call with `stream: true` resolves with the open stream (`withStreamedChat` reads it), any other with the reply's JSON.
 */
export function createOpenRouterRunner(input: { apiKey: string; fetch?: typeof fetch }): WorkersAiRunner {
  return {
    run: async (model: string, request: Record<string, unknown>, options?: WorkersAiRunOptions) => {
      const timeout = AbortSignal.timeout(CALL_TIMEOUT_MS);
      const signal = options?.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
      try {
        const response = await (input.fetch ?? fetch)(`${OPENROUTER_URL}${pathOf(request)}`, {
          method: "POST",
          headers: { authorization: `Bearer ${input.apiKey}`, "content-type": "application/json" },
          body: JSON.stringify(requestBody(model, request)),
          signal,
          // The request holds a company's text: it goes to this address or nowhere.
          redirect: "manual",
        });
        if (response.ok && response.body && response.headers.get("content-type")?.includes("text/event-stream")) {
          return response.body;
        }
        const body: unknown = await response.json().catch((error: unknown) => {
          // An error page needn't be JSON; its status says enough.
          if (response.ok || signal.aborted) throw error;
          return null;
        });
        if (!response.ok) {
          throw new OpenRouterError(problemOf(response.status, isRecord(body) ? body.error : null), response.status, retryAfter(response.headers));
        }
        const failed = openRouterErrorIn(body);
        if (failed) throw failed;
        return body;
      } catch (error) {
        const end = endOf(error, options?.signal, timeout);
        logFailedCall(end, model);
        throw end;
      }
    },
  };
}

/** The longest wait OpenRouter may ask for that a step sits out. */
const LONGEST_WAIT_SECONDS = 60;
type Sleep = (ms: number) => Promise<void>;
const pause: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits as long as a refused call was told to. Any other error returns at once. */
export async function waitOutLimit(error: unknown, sleep: Sleep = pause): Promise<void> {
  if (error instanceof OpenRouterError && error.retryAfterSeconds !== null && error.retryAfterSeconds <= LONGEST_WAIT_SECONDS) {
    await sleep(error.retryAfterSeconds * 1000);
  }
}

/**
 * For work that runs again by itself when a call fails, such as a Workflow step: a call that was told when to come back
 * fails only then, so the next try isn't refused too. Never where someone is waiting.
 */
export function waitingOutLimits(runner: WorkersAiRunner, sleep?: Sleep): WorkersAiRunner {
  return {
    run: async (model, input, options) => {
      try {
        return await runner.run(model, input, options);
      } catch (error) {
        await waitOutLimit(error, sleep);
        throw error;
      }
    },
  };
}
