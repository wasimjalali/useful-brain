import { StartupConfigError } from "../cf/startup";
import { CHAT_BACKENDS, type ChatBackend } from "./selection";

/** Brain's chat backend config: wrangler vars plus the gateway secrets. */
export type ChatBackendEnv = {
  CHAT_BACKEND?: string;
  CLOUDFLARE_ACCOUNT_ID?: string;
  AI_GATEWAY_ID?: string;
  AI_GATEWAY_TOKEN?: string;
  VERTEX_PROJECT_ID?: string;
  VERTEX_LOCATION?: string;
};

export type VertexGatewayConfig = {
  accountId: string;
  gatewayId: string;
  projectId: string;
  location: string;
  /** An AI Gateway token with Run permission, sent as cf-aig-authorization. */
  token: string;
};

export type ChatBackendConfig =
  | { backend: "workers-ai" }
  | { backend: "vertex-gateway"; gateway: VertexGatewayConfig };

/**
 * A chat backend that cannot run. Thrown for every request, health included,
 * so a bad deploy fails its health check instead of answering on another model.
 * The message names the missing or invalid settings, never their values.
 */
export class ChatBackendConfigError extends StartupConfigError {
  readonly code = "CHAT_BACKEND_MISCONFIGURED";

  constructor(message: string) {
    super(`CHAT_BACKEND_MISCONFIGURED: ${message}`);
    this.name = "ChatBackendConfigError";
  }
}

/** Gemini 3.8 Flash serves only these Vertex locations (Standard PayGo). */
export const VERTEX_LOCATIONS = ["global", "us", "eu"] as const;
const DEFAULT_VERTEX_LOCATION = "global";

// Each value becomes one URL path segment, so only plain id characters pass.
const PATH_SEGMENT_RULES: Record<string, RegExp> = {
  CLOUDFLARE_ACCOUNT_ID: /^[0-9a-f]{32}$/,
  AI_GATEWAY_ID: /^[a-z0-9][a-z0-9_-]{0,63}$/,
  VERTEX_PROJECT_ID: /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/,
};

/**
 * Read the chat backend from Brain's env. An unset CHAT_BACKEND is Workers AI.
 * `vertex-gateway` needs every gateway setting and fails loud without one:
 * it never falls back to Workers AI.
 */
export function resolveChatBackend(env: ChatBackendEnv): ChatBackendConfig {
  const raw = env.CHAT_BACKEND ?? "workers-ai";
  if (!(CHAT_BACKENDS as readonly string[]).includes(raw)) {
    throw new ChatBackendConfigError(`CHAT_BACKEND must be one of ${CHAT_BACKENDS.join(", ")}`);
  }
  const backend = raw as ChatBackend;
  if (backend === "workers-ai") {
    return { backend };
  }
  const required = {
    CLOUDFLARE_ACCOUNT_ID: env.CLOUDFLARE_ACCOUNT_ID,
    AI_GATEWAY_ID: env.AI_GATEWAY_ID,
    AI_GATEWAY_TOKEN: env.AI_GATEWAY_TOKEN,
    VERTEX_PROJECT_ID: env.VERTEX_PROJECT_ID,
  };
  const missing = Object.entries(required)
    .filter(([, value]) => !value?.trim())
    .map(([name]) => name);
  if (missing.length > 0) {
    throw new ChatBackendConfigError(`vertex-gateway needs ${missing.join(", ")}`);
  }
  const invalid = Object.entries(PATH_SEGMENT_RULES)
    .filter(([name]) => !PATH_SEGMENT_RULES[name].test(required[name as keyof typeof required]!.trim()))
    .map(([name]) => name);
  const location = env.VERTEX_LOCATION?.trim() || DEFAULT_VERTEX_LOCATION;
  if (!(VERTEX_LOCATIONS as readonly string[]).includes(location)) {
    invalid.push("VERTEX_LOCATION");
  }
  if (invalid.length > 0) {
    throw new ChatBackendConfigError(`invalid ${invalid.join(", ")}`);
  }
  return {
    backend,
    gateway: {
      accountId: required.CLOUDFLARE_ACCOUNT_ID!.trim(),
      gatewayId: required.AI_GATEWAY_ID!.trim(),
      projectId: required.VERTEX_PROJECT_ID!.trim(),
      location,
      token: required.AI_GATEWAY_TOKEN!.trim(),
    },
  };
}
