import {
  createAssistantMessageEventStream,
  type AssistantMessage,
  type AssistantMessageEventStream,
  type Model,
} from "@earendil-works/pi-ai";

import { StartupConfigError } from "../cf/startup";
import { SEARCH_KNOWLEDGE_TOOL } from "./host-grounding";

/**
 * Who makes the first search_knowledge call of a conversation's first
 * question (Brain's FIRST_SEARCH var). "model": the model's first call only
 * asks for a search. "host": the host writes that first assistant message
 * itself, a search for the member's own question, so the model's first call
 * writes the answer. Every other turn (a follow-up, View as) keeps "model".
 */
export const FIRST_SEARCH_MODES = ["model", "host"] as const;
export type FirstSearchMode = (typeof FIRST_SEARCH_MODES)[number];

/** An unset FIRST_SEARCH. */
export const DEFAULT_FIRST_SEARCH: FirstSearchMode = "model";

/** The id of the host's search call; the model reads its result under it. */
export const HOST_FIRST_SEARCH_CALL_ID = "host-first-search";

export class FirstSearchConfigError extends StartupConfigError {
  readonly code = "FIRST_SEARCH_MISCONFIGURED";

  constructor(message: string) {
    super(`FIRST_SEARCH_MISCONFIGURED: ${message}`);
    this.name = "FirstSearchConfigError";
  }
}

/**
 * Read FIRST_SEARCH from Brain's env, failing loud on an unknown value. Host
 * mode was measured on Workers AI only: Gemini on the gateway checks a
 * thought signature on every function call in its history, which a call the
 * host wrote does not carry, so that pairing is refused instead of tried.
 */
export function resolveFirstSearch(env: { FIRST_SEARCH?: string; CHAT_BACKEND?: string }): FirstSearchMode {
  const raw = env.FIRST_SEARCH ?? DEFAULT_FIRST_SEARCH;
  if (!(FIRST_SEARCH_MODES as readonly string[]).includes(raw)) {
    throw new FirstSearchConfigError(`FIRST_SEARCH must be one of ${FIRST_SEARCH_MODES.join(", ")}`);
  }
  const mode = raw as FirstSearchMode;
  if (mode === "host" && env.CHAT_BACKEND === "vertex-gateway") {
    throw new FirstSearchConfigError("FIRST_SEARCH=host runs only on Workers AI; set FIRST_SEARCH=model");
  }
  return mode;
}

/**
 * The host's first assistant message: one search_knowledge call for the
 * member's question, with no text and no token usage. It goes through the
 * agent loop like a model message, so the call meets the same
 * beforeToolCall barrier, budgets, ledger and trace as a model's search.
 */
export function hostFirstSearchStream(
  model: Model<string>,
  question: string,
  signal: AbortSignal | undefined,
): AssistantMessageEventStream {
  const stream = createAssistantMessageEventStream();
  const message: AssistantMessage = {
    role: "assistant",
    content: [
      {
        type: "toolCall",
        id: HOST_FIRST_SEARCH_CALL_ID,
        name: SEARCH_KNOWLEDGE_TOOL,
        arguments: { query: question },
      },
    ],
    api: model.api,
    provider: "useful-brain-host",
    model: "host-first-search",
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: "toolUse",
    timestamp: Date.now(),
  };
  queueMicrotask(() => {
    if (signal?.aborted) {
      const aborted: AssistantMessage = {
        ...message,
        content: [],
        stopReason: "aborted",
        errorMessage: "Request was aborted",
      };
      stream.push({ type: "error", reason: "aborted", error: aborted });
      stream.end(aborted);
      return;
    }
    stream.push({ type: "start", partial: { ...message, content: [], stopReason: "pending" } });
    stream.push({ type: "done", reason: "toolUse", message });
    stream.end(message);
  });
  return stream;
}
