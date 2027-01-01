/**
 * Small direct calls to OpenRouter for these comparisons, with a spending stop. The app's own client is
 * src/lib/models/openrouter.ts (feat/openrouter); this one also times calls and books their price.
 *
 * The repo, its logs and its artifacts are public. So the key lives in this closure only, and whatever fails is reduced
 * to our own code and the HTTP status: never the reply, a header or the platform's message.
 */
import type { Candidate } from "./shortlist";

const BASE_URL = "https://openrouter.ai/api/v1";
const CALL_TIMEOUT_MS = 120_000;
const MAX_WAIT_MS = 30_000;
/** A failed call is tried once more. Both failures are counted in the report. */
const TRIES = 2;

export type Problem =
  | "KEY_REFUSED"
  | "CREDITS_USED_UP"
  | "REQUEST_REFUSED"
  | "NO_PROVIDER"
  | "RATE_LIMITED"
  | "TIMEOUT"
  | "PROVIDER_FAILED"
  | "BROKEN_REPLY";

export class CallFailed extends Error {
  constructor(
    readonly code: Problem,
    readonly status: number | null,
    readonly retryAfterMs: number | null = null,
  ) {
    super(status === null ? code : `${code} (HTTP ${status})`);
    this.name = "CallFailed";
  }
  /** Turned away before a model ran, so nothing is billed: https://openrouter.ai/docs/api/reference/errors-and-debugging */
  get isFree(): boolean {
    return this.status !== null && this.status >= 400 && this.status < 500 && this.status !== 408;
  }
  /** The same request would be refused again: a wrong parameter, or no endpoint that can do it. */
  get isRefusal(): boolean {
    return this.code === "REQUEST_REFUSED" || this.status === 404;
  }
}
/** Ends the whole run, with a sentence of ours that is safe to print. */
export class Stopped extends Error {}

/** Trying again, or going on with the next question, would fail the same way. */
const ENDS_THE_RUN: ReadonlySet<Problem> = new Set(["KEY_REFUSED", "CREDITS_USED_UP"]);

function problemOf(status: number, waits: boolean): Problem {
  if (status === 401) return "KEY_REFUSED";
  // With a time to wait, it's the cost of the calls running now and not the balance: it clears by itself.
  if (status === 402) return waits ? "RATE_LIMITED" : "CREDITS_USED_UP";
  if (status === 404 || status === 503) return "NO_PROVIDER";
  if (status === 408 || status === 504) return "TIMEOUT";
  if (status === 429) return "RATE_LIMITED";
  return status < 500 ? "REQUEST_REFUSED" : "PROVIDER_FAILED";
}

/** Books each call at the most it can cost before it's sent, so calls side by side can't pass the cap together. */
export class Meter {
  private settled = 0;
  private open = 0;
  constructor(readonly capUsd: number) {}
  get spentUsd(): number {
    return this.settled + this.open;
  }
  book(worstUsd: number): (realUsd: number | null) => void {
    if (!(worstUsd > 0)) throw new Stopped("a call without a worst price isn't sent");
    if (this.spentUsd + worstUsd > this.capUsd) throw new Stopped(`the cap of $${this.capUsd.toFixed(2)} is reached: $${this.spentUsd.toFixed(4)} is spent or booked`);
    this.open += worstUsd;
    // A call that may have been billed, and a reply that names no price, stay booked at their worst.
    return (realUsd) => {
      this.open -= worstUsd;
      this.settled += realUsd ?? worstUsd;
      if (realUsd !== null && realUsd > worstUsd * 1.01) throw new Stopped("a call cost more than its worst price, so the prices here are wrong");
    };
  }
}

