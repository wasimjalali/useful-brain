import type { Model } from "@earendil-works/pi-ai";

import { FIRST_SEARCH_MODES, type FirstSearchMode } from "../agent/first-search";
import type { IdentityMode } from "../auth/identity-mode";
import { GLM_5_3_FLASH_ID } from "./glm-5-3-flash";
import { workersAiChatModel } from "./workers-ai-chat-model";
import { CHAT_MODEL_ID, EVAL_REASONING_EFFORTS, VERTEX_CHAT_MODEL_ID, type ReasoningEffort } from "./selection";

export class EvalModelOverrideForbidden extends Error {
  constructor() {
    super("eval model overrides are accepted only in loopback identity mode");
    this.name = "EvalModelOverrideForbidden";
  }
}

export class EvalModelOverrideInvalid extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EvalModelOverrideInvalid";
  }
}

const INKLING_2_SMALL_ID = "@cf/thinkingmachines/inkling-2-small";

/**
 * Cloudflare-hosted chat candidates approved for eval-only comparison runs.
 * This list gates the loopback `evalModel` turn field; the production
 * selection is `CHAT_MODEL_ID` in `selection.ts` and stays first here.
 */
export const EVAL_CHAT_MODELS = [
  CHAT_MODEL_ID,
  GLM_5_3_FLASH_ID,
  "@cf/google/gemma-4-26b-a4b-it",
  "@cf/deepseek-ai/deepseek-v4-flash-0731",
  "@cf/meta/llama-4-scout-17b-16e-instruct",
  "@cf/zai-org/glm-5.3",
  "@cf/deepseek-ai/deepseek-v4-pro-0813",
  "@cf/moonshotai/kimi-k2.6",
  INKLING_2_SMALL_ID,
] as const;

/** Models whose Workers AI schema does not accept `chat_template_kwargs`. */
export const MODELS_WITHOUT_THINKING_TOGGLE: ReadonlySet<string> = new Set([
  "@cf/meta/llama-4-scout-17b-16e-instruct",
]);

/**
 * Models whose reasoning cannot be turned off. The GLM schemas on Workers AI
 * document `reasoning_effort` (low, high, max; default max) and state
 * "Reasoning cannot be disabled", so `chat_template_kwargs.enable_thinking`
 * is ignored and the default max effort runs. Measured 2026-10-08: with a
 * 1,024-token completion cap the reasoning alone used the whole budget on
 * most extraction calls (finish_reason "length", empty content). Gemini 3.8
 * Flash on Vertex refuses MINIMAL thinking, and LOW alone may use 1,024 tokens.
 * Inkling 2 Small documents `none`, but measured 2026-12-28 it reasons at every effort, and `enable_thinking: false`
 * moves that reasoning into the answer text, where it would corrupt the extraction's JSON.
 */
export const MODELS_WITH_MANDATORY_REASONING: ReadonlySet<string> = new Set([
  GLM_5_3_FLASH_ID,
  "@cf/zai-org/glm-5.3",
  INKLING_2_SMALL_ID,
  VERTEX_CHAT_MODEL_ID,
]);

/**
 * Parse an optional caller-supplied eval-only chat model. Fails closed the
 * same way as `parseAssumedPrincipal`: any presence outside loopback
 * identity mode is forbidden, and anything but an approved Cloudflare-hosted
 * candidate id is rejected rather than defaulted.
 */
export function parseEvalModelOverride(
  identityMode: IdentityMode,
  raw: unknown,
): string | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }
  if (identityMode !== "loopback") {
    throw new EvalModelOverrideForbidden();
  }
  if (
    typeof raw !== "string" ||
    !(EVAL_CHAT_MODELS as readonly string[]).includes(raw)
  ) {
    throw new EvalModelOverrideInvalid(
      "evalModel must be an approved Cloudflare-hosted chat model",
    );
  }
  return raw;
}

/**
 * Parse an optional caller-supplied reasoning effort for an eval turn, guarded like `parseEvalModelOverride`. It
 * applies to the production model only: another model may ignore or reject it, and the turn would still record it.
 */
export function parseEvalReasoningEffort(
  identityMode: IdentityMode,
  raw: unknown,
  answerModelId: string,
): ReasoningEffort | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }
  if (identityMode !== "loopback") {
    throw new EvalModelOverrideForbidden();
  }
  const effort = EVAL_REASONING_EFFORTS.find((candidate) => candidate === raw);
  if (!effort || answerModelId !== CHAT_MODEL_ID) {
    throw new EvalModelOverrideInvalid(
      `evalReasoningEffort must be one of ${EVAL_REASONING_EFFORTS.join(", ")}, on the production model`,
    );
  }
  return effort;
}

/**
 * Parse who makes an unsaved eval turn's first search, guarded like `parseEvalReasoningEffort`. Unsaved turns ignore
 * the FIRST_SEARCH var, so this field is the only way to run one in host mode, and it needs loopback identity, which
 * no deployed Brain runs with. Host mode is for the production model only (see `resolveFirstSearch`).
 */
export function parseEvalFirstSearch(
  identityMode: IdentityMode,
  raw: unknown,
  answerModelId: string,
): FirstSearchMode | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }
  if (identityMode !== "loopback") {
    throw new EvalModelOverrideForbidden();
  }
  const mode = FIRST_SEARCH_MODES.find((candidate) => candidate === raw);
  if (!mode || (mode === "host" && answerModelId !== CHAT_MODEL_ID)) {
    throw new EvalModelOverrideInvalid(
      `evalFirstSearch must be one of ${FIRST_SEARCH_MODES.join(", ")}, host on the production model only`,
    );
  }
  return mode;
}

/**
 * The runtime model descriptor for an eval override, built by the same
 * `workersAiChatModel` the production path uses.
 */
export function evalChatModel(id: string): Model<"openai-completions"> {
  // The HTTP edge validates too; this re-assertion keeps a future caller
  // from routing an unapproved model id into Workers AI.
  if (!(EVAL_CHAT_MODELS as readonly string[]).includes(id)) {
    throw new EvalModelOverrideInvalid(
      "evalModel must be an approved Cloudflare-hosted chat model",
    );
  }
  return workersAiChatModel(id);
}
