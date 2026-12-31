/**
 * Copied into each throwaway checkout as src/lib/brain/eval-trace.ts by patch-checkout.mjs, never into the app. It logs
 * one EVALCALL line for each chat call of a turn (what it cost and what the model said) and one EVALDONE line at its
 * end. The driver reads them from the Brain's log. A stored turn keeps its reason in D1 only, so EVALDONE carries that.
 */
type Runner = { run(model: string, input: Record<string, unknown>, options?: never): Promise<unknown> };
type Row = { first<T>(): Promise<T | null> };
type Traced = {
  requestId: string;
  persistConversation?: boolean;
  ai?: unknown;
  operations: unknown;
};

const record = (value: unknown) => (typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {});

/** The usage and the message, in the two shapes Workers AI answers in. */
function read(response: unknown) {
  const body = record(response);
  const inner = body.choices ? body : record(body.result);
  const usage = record(inner.usage ?? body.usage);
  const choice = record((inner.choices as unknown[] | undefined)?.[0]);
  const message = record(choice.message);
  const number = (value: unknown) => (typeof value === "number" ? value : null);
  return {
    input: number(usage.prompt_tokens),
    cached: number(record(usage.prompt_tokens_details).cached_tokens),
    output: number(usage.completion_tokens),
    reasoning: number(record(usage.completion_tokens_details).reasoning_tokens),
    finish: choice.finish_reason ?? null,
    text: typeof message.content === "string" ? message.content : null,
    tools: ((message.tool_calls as unknown[] | undefined) ?? []).map((call) => {
      const { name, arguments: args } = record(record(call).function);
      return { name, args };
    }),
  };
}

function passOf(messages: unknown): "agent" | "coverage" | "repair" {
  const system = JSON.stringify((messages as unknown[])[0] ?? "");
  if (system.includes("You check whether a draft answer covers")) return "coverage";
  return system.includes("You repair citation formatting") ? "repair" : "agent";
}

async function storedReason(input: Traced): Promise<unknown> {
  const db = input.operations as { prepare(sql: string): { bind(...values: unknown[]): Row } };
  const row = await db
    .prepare(
      `SELECT s.detail_json AS detail FROM turn_steps s JOIN messages m ON m.id = s.message_id
       WHERE m.request_id = ? AND m.role = 'assistant' AND s.step = 'result' LIMIT 1`,
    )
    .bind(input.requestId)
    .first<{ detail: string }>();
  return row ? JSON.parse(row.detail) : null;
}

export async function traced<Input extends object, Output>(input: Input, run: (input: Input) => Promise<Output>): Promise<Output> {
  const turn = input as unknown as Traced;
  const { requestId } = turn;
  const ai = turn.ai as Runner | undefined;
  let calls = 0;
  const watched: Runner | undefined = ai && {
    run: async (model, body, options) => {
      if (!("messages" in body)) return ai.run(model, body, options);
      calls += 1;
      const at = Date.now();
      const call = { requestId, call: calls, pass: passOf(body.messages), model, at, chars: JSON.stringify(body.messages).length };
      try {
        const response = await ai.run(model, body, options);
        console.log(`EVALCALL ${JSON.stringify({ ...call, ms: Date.now() - at, ...read(response) })}`);
        return response;
      } catch (error) {
        const message = error instanceof Error ? `${error.name}: ${error.message}` : "unknown";
        console.log(`EVALCALL ${JSON.stringify({ ...call, ms: Date.now() - at, error: message.slice(0, 200) })}`);
        throw error;
      }
    },
  };
  let error: string | undefined;
  try {
    return await run((watched ? { ...input, ai: watched } : input) as Input);
  } catch (caught) {
    error = caught instanceof Error ? caught.name : "unknown";
    throw caught;
  } finally {
    const stored = turn.persistConversation === false ? null : await storedReason(turn).catch(() => "unreadable");
    console.log(`EVALDONE ${JSON.stringify({ requestId, calls, stored, error })}`);
  }
}
