import { calculateCost, type Model, type Usage } from "@earendil-works/pi-ai";

import { aiGatewayRequestHeaders } from "../cf/ai-gateway";
import type { WorkersAiRunOptions } from "../embeddings/workers-ai-embed";
import type { VertexGatewayConfig } from "./chat-backend";
import { VERTEX_CHAT_MODEL_ID, VERTEX_CHAT_MODEL_PROVIDER } from "./selection";
import { usageFromChatResponse } from "./token-usage";
import type { ChatResponseReading, WorkersAiChatRunner } from "./workers-ai-chat";

/**
 * Gemini 3.8 Flash on Vertex AI, called through Cloudflare AI Gateway's
 * provider-native Vertex path with the Vertex service account stored in the
 * gateway (BYOK). Vertex bills the request to that account; the gateway only
 * authenticates, logs metadata and forwards it. Decision 0008.
 *
 * The request is Vertex's OpenAI-compatible chat completion
 * (`endpoints/openapi/chat/completions`), the same message and tool shape the
 * Workers AI path sends, without streaming. pi-ai's OpenAI client is not used:
 * it drops Gemini's `extra_content.google.thought_signature` on tool calls, and
 * Gemini 3 answers HTTP 400 when a signature from the current turn is missing.
 */
export function vertexGatewayBaseUrl(config: VertexGatewayConfig): string {
  const segments = [config.accountId, config.gatewayId].map(encodeURIComponent).join("/");
  return (
    `https://gateway.ai.cloudflare.com/v1/${segments}/google-vertex-ai/v1` +
    `/projects/${encodeURIComponent(config.projectId)}/locations/${encodeURIComponent(config.location)}` +
    `/endpoints/openapi`
  );
}

/**
 * Every gateway request authenticates to the gateway only. No Authorization
 * header is ever sent: the gateway would read it as a provider key and skip
 * the stored one. `cf-aig-no-wholesale` refuses Cloudflare-billed fallback for
 * this request even if the gateway's "Require provider credentials" were off,
 * and prompts and answers stay out of the gateway's logs.
 */
export function vertexGatewayHeaders(config: VertexGatewayConfig): Headers {
  return aiGatewayRequestHeaders({
    "content-type": "application/json",
    "cf-aig-authorization": `Bearer ${config.token}`,
    "cf-aig-no-wholesale": "true",
  });
}

/**
 * The runtime descriptor. Limits from the model card (2026-12-12). Prices
 * per million tokens on the global endpoint are the standard ones from
 * 2027-01-01 (the launch price to 2026-12-31 is half); nothing bills from
 * them, they only price a message's recorded usage.
 */
export function gemini38FlashModel(config: VertexGatewayConfig): Model<"openai-completions"> {
  return {
    id: VERTEX_CHAT_MODEL_ID,
    name: "Gemini 3.8 Flash",
    api: "openai-completions",
    provider: VERTEX_CHAT_MODEL_PROVIDER,
    baseUrl: vertexGatewayBaseUrl(config),
    reasoning: true,
    input: ["text", "image"],
    cost: { input: 1.5, output: 7.5, cacheRead: 0.15, cacheWrite: 0 },
    contextWindow: 1_048_576,
    maxTokens: 65_536,
  };
}

/**
 * Thinking level when a caller sets none. Gemini 3.8 Flash can't turn thinking
 * off (MINIMAL is refused) and defaults to MEDIUM; LOW keeps a turn inside its
 * wall-time budget like the no-thinking DeepSeek path. The flip PR's eval run
 * confirms or changes it.
 */
export const VERTEX_DEFAULT_REASONING_EFFORT = "low";

/**
 * The shared OpenAI-shaped request in Gemini 3's terms. Temperature is left at
 * the default 1.0: Google strongly recommends it for Gemini 3 and warns that
 * lower values can loop or degrade reasoning. The seed stays. A vLLM-only
 * `chat_template_kwargs` is dropped, and thinking runs at LOW unless the
 * caller chose an effort.
 */
export function vertexChatRequest(model: string, input: Record<string, unknown>): Record<string, unknown> {
  const request: Record<string, unknown> = { ...input, model, stream: false };
  delete request.temperature;
  delete request.chat_template_kwargs;
  if (typeof request.reasoning_effort !== "string") {
    request.reasoning_effort = VERTEX_DEFAULT_REASONING_EFFORT;
  }
  return request;
}

export class VertexGatewayError extends Error {
  constructor(
    readonly status: number,
    providerStatus: string | null,
  ) {
    super(`vertex gateway request failed: HTTP ${status}${providerStatus ? ` ${providerStatus}` : ""}`);
    this.name = "VertexGatewayError";
  }
}

/** Google's error status (e.g. INVALID_ARGUMENT) when the body carries one. Never the message text. */
async function providerErrorStatus(response: Response): Promise<string | null> {
  try {
    const body: unknown = await response.json();
    const first = Array.isArray(body) ? body[0] : body;
    const status = (first as { error?: { status?: unknown } } | null)?.error?.status;
    return typeof status === "string" && /^[A-Z_]{1,40}$/.test(status) ? status : null;
  } catch {
    return null;
  }
}

/**
 * A chat runner over the gateway with the same contract as the Workers AI
 * binding's `run`: it takes the shared request and returns the parsed chat
 * completion, so the agent loop, citation repair and coverage all call the
 * same model the same way.
 */
export function createVertexGatewayRunner(
  config: VertexGatewayConfig,
  fetchImpl: typeof fetch = fetch,
): WorkersAiChatRunner {
  const url = `${vertexGatewayBaseUrl(config)}/chat/completions`;
  return {
    run: async (model: string, input: Record<string, unknown>, options?: WorkersAiRunOptions) => {
      const response = await fetchImpl(url, {
        method: "POST",
        headers: vertexGatewayHeaders(config),
        body: JSON.stringify(vertexChatRequest(model, input)),
        signal: options?.signal,
      });
      if (!response.ok) {
        throw new VertexGatewayError(response.status, await providerErrorStatus(response));
      }
      return (await response.json()) as unknown;
    },
  };
}

/**
 * Gemini's usage as pi-ai counts it, so the agent's token budgets apply to
 * real figures: `input` is the uncached prompt, `cacheRead` the cached part.
 * A figure the response leaves out counts as 0 here only; the answer's
 * recorded usage keeps it null.
 */
function vertexUsage(response: unknown, model: Model<"openai-completions">): Usage {
  const reported = usageFromChatResponse(response);
  const prompt = reported.inputTokens ?? 0;
  const cached = reported.cachedTokens ?? 0;
  const output = reported.outputTokens ?? 0;
  const usage: Usage = {
    input: Math.max(0, prompt - cached),
    output,
    cacheRead: cached,
    cacheWrite: 0,
    ...(reported.reasoningTokens === null ? {} : { reasoning: reported.reasoningTokens }),
    totalTokens: prompt + output,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
  usage.cost = calculateCost(model, usage);
  return usage;
}

export const VERTEX_GATEWAY_READING: ChatResponseReading = {
  provider: VERTEX_CHAT_MODEL_PROVIDER,
  usage: vertexUsage,
};
