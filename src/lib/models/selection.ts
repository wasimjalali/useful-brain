import { EMBEDDING_DIMENSIONS, EMBEDDING_METRIC, EMBEDDING_MODEL } from "../embeddings/instructions";
import { RERANKER_MODEL } from "../retrieve/rerank";

export const CHAT_MODEL_ID = "@cf/deepseek-ai/deepseek-v4.1-flash-1214";
const CHAT_MODEL_NAME = "DeepSeek V4.1 Flash";
export const CHAT_MODEL_PROVIDER = "cloudflare-workers-ai";

/** The efforts an eval may run the answer model at. Workers AI also documents `max`, which nothing here uses. */
export const EVAL_REASONING_EFFORTS = ["high", "low", "none"] as const;
export type ReasoningEffort = (typeof EVAL_REASONING_EFFORTS)[number];

/**
 * How hard the answer model thinks in the agent loop, sent with every call. `high` is also the model's own default.
 * It's part of an answer's recorded configuration version and changes only through a measured eval. Quote extraction,
 * coverage, fixes and conflicts turn thinking off themselves.
 */
export const ANSWER_REASONING_EFFORT: ReasoningEffort = "high";

/** Gemini 3.8 Flash on Vertex AI, as its OpenAI-compatible endpoint names it. */
export const VERTEX_CHAT_MODEL_ID = "google/gemini-3.8-flash";
export const VERTEX_CHAT_MODEL_PROVIDER = "google-vertex-ai";

/**
 * Where the answer model runs, read from Brain's CHAT_BACKEND var.
 * `workers-ai`: DeepSeek V4.1 Flash on the Workers AI binding.
 * `vertex-gateway`: Gemini 3.8 Flash on Vertex AI through AI Gateway, billed
 * to the stored Vertex service account (decision 0008).
 * Embeddings and the reranker stay on Workers AI either way.
 */
export const CHAT_BACKENDS = ["workers-ai", "vertex-gateway"] as const;
export type ChatBackend = (typeof CHAT_BACKENDS)[number];

const CHAT_MODELS = {
  "workers-ai": {
    id: CHAT_MODEL_ID,
    name: CHAT_MODEL_NAME,
    provider: CHAT_MODEL_PROVIDER,
    role: "chat",
  },
  "vertex-gateway": {
    id: VERTEX_CHAT_MODEL_ID,
    name: "Gemini 3.8 Flash",
    provider: VERTEX_CHAT_MODEL_PROVIDER,
    role: "chat",
  },
} as const satisfies Record<ChatBackend, { id: string; name: string; provider: string; role: "chat" }>;

/** The answer model a backend runs. */
export function chatModelFor(backend: ChatBackend): (typeof CHAT_MODELS)[ChatBackend] {
  return CHAT_MODELS[backend];
}

export const SELECTED_MODELS = {
  chat: CHAT_MODELS["workers-ai"],
  embedding: {
    id: EMBEDDING_MODEL,
    name: "BGE-M3",
    provider: CHAT_MODEL_PROVIDER,
    role: "embedding",
    dimensions: EMBEDDING_DIMENSIONS,
    metric: EMBEDDING_METRIC,
  },
  rerank: {
    id: RERANKER_MODEL,
    name: "BGE Reranker Base",
    provider: CHAT_MODEL_PROVIDER,
    role: "rerank",
  },
} as const;

export function selectedCloudflareHostedModels(): Array<{ id: string; role: string }> {
  return Object.values(SELECTED_MODELS).map((model) => ({ id: model.id, role: model.role }));
}
