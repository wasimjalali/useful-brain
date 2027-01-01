import { StartupConfigError } from "../cf/startup";
import { isDemoMode } from "../demo/demo-mode";
import type { WorkersAiRunner } from "../embeddings/workers-ai-embed";
import { createOpenRouterRunner } from "./openrouter";

export type ModelBackendEnv = {
  OPENROUTER_API_KEY?: string;
  RUNTIME_ENV?: string;
  DEMO_MODE?: string;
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
 * deploy fails its health check.
 */
export function modelRunner(env: ModelBackendEnv): WorkersAiRunner | undefined {
  if (isDemoMode(env)) return undefined;
  if (env.MODELS) return env.MODELS;
  const apiKey = env.OPENROUTER_API_KEY?.trim();
  if (apiKey) return createOpenRouterRunner({ apiKey });
  if (env.RUNTIME_ENV === "development") return undefined;
  throw new ModelConfigError("OPENROUTER_API_KEY is missing");
}
