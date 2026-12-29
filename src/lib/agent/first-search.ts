import {
  createAssistantMessageEventStream,
  type AssistantMessage,
  type AssistantMessageEventStream,
  type Context,
  type Model,
} from "@earendil-works/pi-ai";

import { StartupConfigError } from "../cf/startup";
import { SEARCH_KNOWLEDGE_TOOL } from "./host-grounding";

/**
 * Who makes the first search_knowledge call of a conversation's first
 * question (Brain's FIRST_SEARCH var). "model": the model's first call only
 * asks for a search. "host": the host writes that first assistant message
 * itself, a search for the member's own question, so the model's first call
 * writes the answer. When that search is thin (isThinFirstSearch), the model
 * writes its own query first, as in "model". Every other turn (a follow-up,
 * View as) keeps "model".
 */
export const FIRST_SEARCH_MODES = ["model", "host"] as const;
export type FirstSearchMode = (typeof FIRST_SEARCH_MODES)[number];

/** An unset FIRST_SEARCH. */
export const DEFAULT_FIRST_SEARCH: FirstSearchMode = "model";

/** The id of the host's search call; the model reads its result under it. */
export const HOST_FIRST_SEARCH_CALL_ID = "host-first-search";

/** Ends the configuration version of an eval turn that ran in host mode, so an eval can check that it did. */
export const HOST_FIRST_SEARCH_VERSION = "|first-search-host";

/** The provider on the host's message. A model's message carries its own, so its call ids can't pass as the host's. */
const HOST_PROVIDER = "useful-brain-host";

/**
 * The rerank score a document needs to count toward isThinFirstSearch. A constant of its own, not the relevance floor:
 * a lower floor returns more weak hits, and they don't make a thin search look full. A higher floor returns fewer
 * documents, so more searches are thin.
 */
export const FIRST_SEARCH_MIN_SCORE = 0.05;

/**
 * Whether the host's search found too little to answer from: no document at FIRST_SEARCH_MIN_SCORE, or only one for a
 * question that asks for several facts. Checked on the 100 tuning questions
 * (evals/results/2026-12-29-host-first-rewrite/thin-rule.txt).
 */
export function isThinFirstSearch(
  hits: Iterable<{ documentId: string; score?: number | null }>,
  asksSeveralFacts: boolean,
): boolean {
  const found = new Set<string>();
  for (const hit of hits) {
    if ((hit.score ?? 0) >= FIRST_SEARCH_MIN_SCORE) {
      found.add(hit.documentId);
    }
  }
  return found.size < (asksSeveralFacts ? 2 : 1);
}

/** Whether the host wrote this assistant message. */
export function isHostFirstSearch(message: { role: string; provider?: string }): boolean {
  return message.role === "assistant" && message.provider === HOST_PROVIDER;
}

/**
 * What the model reads after a thin host search: the turn as if nothing had been searched, so it writes its own query
 * instead of refusing on what the host found. Its later calls read the host's hits too.
 */
export function withoutHostSearch(context: Context): Context {
  return {
    ...context,
    messages: context.messages.filter(
      (message) =>
        !isHostFirstSearch(message) &&
        !(message.role === "toolResult" && message.toolCallId === HOST_FIRST_SEARCH_CALL_ID),
    ),
  };
}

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
 * beforeToolCall barrier, ledger and trace as a model's search. It spends none
 * of the model's turn, tool-call or search budget.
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
    provider: HOST_PROVIDER,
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
