import { StartupConfigError } from "../cf/startup";
import { isDemoMode } from "../demo/demo-mode";
import type { WorkersAiRunner } from "../embeddings/workers-ai-embed";
import { createOpenRouterRunner } from "./openrouter";
import { createWorkersAiRunner } from "./workers-ai-switch";

/** Where models run. `workers-ai` is the way back until OpenRouter's last eval has passed. It goes right after. */
const MODEL_BACKENDS = ["openrouter", "workers-ai"] as const;

export type ModelBackendEnv = {
  /** Unset is OpenRouter. */
  MODEL_BACKEND?: string;
  OPENROUTER_API_KEY?: string;
  RUNTIME_ENV?: string;
  DEMO_MODE?: string;
  /** The Workers AI binding, read only by the way back. */
  AI?: unknown;
  /** What answers instead: tests and evals pass their own. Code only, as a Worker's settings can't hold a function. */
  MODELS?: WorkersAiRunner;
};

/** A deploy that can't reach a model. It names the setting, never its value. */
export class ModelConfigError extends StartupConfigError {
  readonly code = "MODELS_MISCONFIGURED";

  constructor(message: string) {
    super(`MODELS_MISCONFIGURED: ${message}`);
    this.name = "ModelConfigError";
  }
}

/**
 * What runs every model of this Worker. Undefined on the demo and on a developer's machine without a key: answers and
 * indexing then do without. Everywhere else a missing setting throws, for every request, health included, so a bad
 * deploy fails its health check. It never falls back from one backend to the other.
 */
export function modelRunner(env: ModelBackendEnv): WorkersAiRunner | undefined {
  const backend = env.MODEL_BACKEND ?? "openrouter";
  if (!(MODEL_BACKENDS as readonly string[]).includes(backend)) {
    throw new ModelConfigError(`MODEL_BACKEND must be one of ${MODEL_BACKENDS.join(", ")}`);
  }
  if (isDemoMode(env)) return undefined;
  if (env.MODELS) return env.MODELS;
  if (backend === "workers-ai") {
    if (!env.AI) throw new ModelConfigError("MODEL_BACKEND=workers-ai needs the AI binding");
    return createWorkersAiRunner(env.AI as WorkersAiRunner);
  }
  const apiKey = env.OPENROUTER_API_KEY?.trim();
  if (apiKey) return createOpenRouterRunner({ apiKey });
  if (env.RUNTIME_ENV === "development") return undefined;
  throw new ModelConfigError("OPENROUTER_API_KEY is missing");
}