/** More than any model here makes of one of our pictures, and than a model's template adds. */
const PICTURE_TOKENS = 6_000;
const TEMPLATE_TOKENS = 1_000;
/** A token is at least one byte, so a request never costs more than this. */
export function worstUsd({ price }: Pick<Candidate, "price">, body: Record<string, unknown>): number {
  let pictures = 0;
  const text = JSON.stringify(body, (key, value: unknown) => (key === "image_url" || key === "file" ? ((pictures += 1), null) : value));
  // A re-ranker may read the question again beside every passage.
  const repeated = Array.isArray(body.documents) ? Buffer.byteLength(String(body.query)) * body.documents.length : 0;
  const input = Buffer.byteLength(text) + repeated + pictures * PICTURE_TOKENS + TEMPLATE_TOKENS;
  return (input * price.input + Number(body.max_tokens ?? 0) * price.output) / 1e6;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export type ToolCall = { name: string; args: string };
/** `firstTokenMs` is the first sign of the model, thinking included; `firstTextMs` the first word of the answer. */
export type Chat = { text: string; toolCalls: ToolCall[]; finish: string | null; firstTokenMs: number | null; firstTextMs: number | null };
export type Tokens = { input: number; cached: number; output: number; thinking: number };
export type Reply<T> = { value: T; ms: number; usd: number | null; provider: string; /** The service tier that served it, where the reply says. */ tier: string | null; tokens: Tokens; failedTries: string[] };
export type KeyStatus = { limitUsd: number | null; leftUsd: number | null; usedUsd: number };
export type Call = { candidate: Candidate; path: "/chat/completions" | "/embeddings" | "/rerank"; body: Record<string, unknown>; /** What a plugin adds to the tokens' price. */ extraUsd?: number };
export type Client = {
  keyStatus(): Promise<KeyStatus>;
  noRetentionList(): Promise<Array<Record<string, unknown>>>;
  json(call: Call): Promise<Reply<Record<string, unknown>>>;
  chat(call: Omit<Call, "path">): Promise<Reply<Chat>>;
  /**
   * The app's own request, sent as it is, and the reply as it comes. `worstUsd` stays booked until `bill` is in. The bill
   * of a failed call says why, and a call that cost more than its worst price rejects it.
   */
  forward(call: { path: Call["path"]; body: Record<string, unknown>; worstUsd: number; signal: AbortSignal }): Promise<{ response: Response; bill: Promise<Bill> }>;
};
/** What a reply says it took. */
type Usage = Pick<Reply<unknown>, "usd" | "provider" | "tier" | "tokens">;
export type Bill = (Usage & { failed: null }) | { failed: string };

/** One event stream read to its end: text, tool calls split over events, and the last chunk's usage. */
async function readStream(body: ReadableStream<Uint8Array>, since: () => number): Promise<{ chat: Chat; last: Record<string, unknown> }> {
  const chat: Chat = { text: "", toolCalls: [], finish: null, firstTokenMs: null, firstTextMs: null };
  const last: Record<string, unknown> = {};
  const decoder = new TextDecoder();
  let rest = "";
  let done = false;
  const readLine = (line: string) => {
    if (!line.startsWith("data:")) return;
    const data = line.slice(5).trim();
    if (data === "[DONE]") {
      done = true;
      return;
    }
    const event: unknown = JSON.parse(data);
    if (!isRecord(event)) throw new CallFailed("BROKEN_REPLY", null);
    const choice: unknown = Array.isArray(event.choices) ? event.choices[0] : undefined;
    if (event.error || (isRecord(choice) && (choice.error || choice.finish_reason === "error"))) throw new CallFailed("PROVIDER_FAILED", null);
    if (event.usage) last.usage = event.usage;
    if (event.provider) last.provider = event.provider;
    if (event.service_tier) last.service_tier = event.service_tier;
    if (!isRecord(choice)) return;
    if (typeof choice.finish_reason === "string") chat.finish = choice.finish_reason;
    const delta = isRecord(choice.delta) ? choice.delta : {};
    if (delta.reasoning || delta.content || delta.tool_calls) chat.firstTokenMs ??= since();
    if (typeof delta.content === "string" && delta.content) {
      chat.firstTextMs ??= since();
      chat.text += delta.content;
    }
    for (const part of Array.isArray(delta.tool_calls) ? (delta.tool_calls as Array<{ index?: number; function?: { name?: string; arguments?: string } }>) : []) {
      const call = (chat.toolCalls[part.index ?? 0] ??= { name: "", args: "" });
      call.name += part.function?.name ?? "";
      call.args += part.function?.arguments ?? "";
    }
  };
  const reader = body.getReader();
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    rest += decoder.decode(chunk.value, { stream: true });
    const lines = rest.split("\n");
    rest = lines.pop()!;
    lines.forEach(readLine);
  }
  // A stream that stops without saying so was cut: half an answer never counts as one.
  if (!done || chat.finish === null) throw new CallFailed("BROKEN_REPLY", null);
  return { chat, last };
}

