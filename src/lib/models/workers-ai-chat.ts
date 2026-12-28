import {
  createAssistantMessageEventStream,
  type AssistantMessage,
  type Usage,
  type Context,
  type Message,
  type Model,
  type SimpleStreamOptions,
  type StreamFunction,
  type ToolCall,
} from "@earendil-works/pi-ai";

import { awaitWithDeadline } from "../agent/deadlines";
import { CHAT_MODEL_PROVIDER } from "../models/selection";
import type { WorkersAiRunOptions } from "../embeddings/workers-ai-embed";

/**
 * Settle a model call on its signal even when the provider does not. A
 * remote Workers AI binding can ignore the forwarded abort and hold the
 * request for many minutes; the caller's signal carries the model timeout
 * and the run's abort, so the turn ends on its budget instead.
 */
export function runUntilAborted<T>(call: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  return signal ? awaitWithDeadline(call, signal) : call;
}

class ChatModelError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChatModelError";
  }
}

export type WorkersAiChatRunner = {
  run(
    model: string,
    input: Record<string, unknown>,
    options?: WorkersAiRunOptions,
  ): Promise<unknown>;
};

type OpenAiChatMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content?: string;
  tool_call_id?: string;
  tool_calls?: Array<{
    id: string;
    type: "function";
    function: { name: string; arguments: string };
    /** Gemini 3's thought signature, which must come back with its call. */
    extra_content?: { google: { thought_signature: string } };
  }>;
};

/**
 * How a backend's chat responses read: the provider name on each message and
 * the token usage it reports. Workers AI reports 0 on purpose: the agent's
 * token budgets were never measured against DeepSeek's real figures, and
 * turning them on is a separate, measured change. Usage is recorded per
 * answer from the raw responses either way (`token-usage.ts`).
 */
export type ChatResponseReading = {
  provider: string;
  usage(response: unknown, model: Model<"openai-completions">): Usage;
};

export function zeroUsage(): Usage {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
}

const WORKERS_AI_READING: ChatResponseReading = {
  provider: CHAT_MODEL_PROVIDER,
  usage: () => zeroUsage(),
};

export function contextToWorkersAiMessages(context: Context): OpenAiChatMessage[] {
  const messages: OpenAiChatMessage[] = [];
  if (context.systemPrompt?.trim()) {
    messages.push({ role: "system", content: context.systemPrompt });
  }
  for (const message of context.messages) {
    messages.push(toOpenAiMessage(message));
  }
  return messages;
}

function contextToWorkersAiTools(context: Context): Array<{
  type: "function";
  function: { name: string; description: string; parameters: unknown };
}> {
  return (context.tools ?? []).map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }));
}

export function parseWorkersAiChatMessage(payload: unknown, modelId: string): AssistantMessage {
  const choice = readChoice(payload);
  const message = choice.message ?? {};
  const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
  const content: AssistantMessage["content"] = [];
  if (typeof message.content === "string" && message.content.length > 0) {
    content.push({ type: "text", text: message.content });
  }
  for (const call of toolCalls) {
    content.push(parseToolCall(call));
  }
  const finish = typeof choice.finish_reason === "string" ? choice.finish_reason : "stop";
  return {
    role: "assistant",
    content,
    api: "openai-completions",
    provider: CHAT_MODEL_PROVIDER,
    model: modelId,
    usage: zeroUsage(),
    stopReason: finish === "tool_calls" || finish === "function_call" ? "toolUse" : "stop",
    timestamp: Date.now(),
  };
}

export function createWorkersAiChatStream(
  ai: WorkersAiChatRunner,
  reading: ChatResponseReading = WORKERS_AI_READING,
  /** Send the message's text as it is written. The runner must read `onText` (`withStreamedChat`). */
  streamText = false,
  /** Sent as `reasoning_effort`; left out when undefined, so the model runs at its own default. */
  reasoningEffort?: string,
): StreamFunction<"openai-completions"> {
  return (model: Model<"openai-completions">, context: Context, options?: SimpleStreamOptions) => {
    const stream = createAssistantMessageEventStream();
    void runChat(ai, reading, streamText, reasoningEffort, model, context, options, stream).catch((error) => {
      const reason = options?.signal?.aborted ? ("aborted" as const) : ("error" as const);
      const failed: AssistantMessage = {
        role: "assistant",
        content: [],
        api: "openai-completions",
        provider: reading.provider,
        model: model.id,
        usage: zeroUsage(),
        stopReason: reason,
        errorMessage: error instanceof Error ? error.message : "chat model failed",
        timestamp: Date.now(),
      };
      stream.push({ type: "error", reason, error: failed });
      stream.end(failed);
    });
    return stream;
  };
}

