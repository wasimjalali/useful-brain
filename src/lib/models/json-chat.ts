import { extractionDecoding } from "./workers-ai-citation-repair";
import { parseWorkersAiChatMessage, readChoice, runUntilAborted, type WorkersAiChatRunner } from "./workers-ai-chat";

/** One model call that answers with text the caller parses as JSON. */
export type JsonChat = (input: { system: string; user: string; maxTokens: number; signal?: AbortSignal }) => Promise<string>;

/** The model ran out of room before it finished: a failed call, never a short answer. */
export class JsonChatTruncatedError extends Error {
  constructor() {
    super("the model's answer was cut off");
    this.name = "JsonChatTruncatedError";
  }
}

/** Repeatable by construction: temperature 0, a fixed seed and no thinking, as quote extraction runs. */
export function createJsonChat(ai: WorkersAiChatRunner, modelId: string): JsonChat {
  return async ({ system, user, maxTokens, signal }) => {
    signal?.throwIfAborted();
    const response = await runUntilAborted(
      ai.run(
        modelId,
        {
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
          ...extractionDecoding(modelId, maxTokens),
        },
        { signal },
      ),
      signal,
    );
    if (readChoice(response).finish_reason === "length") {
      throw new JsonChatTruncatedError();
    }
    return parseWorkersAiChatMessage(response, modelId)
      .content.map((part) => (part.type === "text" ? part.text : ""))
      .join("")
      .trim();
  };
}

/** The JSON object in a reply, fenced or bare. Null when there's none that parses. */
export function jsonObjectIn(reply: string): Record<string, unknown> | null {
  const from = reply.indexOf("{");
  const to = reply.lastIndexOf("}");
  if (from === -1 || to <= from) {
    return null;
  }
  try {
    const value: unknown = JSON.parse(reply.slice(from, to + 1));
    return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
