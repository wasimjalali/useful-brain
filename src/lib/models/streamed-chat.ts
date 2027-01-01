import type { WorkersAiRunner } from "../embeddings/workers-ai-embed";
import { logFailedCall, openRouterErrorIn } from "./openrouter";

class StreamedChatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StreamedChatError";
  }
}

type ToolCallParts = { id?: string; name: string; arguments: string };

/**
 * A runner that streams a chat call when the caller passes `onText`, and resolves with the same body a call without
 * streaming returns: one choice with the whole message, its tool calls and the usage. Everything that wraps or reads
 * a chat call (health, token meter, message parsing) stays as it is. A call without `onText` passes straight through.
 */
export function withStreamedChat(ai: WorkersAiRunner): WorkersAiRunner {
  return {
    run: async (model, input, options) => {
      if (!options?.onText) {
        return ai.run(model, input, options);
      }
      const { onText, ...rest } = options;
      const body = await ai.run(
        model,
        { ...input, stream: true, stream_options: { include_usage: true } },
        rest,
      );
      // A runner that ignores `stream` answers whole.
      return body instanceof ReadableStream ? readStreamedChat(model, body, onText, options.signal) : body;
    },
  };
}

/** Reads the server-sent chunks of one chat completion to their end. A stream that stops early is an error, never a short answer. */
async function readStreamedChat(
  model: string,
  body: ReadableStream<Uint8Array>,
  onText: (delta: string) => void,
  signal: AbortSignal | undefined,
): Promise<unknown> {
  const reader = body.getReader();
  const cancel = () => void reader.cancel().catch(() => undefined);
  signal?.addEventListener("abort", cancel, { once: true });
  const decoder = new TextDecoder();
  const toolCalls: ToolCallParts[] = [];
  let content = "";
  let finishReason: string | undefined;
  let usage: unknown;
  let provider: unknown;
  let ended = false;
  let readToEnd = false;

  const readLine = (line: string) => {
    if (!line.startsWith("data:")) return;
    const data = line.slice("data:".length).trim();
    if (!data) return;
    if (data === "[DONE]") {
      ended = true;
      return;
    }
    const chunk = parseChunk(data);
    const failed = openRouterErrorIn(chunk);
    if (failed) {
      logFailedCall(failed, model);
      throw failed;
    }
    if (chunk.usage) usage = chunk.usage;
    provider ??= chunk.provider;
    const choice = chunk.choices?.[0];
    if (!choice) return;
    if (typeof choice.finish_reason === "string") finishReason = choice.finish_reason;
    if (Array.isArray(choice.delta?.tool_calls)) {
      for (const part of choice.delta.tool_calls) addToolCallPart(toolCalls, part);
    }
    if (typeof choice.delta?.content === "string" && choice.delta.content) {
      content += choice.delta.content;
      onText(choice.delta.content);
    }
  };

  try {
    signal?.throwIfAborted();
    let buffered = "";
    for (;;) {
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      buffered += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const lines = buffered.split("\n");
      buffered = done ? "" : lines.pop()!;
      for (const line of lines) readLine(line);
      if (done) break;
    }
    readToEnd = true;
  } finally {
    signal?.removeEventListener("abort", cancel);
    // A stream nobody reads on stays open at the provider until it's cancelled.
    if (!readToEnd) cancel();
    reader.releaseLock();
  }
  if (!ended || finishReason === undefined) {
    throw new StreamedChatError("chat stream ended before the message did");
  }
  return {
    choices: [
      {
        finish_reason: finishReason,
        message: {
          content,
          tool_calls: toolCalls.map(({ id, name, arguments: args }) => ({
            id,
            type: "function",
            function: { name, arguments: args },
          })),
        },
      },
    ],
    ...(usage ? { usage } : {}),
    ...(provider ? { provider } : {}),
  };
}

type Chunk = {
  usage?: unknown;
  provider?: unknown;
  choices?: Array<{ finish_reason?: unknown; delta?: { content?: unknown; tool_calls?: unknown } }>;
};

function parseChunk(data: string): Chunk {
  try {
    return JSON.parse(data) as Chunk;
  } catch {
    // The parser's own message quotes the text, which is the answer.
    throw new StreamedChatError("chat stream sent something that isn't JSON");
  }
}

/** A tool call arrives in parts that share an index: its id and name first, then its arguments piece by piece. */
function addToolCallPart(calls: ToolCallParts[], raw: unknown): void {
  const part = raw as { index?: unknown; id?: unknown; function?: { name?: unknown; arguments?: unknown } } | null;
  if (!part || typeof part.index !== "number" || !Number.isInteger(part.index) || part.index < 0 || part.index > calls.length) {
    throw new StreamedChatError("chat stream sent a tool call without its place");
  }
  const call = (calls[part.index] ??= { name: "", arguments: "" });
  if (typeof part.id === "string" && part.id) call.id = part.id;
  if (typeof part.function?.name === "string") call.name += part.function.name;
  if (typeof part.function?.arguments === "string") call.arguments += part.function.arguments;
}
