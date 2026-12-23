import type { WorkersAiRunner } from "../embeddings/workers-ai-embed";
import { CHAT_MODEL_ID } from "../models/selection";
import { readChoice, runUntilAborted } from "../models/workers-ai-chat";
import type { ConflictModel } from "./types";

/** The detector's model on Workers AI, decoded like the quote extractor: no thinking, temperature 0, a pinned seed. */
export function createWorkersAiConflictModel(ai: WorkersAiRunner): ConflictModel {
  return async ({ system, user, maxTokens }, signal) => {
    signal?.throwIfAborted();
    const response = await runUntilAborted(
      ai.run(
        CHAT_MODEL_ID,
        {
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
          stream: false,
          temperature: 0,
          seed: 7,
          max_completion_tokens: maxTokens,
          chat_template_kwargs: { enable_thinking: false },
        },
        { signal },
      ),
      signal,
    );
    const choice = readChoice(response);
    const text = choice.message?.content;
    return { text: typeof text === "string" ? text : "", truncated: choice.finish_reason === "length" };
  };
}