export function createClient(input: {
  apiKey: string;
  meter: Meter;
  fetch?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}): Client {
  const send = input.fetch ?? fetch;
  const now = input.now ?? (() => performance.now());
  const sleep = input.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  const ask = (path: string, body: Record<string, unknown> | null, signed: boolean, signal?: AbortSignal) => {
    const timeout = AbortSignal.timeout(CALL_TIMEOUT_MS);
    return send(`${BASE_URL}${path}`, {
      method: body ? "POST" : "GET",
      headers: { ...(signed ? { authorization: `Bearer ${input.apiKey}` } : {}), ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      // The key and the text go to this address or nowhere.
      redirect: "manual",
    });
  };
  const refusalOf = (response: Response) => {
    const seconds = Number(response.headers.get("retry-after") ?? Number.NaN);
    const waits = Number.isFinite(seconds) && seconds > 0;
    return new CallFailed(problemOf(response.status, waits), response.status, waits ? seconds * 1_000 : null);
  };
  /** The platform's own message can quote the reply or a header, so it stops here. */
  const failureOf = (error: unknown) =>
    error instanceof CallFailed ? error : new CallFailed(error instanceof Error && error.name === "TimeoutError" ? "TIMEOUT" : "BROKEN_REPLY", null);

  async function request<T>(path: string, body: Record<string, unknown> | null, signed: boolean, read: (response: Response) => Promise<T>): Promise<T> {
    try {
      const response = await ask(path, body, signed);
      if (!response.ok) throw refusalOf(response);
      return await read(response);
    } catch (error) {
      throw failureOf(error);
    }
  }

  function usageOf(last: Record<string, unknown>): Usage {
    const usage = isRecord(last.usage) ? last.usage : {};
    const count = (value: unknown, key: string) => (isRecord(value) && typeof value[key] === "number" ? value[key] : 0);
    return {
      usd: typeof usage.cost === "number" ? usage.cost : null,
      provider: String(last.provider ?? "unnamed"),
      tier: typeof last.service_tier === "string" ? last.service_tier : null,
      tokens: {
        input: count(usage, "prompt_tokens"),
        cached: count(usage.prompt_tokens_details, "cached_tokens"),
        output: count(usage, "completion_tokens"),
        thinking: count(usage.completion_tokens_details, "reasoning_tokens"),
      },
    };
  }

  /** OpenRouter's no-retention list, once it's read. */
  let listed: Array<Record<string, unknown>> = [];
  /**
   * A slug also matches every longer one: `together` takes in `together/us`, and for open models `together/spot` and
   * `together/fast` too. Asking for the default tier isn't enough: the list gives `together/spot` no tier. So each endpoint that starts with a named one and isn't named itself is ruled out by name.
   * https://openrouter.ai/docs/guides/routing/provider-selection#base-slug-matching
   */
  const siblings = ({ id, endpoints }: Candidate) =>
    listed.flatMap(({ model_id, tag }) => (model_id === id && !endpoints.includes(String(tag)) && endpoints.some((named) => String(tag).startsWith(`${named}/`)) ? [String(tag)] : []));

  async function paid<T>({ candidate, path, body, extraUsd = 0 }: Call, read: (response: Response, since: () => number) => Promise<{ value: T; last: Record<string, unknown> }>): Promise<Reply<T>> {
    const full = {
      ...body,
      model: candidate.id,
      provider: { only: candidate.endpoints, ignore: siblings(candidate), zdr: true, data_collection: "deny" },
      // The normal version only: neither the cheaper, slower queue nor the dearer, faster one.
      ...(path === "/chat/completions" ? { service_tier: "default" } : {}),
    };
    const failedTries: string[] = [];
    for (;;) {
      const settle = input.meter.book(worstUsd(candidate, body) + extraUsd);
      const started = now();
      const since = () => now() - started;
      let reply: { value: T; last: Record<string, unknown> };
      try {
        reply = await request(path, full, true, (response) => read(response, since));
      } catch (error) {
        const failed = error as CallFailed;
        settle(failed.isFree ? 0 : null);
        failedTries.push(failed.message);
        if (ENDS_THE_RUN.has(failed.code)) throw new Stopped(`OpenRouter answered ${failed.message}`);
        if (failedTries.length >= TRIES || failed.isRefusal) throw failed;
        await sleep(Math.min(failed.retryAfterMs ?? 2_000, MAX_WAIT_MS));
        continue;
      }
      const ms = since();
      const usage = usageOf(reply.last);
      settle(usage.usd);
      return { value: reply.value, ms, ...usage, failedTries };
    }
  }

  const jsonBody = async (response: Response) => {
    const body: unknown = await response.json();
    if (!isRecord(body)) throw new CallFailed("BROKEN_REPLY", null);
    const choice: unknown = Array.isArray(body.choices) ? body.choices[0] : undefined;
    // OpenRouter can send its 200 before the provider fails.
    if (body.error || (isRecord(choice) && choice.error)) throw new CallFailed("PROVIDER_FAILED", null);
    return body;
  };

  return {
    async keyStatus() {
      const { data } = await request("/key", null, true, jsonBody);
      if (!isRecord(data) || typeof data.usage !== "number") throw new CallFailed("BROKEN_REPLY", null);
      const number = (value: unknown) => (typeof value === "number" ? value : null);
      return { limitUsd: number(data.limit), leftUsd: number(data.limit_remaining), usedUsd: data.usage };
    },
    async noRetentionList() {
      const { data } = await request("/endpoints/zdr", null, false, jsonBody);
      if (!Array.isArray(data)) throw new CallFailed("BROKEN_REPLY", null);
      listed = data as Array<Record<string, unknown>>;
      return listed;
    },
    json: (call) =>
      paid(call, async (response) => {
        const body = await jsonBody(response);
        return { value: body, last: body };
      }),
    chat: (call) =>
      paid({ ...call, path: "/chat/completions", body: { ...call.body, stream: true } }, async (response, since) => {
        if (!response.body || !response.headers.get("content-type")?.includes("text/event-stream")) throw new CallFailed("BROKEN_REPLY", null);
        const { chat, last } = await readStream(response.body, since);
        return { value: chat, last };
      }),
    async forward({ path, body, worstUsd: worst, signal }) {
      const settle = input.meter.book(worst);
      const fail = (failed: CallFailed): Bill => {
        settle(failed.isFree ? 0 : null);
        return { failed: failed.message };
      };
      let response: Response;
      try {
        response = await ask(path, body, true, signal);
      } catch (error) {
        const failed = failureOf(error);
        fail(failed);
        throw failed;
      }
      if (!response.ok || !response.body) return { response, bill: Promise.resolve(fail(response.ok ? failureOf(null) : refusalOf(response))) };
      const [theirs, ours] = response.body.tee();
      const isStream = response.headers.get("content-type")?.includes("text/event-stream");
      const last = isStream ? readStream(ours, () => 0).then((read) => read.last) : jsonBody(new Response(ours));
      const bill = last.then(
        (reply): Bill => {
          const usage = usageOf(reply);
          settle(usage.usd);
          return { ...usage, failed: null };
        },
        (error: unknown) => fail(failureOf(error)),
      );
      return { response: new Response(theirs, response), bill };
    },
  };
}

/** Where an error of ours came from, without its message: that can quote a reply. */
export function placeOf(error: unknown): string {
  if (!(error instanceof Error)) return "an unknown error";
  return [error.name, ...(/[\w.-]+\.ts:\d+/.exec(error.stack?.split("\n    at ").slice(1).join("\n") ?? "") ?? [])].join(" at ");
}

/** Runs the jobs side by side, `limit` at a time, in their order. The first error stops new ones, and what's done is kept. */
export async function sideBySide<In, Out>(jobs: In[], limit: number, run: (job: In) => Promise<Out>): Promise<{ done: Out[]; stopped: Stopped | null }> {
  const done: Out[] = [];
  const waiting = [...jobs];
  let stopped: Stopped | null = null;
  const work = async () => {
    for (let job = waiting.shift(); job !== undefined && !stopped; job = waiting.shift()) {
      try {
        done.push(await run(job));
      } catch (error) {
        stopped ??= error instanceof Stopped ? error : new Stopped(`a mistake in the script: ${placeOf(error)}`);
      }
    }
  };
  await Promise.all(Array.from({ length: limit }, work));
  return { done, stopped };
}

/**
 * The same, but each candidate starts with one call. Whoever is refused on it gets no more, so an endpoint that can't
 * take pictures costs one call and not a whole round.
 */
export async function oneFirst<In, Out extends object>(
  jobs: In[],
  limit: number,
  candidateOf: (job: In) => string,
  run: (job: In) => Promise<Out>,
): Promise<{ done: Out[]; stopped: Stopped | null }> {
  const firsts = jobs.filter((job, index) => jobs.findIndex((other) => candidateOf(other) === candidateOf(job)) === index);
  const refused = new Set<string>();
  const start = await sideBySide(firsts, limit, async (job) => {
    const out = await run(job);
    if ("refused" in out && out.refused) refused.add(candidateOf(job));
    return out;
  });
  if (start.stopped) return start;
  const rest = await sideBySide(jobs.filter((job) => !firsts.includes(job) && !refused.has(candidateOf(job))), limit, run);
  return { done: [...start.done, ...rest.done], stopped: rest.stopped };
}
