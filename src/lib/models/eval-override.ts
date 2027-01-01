import type { Model } from "@earendil-works/pi-ai";

import { FIRST_SEARCH_MODES, type FirstSearchMode } from "../agent/first-search";
import type { IdentityMode } from "../auth/identity-mode";
import { chatModel, CHAT_MODEL_ID, EVAL_REASONING_EFFORTS, type ReasoningEffort } from "./selection";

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

/**
 * Chat models an eval turn may name, by their OpenRouter ids. A candidate is added here for its comparison and runs on
 * any provider that keeps nothing. Production's stays first.
 */
export const EVAL_CHAT_MODELS: readonly string[] = [CHAT_MODEL_ID];

/**
 * Parse an optional caller-supplied eval-only chat model. Fails closed the
 * same way as `parseAssumedPrincipal`: any presence outside loopback
 * identity mode is forbidden, and anything but an approved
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
    !EVAL_CHAT_MODELS.includes(raw)
  ) {
    throw new EvalModelOverrideInvalid(
      "evalModel must be an approved chat model",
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

/** The runtime descriptor for an eval override, built as production builds its own. */
export function evalChatModel(id: string): Model<"openai-completions"> {
  // The HTTP edge validates too; this re-assertion keeps a future caller
  // from sending an unapproved model id to OpenRouter.
  if (!EVAL_CHAT_MODELS.includes(id)) {
    throw new EvalModelOverrideInvalid(
      "evalModel must be an approved chat model",
    );
  }
  return chatModel(id);
}