async function runChat(
  ai: WorkersAiChatRunner,
  reading: ChatResponseReading,
  streamText: boolean,
  reasoningEffort: string | undefined,
  model: Model<"openai-completions">,
  context: Context,
  options: SimpleStreamOptions | undefined,
  stream: ReturnType<typeof createAssistantMessageEventStream>,
): Promise<void> {
  options?.signal?.throwIfAborted();
  const tools = contextToWorkersAiTools(context);
  const payload: Record<string, unknown> = {
    messages: contextToWorkersAiMessages(context),
    stream: false,
    // Deterministic decoding: answers must be comparable across eval runs.
    // The seed is best-effort per the Workers AI schema.
    temperature: 0,
    seed: 7,
    ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
  };
  if (tools.length > 0) {
    payload.tools = tools;
  }
  let written = "";
  const soFar = (): AssistantMessage => ({
    role: "assistant",
    content: written ? [{ type: "text", text: written }] : [],
    api: "openai-completions",
    provider: reading.provider,
    model: model.id,
    usage: zeroUsage(),
    stopReason: "pending",
    timestamp: Date.now(),
  });
  const onText = (delta: string) => {
    // A call that was given up on may still be read; its text goes nowhere.
    if (options?.signal?.aborted) return;
    if (!written) {
      stream.push({ type: "start", partial: soFar() });
      stream.push({ type: "text_start", contentIndex: 0, partial: soFar() });
    }
    written += delta;
    stream.push({ type: "text_delta", contentIndex: 0, delta, partial: soFar() });
  };
  const response = await runUntilAborted(
    ai.run(model.id, payload, { signal: options?.signal, ...(streamText ? { onText } : {}) }),
    options?.signal,
  );
  options?.signal?.throwIfAborted();
  const message: AssistantMessage = {
    ...parseWorkersAiChatMessage(response, model.id),
    provider: reading.provider,
    usage: reading.usage(response, model),
  };
  const doneReason = message.stopReason === "toolUse" ? ("toolUse" as const) : ("stop" as const);
  if (written) {
    stream.push({ type: "text_end", contentIndex: 0, content: written, partial: soFar() });
  } else {
    stream.push({ type: "start", partial: { ...message, content: [], stopReason: "pending" } });
  }
  stream.push({ type: "done", reason: doneReason, message });
  stream.end(message);
}

function toOpenAiMessage(message: Message): OpenAiChatMessage {
  if (message.role === "user") {
    const content =
      typeof message.content === "string"
        ? message.content
        : message.content.map((part) => (part.type === "text" ? part.text : "")).join("");
    return { role: "user", content };
  }
  if (message.role === "toolResult") {
    return {
      role: "tool",
      tool_call_id: message.toolCallId,
      content: message.content.map((part) => (part.type === "text" ? part.text : "")).join(""),
    };
  }
  const text = message.content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("");
  const toolCalls = message.content.filter((part): part is ToolCall => part.type === "toolCall");
  const mapped: OpenAiChatMessage = { role: "assistant", content: text };
  if (toolCalls.length > 0) {
    mapped.tool_calls = toolCalls.map((call) => ({
      id: call.id,
      type: "function",
      function: { name: call.name, arguments: JSON.stringify(call.arguments ?? {}) },
      ...(call.thoughtSignature
        ? { extra_content: { google: { thought_signature: call.thoughtSignature } } }
        : {}),
    }));
  }
  return mapped;
}

export function readChoice(payload: unknown): {
  finish_reason?: string;
  message?: { content?: unknown; tool_calls?: unknown };
} {
  if (!payload || typeof payload !== "object") {
    throw new ChatModelError("chat response missing body");
  }
  const body = payload as {
    choices?: unknown;
    result?: { choices?: unknown; response?: unknown };
    response?: unknown;
  };
  const choices = Array.isArray(body.choices)
    ? body.choices
    : Array.isArray(body.result?.choices)
      ? body.result.choices
      : null;
  if (choices && choices[0] && typeof choices[0] === "object") {
    return choices[0] as { finish_reason?: string; message?: { content?: unknown; tool_calls?: unknown } };
  }
  const response = body.response ?? body.result?.response;
  if (typeof response === "string") {
    return { finish_reason: "stop", message: { content: response } };
  }
  throw new ChatModelError("chat response missing choices");
}

function parseToolCall(raw: unknown): ToolCall {
  if (!raw || typeof raw !== "object") {
    throw new ChatModelError("tool call is not an object");
  }
  const call = raw as {
    id?: unknown;
    function?: { name?: unknown; arguments?: unknown };
    extra_content?: { google?: { thought_signature?: unknown } };
  };
  const id = typeof call.id === "string" && call.id ? call.id : "tool-1";
  const name = typeof call.function?.name === "string" ? call.function.name : "";
  if (!name) {
    throw new ChatModelError("tool call is missing a name");
  }
  let args: Record<string, unknown> = {};
  const rawArgs = call.function?.arguments;
  if (typeof rawArgs === "string" && rawArgs.trim()) {
    const parsed: unknown = JSON.parse(rawArgs);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      args = parsed as Record<string, unknown>;
    }
  } else if (rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs)) {
    args = rawArgs as Record<string, unknown>;
  }
  const signature = call.extra_content?.google?.thought_signature;
  return {
    type: "toolCall",
    id,
    name,
    arguments: args,
    ...(typeof signature === "string" && signature ? { thoughtSignature: signature } : {}),
  };
}
