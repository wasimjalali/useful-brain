// @vitest-environment node
// The whole-app steps against a faked OpenRouter: no key, no network, no cost. The locked questions are never read here.
import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { EMBEDDING_DIMENSIONS } from "../../src/lib/embeddings/instructions";
import { BRIGHTWELL_TUNING_FILE } from "../../src/lib/eval/brightwell-questions";
import { brightwellOutputPaths, writeJson } from "../../src/lib/eval/live-brightwell-eval";
import { KEYWORDS_ONLY, TURN_NOT_SCORED_EXIT } from "../../src/lib/eval/live-northwind-eval";
import { createJsonChat } from "../../src/lib/models/json-chat";
import { MODELS } from "../../src/lib/models/models";
import { createOpenRouterRunner, OPENROUTER_URL } from "../../src/lib/models/openrouter";
import { CHAT_MODEL_ID } from "../../src/lib/models/selection";
import { MAX_OUTPUT_TOKENS } from "../attach/meter";
import { createClient, Meter } from "./client";
import { holdsKey, runStep } from "./run";
import { openGateway, STACK_STEPS, stackStep, type Gateway, type Machine } from "./stack";

// Put together here, so that no text in the repo looks like a key.
const KEY = ["sk", "or", "v1", "0123456789abcdef0123456789abcdef"].join("-");
const json = (value: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json", ...headers } });
const CHAT = { model: CHAT_MODEL_ID, messages: [{ role: "user", content: "hello" }] };
const post = (gateway: string, body: unknown, route = "/chat/completions", signal?: AbortSignal) =>
  fetch(`${gateway}${route}`, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer the-gateway-has-it" }, body: JSON.stringify(body), signal });
const answered = (cost: number) => json({ provider: "Fake", choices: [{ finish_reason: "stop", message: { content: "hi" } }], usage: { cost, prompt_tokens: 10, completion_tokens: 5 } });

describe("the gateway", () => {
  let gateway: Gateway;
  let meter: Meter;
  const sent: Array<{ url: string; init: RequestInit }> = [];
  const open = async (answer: (init: RequestInit) => Response | Promise<Response>, cap = 1) => {
    sent.length = 0;
    meter = new Meter(cap);
    const faked = async (url: string, init: RequestInit) => (sent.push({ url, init }), answer(init));
    gateway = await openGateway(createClient({ apiKey: KEY, meter, fetch: faked as unknown as typeof fetch }));
  };
  afterEach(() => gateway.close());

  it("sends the app's request on with the key, unchanged, and counts what it cost", async () => {
    await open(() => answered(0.0002));
    const asked = { ...CHAT, provider: { only: ["friendli"], zdr: true }, reasoning: { effort: "high" } };
    expect(await (await post(gateway.url, asked)).json()).toMatchObject({ choices: [{ message: { content: "hi" } }] });
    await (await post(gateway.url, asked)).text();
    expect(sent.map(({ url, init }) => [url, String(init.body)])).toEqual(Array(2).fill(["https://openrouter.ai/api/v1/chat/completions", JSON.stringify(asked)]));
    expect(sent[0].init.headers).toEqual({ authorization: `Bearer ${KEY}`, "content-type": "application/json" });
    await gateway.close();
    expect(meter.spentUsd).toBeCloseTo(0.0004, 9);
    expect(gateway.calls).toMatchObject([{ model: CHAT_MODEL_ID, usd: 0.0002, provider: "Fake", failed: null }, { usd: 0.0002 }]);
  });

  it("leaves the app's own JSON call as its client sends it, and books it at its own limit", async () => {
    const booked: number[] = [];
    await open(() => (booked.push(meter.spentUsd), answered(0.0002)));
    const fromApp: string[] = [];
    const runner = createOpenRouterRunner({
      apiKey: "the-gateway-has-it",
      fetch: (url, init) => (fromApp.push(String(init!.body)), fetch(String(url).replace(OPENROUTER_URL, gateway.url), init)),
    });
    expect(await createJsonChat(runner, CHAT_MODEL_ID)({ system: "Answer in JSON.", user: "hello", maxTokens: 1_024 })).toBe("hi");
    expect(sent.map(({ init }) => String(init.body))).toEqual(fromApp);
    expect(JSON.parse(fromApp[0])).toMatchObject({ max_tokens: 1_024 });
    expect(fromApp[0]).not.toContain("max_completion_tokens");
    expect(booked[0]).toBeGreaterThan((1_024 * 1.2) / 1e6);
    expect(booked[0]).toBeLessThan((MAX_OUTPUT_TOKENS * 1.2) / 1e6 / 5);
  });

  it("hands a streamed reply on as it comes and reads its price at the end", async () => {
    let goOn = () => {};
    const more = new Promise<void>((resolve) => (goOn = resolve));
    const event = (value: unknown) => new TextEncoder().encode(`data: ${typeof value === "string" ? value : JSON.stringify(value)}\n\n`);
    await open(() => {
      const body = new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(event({ choices: [{ delta: { content: "first" } }] }));
          await more;
          controller.enqueue(event({ provider: "Fake", choices: [{ delta: {}, finish_reason: "stop" }], usage: { cost: 0.003 } }));
          controller.enqueue(event("[DONE]"));
          controller.close();
        },
      });
      return new Response(body, { headers: { "content-type": "text/event-stream" } });
    });
    const reader = (await post(gateway.url, { ...CHAT, stream: true })).body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toContain("first");
    goOn();
    while (!(await reader.read()).done);
    await gateway.close();
    expect(meter.spentUsd).toBeCloseTo(0.003, 9);
  });

  it.each<[string, () => Response | Promise<Response>, number, string, boolean]>([
    ["a refusal that repeats the key", () => json({ error: { message: KEY } }, 401), 401, "KEY_REFUSED (HTTP 401)", true],
    ["a limit with a time to wait", () => json({}, 429, { "retry-after": "3" }), 429, "RATE_LIMITED (HTTP 429)", true],
    ["a timeout", () => Promise.reject(Object.assign(new Error(KEY), { name: "TimeoutError" })), 502, "TIMEOUT", false],
    ["a reply that isn't JSON", () => new Response(KEY), 200, "BROKEN_REPLY", false],
  ])("keeps %s to our own code, and books what may have been billed", async (_name, answer, status, failed, isFree) => {
    await open(answer);
    const reply = await post(gateway.url, CHAT);
    await reply.text();
    await gateway.close();
    expect([reply.status, reply.headers.get("retry-after")]).toEqual([status, status === 429 ? "3" : null]);
    expect(gateway.calls).toMatchObject([{ model: CHAT_MODEL_ID, failed }]);
    expect(holdsKey(JSON.stringify(gateway.calls), KEY)).toBe(false);
    expect(meter.spentUsd === 0).toBe(isFree);
    // One bad call doesn't end a run: the app or the harness asks again.
    expect(gateway.stopped()).toBeNull();
  });

  it("asks nothing more once a call could pass the cap, not even a cheaper one", async () => {
    await open(() => answered(0.01), 0.025);
    expect((await post(gateway.url, CHAT)).status).toBe(200);
    expect((await post(gateway.url, CHAT)).status).toBe(402);
    expect((await post(gateway.url, { model: MODELS.embedding.id, input: ["a"] }, "/embeddings")).status).toBe(402);
    expect(sent).toHaveLength(1);
    expect(gateway.stopped()?.message).toContain("the cap of $0.03 is reached");
  });

  it("ends the run when a call cost more than its worst price, as the prices here are then wrong", async () => {
    await open(() => answered(0.1));
    await (await post(gateway.url, CHAT)).text();
    await gateway.close();
    expect(gateway.stopped()?.message).toContain("cost more than its worst price");
  });

  it.each([
    ["a model without a price", "/chat/completions", { ...CHAT, model: "some/other-model" }, 402],
    ["another path", "/key", CHAT, 404],
  ])("never sends %s", async (_name, route, body, status) => {
    await open(() => answered(0));
    expect((await post(gateway.url, body, route)).status).toBe(status);
    expect(sent).toEqual([]);
  });

  it("ends the call when the app stops waiting", async () => {
    let ended = false;
    let begun = () => {};
    const isAsked = new Promise<void>((resolve) => (begun = resolve));
    await open(({ signal }) => new Promise((_resolve, reject) => {
      signal!.addEventListener("abort", () => ((ended = true), reject(signal!.reason as Error)));
      begun();
    }));
    const app = new AbortController();
    const asked = post(gateway.url, CHAT, undefined, app.signal).catch(() => "stopped");
    await isAsked;
    app.abort();
    expect(await asked).toBe("stopped");
    await expect.poll(() => ended).toBe(true);
  });
});

const files = brightwellOutputPaths(CHAT_MODEL_ID, "/made-up/stack-step-test.json");
const row = (questionId: string, more: object = {}) => ({ questionId, category: "single_doc", status: "pass", detail: "", answerType: "grounded", given: { answer: `what ${questionId} says` }, ...more });

/** A step on faked OpenRouter prices, with everything it said and saved. */
async function play(step: string, options: { steps?: typeof STACK_STEPS; cap?: number; confirmation?: string; answer?: (url: string, body: Record<string, unknown>) => Response } = {}) {
  const said: string[] = [];
  const saved: Record<string, string> = {};
  const listed = STACK_STEPS["stack-tuning"].candidates.flatMap(({ id, endpoints, price }) =>
    endpoints.map((tag) => ({ model_id: id, tag, safety_retention: false, pricing: { prompt: String(price.input / 1e6), completion: String(price.output / 1e6) } })),
  );
  const isWhole = await runStep({
    step,
    steps: options.steps,
    confirmation: options.confirmation,
    capUsd: options.cap ?? 0.5,
    apiKey: KEY,
    say: (line) => said.push(line),
    save: (written) => Object.assign(saved, written),
    sleep: async () => {},
    fetch: (async (url: string, init: RequestInit) => {
      if (url.endsWith("/key")) return json({ data: { usage: 0 } });
      if (url.endsWith("/endpoints/zdr")) return json({ data: listed });
      return options.answer ? options.answer(url, JSON.parse(String(init.body)) as Record<string, unknown>) : answered(0.001);
    }) as unknown as typeof fetch,
  });
  const text = [...said, ...Object.values(saved)].join("\n");
  expect(holdsKey(text, KEY)).toBe(false);
  return { isWhole, said: said.join("\n"), saved, raw: JSON.parse(saved["results.json"] ?? "null") };
}

describe("a step", () => {
  const clean = () => rmSync(path.dirname(files.checkpoint), { recursive: true, force: true });
  beforeEach(clean);
  afterEach(clean);

  /** A harness that pays for one call a turn it answers, or for one in vain. `ends` is how each start of it goes. */
  const machine = (ends: Array<{ rows: object[]; code?: number | null; why?: string }>, { planned = 3, continuedFrom }: { planned?: number; continuedFrom?: (run: string) => string } = {}) => {
    const starts: string[][] = [];
    const found: unknown[] = [];
    let stops = 0;
    let gateway = "";
    const notScored: string[] = [];
    const fake: Machine = {
      startBrain: async (url) => ((gateway = url), { url: "http://brain.test", log: () => "the Brain's own log", stop: () => (stops += 1) }),
      runHarness: async (_harness, flags) => {
        starts.push(flags.slice(2));
        found.push(existsSync(files.checkpoint) ? (JSON.parse(readFileSync(files.checkpoint, "utf8")) as { results: object[] }).results.length : null);
        const { rows, code = 0, why = "" } = ends.shift()!;
        await (await post(gateway, CHAT)).text();
        if (code === TURN_NOT_SCORED_EXIT) notScored.push(why);
        writeJson(files.checkpoint, { results: rows, notScored });
        if (code === 0) {
          writeJson(files.summary, { results: rows, notScored });
          writeJson(files.findings, { model: CHAT_MODEL_ID, harnessGitSha: "abc", seedDigest: "seed", questionSetDigest: "answers", pipelineVersion: "v|effort-high", latency: { p50Ms: 2_000, p95Ms: 4_000 } });
        }
        return { code, lastWords: why };
      },
    };
    const run = stackStep({ script: "", flags: [], files, planned: () => planned, canGoOn: true, continuedFrom }, fake, { afterAnswers: 0, afterNone: 0 });
    return { steps: { made: { run, candidates: STACK_STEPS["stack-tuning"].candidates } }, starts, found, stops: () => stops };
  };
  const rowsTo = (count: number) => Array.from({ length: count }, (_, index) => row(`q${index + 1}`));
  const down = (count: number, why = `q${count + 1}: 1 model call(s) failed inside the turn`) => ({ rows: rowsTo(count), code: TURN_NOT_SCORED_EXIT, why });

  it("reports the scores, the checks, the times and the cost without an answer's text", async () => {
    const rows = [row("q1"), row("q2", { status: "fail", category: "permission", detail: "Retrieved forbidden documents: bw_x." }), row("q3", { category: "unanswerable", answerType: "insufficient_evidence" })];
    const { steps, starts, stops } = machine([down(1, `q2: ${KEYWORDS_ONLY} inside the turn`), { rows }]);
    const { isWhole, said, saved, raw } = await play("made", { steps });
    expect(isWhole, said).toBe(true);
    expect(starts).toEqual([[], ["--go-on"]]);
    for (const line of ["**3 of 3 asked: 2 right, 1 leaks, 1 of the 2 that must be refused.**", "Missed: q2. Leaked: q2.", "p50 2.00 s, p95 4.00 s", "First words: with the whole answer", "configuration v|effort-high", "Answer key answers, documents seed, code abc", "because a call in them failed: 1, of which 1 had searched by keywords only. None of them is scored: q2.", "| 2 | 0 | $0.0020 | Fake |", "Spent by this step: $0.0020"]) {
      expect(saved["summary.md"]).toContain(line);
    }
    expect(said).not.toContain("what q1 says");
    expect(saved["summary.md"]).not.toContain("NOT a result");
    expect(raw.run.results[0].given.answer).toBe("what q1 says");
    expect(stops()).toBe(1);
  });

  it("goes on through any number of scattered failures, as long as new answers arrive", async () => {
    const { steps, starts } = machine([down(1), down(2), down(3), down(4), down(5), down(5), down(6), { rows: rowsTo(7) }], { planned: 7 });
    const { isWhole, said } = await play("made", { steps });
    expect(isWhole, said).toBe(true);
    expect(starts).toHaveLength(8);
    expect(said).toContain("7 of 7 asked: 7 right");
  });

  it.each([
    ["an error a person has to look at", [{ rows: rowsTo(2), code: 1, why: "q3: Brain answered with another model" }], "q3: Brain answered with another model"],
    ["the time limit", [{ rows: rowsTo(2), code: null, why: "its 22 minutes were over" }], "its 22 minutes were over"],
    ["a turn that fails three times with nothing new", [down(2), down(2), down(2), down(2)], "q3: 1 model call(s) failed inside the turn"],
  ])("stops for %s, says so in the summary, and keeps what was paid for", async (_name, ends, why) => {
    const tries = ends.length;
    const { steps, starts, stops } = machine(ends);
    const { isWhole, saved, raw } = await play("made", { steps });
    expect([isWhole, starts.length, stops()]).toEqual([false, tries, 1]);
    const [, , headline, , reason] = saved["summary.md"].split("\n");
    expect(headline).toMatch(/^\*\*2 of 3 asked\. This is NOT a result\.\*\* Of those 2: 2 right/);
    expect(reason).toBe(`It stopped because: ${why}`);
    expect(raw).toMatchObject({ findings: null, run: { results: [{ questionId: "q1" }, { questionId: "q2" }] }, brainLog: "the Brain's own log" });
    expect(raw.calls).toHaveLength(tries);
  });

  it("doesn't go on once the cap is reached", async () => {
    const { steps, starts } = machine([down(1), down(2), { rows: rowsTo(3) }]);
    const { isWhole, saved } = await play("made", { steps, cap: 0.0205 });
    expect([isWhole, starts.length]).toEqual([false, 2]);
    expect(saved["summary.md"]).toMatch(/It stopped because: the cap of \$0\.02 is reached/);
  });

  describe("that continues a stopped run", () => {
    const folder = path.join(path.dirname(files.checkpoint), "earlier");
    const continuedFrom = (run: string) => path.join(folder, run, "results.json");
    const confirmation = "continue the locked run 77";
    /** What a stopped run kept, as its artifact holds it. */
    const stoppedRun = async () => {
      const { raw } = await play("made", { steps: machine([{ rows: rowsTo(2), code: 1, why: "down" }]).steps });
      clean();
      return raw as Record<string, unknown>;
    };

    it("starts from its answers, so that only the open questions are asked", async () => {
      writeJson(continuedFrom("77"), await stoppedRun());
      const { steps, starts, found } = machine([{ rows: rowsTo(3) }], { continuedFrom });
      const { isWhole, saved, raw } = await play("made", { steps, confirmation });
      expect(isWhole).toBe(true);
      expect([starts, found]).toEqual([[["--go-on"]], [2]]);
      expect(saved["summary.md"]).toContain("3 of 3 asked: 3 right");
      expect(saved["summary.md"]).toContain("It continues run 77");
      expect(raw.continues).toBe("77");
    });

    it.each([
      ["has no artifact here", null, "run 77 kept no answers"],
      ["was stopped before its first answer", { run: null }, "run 77 kept no answers"],
      ["was whole", { findings: {} }, "run 77 asked every question"],
      ["ran on other code", { code: "another" }, "changed since run 77"],
    ])("asks nothing when that run %s", async (_name, change, why) => {
      const earlier = await stoppedRun();
      if (change) writeJson(continuedFrom("77"), { ...earlier, ...change });
      const { steps, starts } = machine([{ rows: rowsTo(3) }], { continuedFrom });
      const { isWhole, said } = await play("made", { steps, confirmation });
      expect([isWhole, starts]).toEqual([false, []]);
      expect(said).toContain(why);
    });
  });

  it("never takes an earlier run's answers for its own", async () => {
    writeJson(files.checkpoint, { results: [row("old")] });
    const { steps, starts } = machine([]);
    const { said } = await play("made", { steps });
    expect(said).toContain("an earlier run's answers are in eval-output");
    expect(starts).toEqual([]);
  });
});

/**
 * The real thing with only OpenRouter made up: Wrangler, Brain, its databases, the seed, the vectors and the harness. CI
 * only, as it starts a server. The price of an answer makes it reach its cap after a few of the 50 tuning questions.
 */
describe.runIf(process.env.CI)("the whole app", () => {
  it("is seeded, searches by meaning, answers through the gateway, and keeps its answers when the cap stops it", async () => {
    const real = brightwellOutputPaths(CHAT_MODEL_ID, BRIGHTWELL_TUNING_FILE);
    const clean = () => rmSync(path.dirname(real.checkpoint), { recursive: true, force: true });
    clean();
    const vector = (text: string) => Array.from({ length: EMBEDDING_DIMENSIONS }, (_, index) => Math.sin(text.length + index * (text.charCodeAt(index % text.length) + 1)));
    const usage = { cost: 0.000001 };
    const { isWhole, said, raw } = await play("stack-tuning", {
      answer: (url, body) => {
        expect(body.provider).toMatchObject({ zdr: true, data_collection: "deny" });
        if (url.endsWith("/embeddings")) return json({ usage, data: (body.input as string[]).map((text, index) => ({ index, embedding: vector(text) })) });
        if (url.endsWith("/rerank")) return json({ usage, results: (body.documents as string[]).map((_, index) => ({ index, relevance_score: 0.9 })) });
        const messages = body.messages as Array<{ role: string }>;
        const search = { id: crypto.randomUUID(), type: "function", function: { name: "search_knowledge", arguments: '{"query":"how many days of leave"}' } };
        const isFirst = Boolean(body.tools) && messages.at(-1)!.role !== "tool";
        return json({ provider: "Fake", usage: { cost: 0.015, prompt_tokens: 10, completion_tokens: 5 }, choices: [{ finish_reason: isFirst ? "tool_calls" : "stop", message: isFirst ? { content: "", tool_calls: [search] } : { content: "I do not have enough retrieved evidence to answer that question." } }] });
      },
    });
    clean();
    expect(isWhole).toBe(false);
    expect(said, raw?.brainLog).toContain("the cap of $0.50 is reached");
    const results = raw.run.results as Array<{ vectorDegradedCount: number; retrievedDocumentIds: string[]; given: unknown }>;
    expect(results.length).toBeGreaterThan(3);
    for (const result of results) expect(result).toMatchObject({ vectorDegradedCount: 0, given: expect.anything() });
    expect(results.some(({ retrievedDocumentIds }) => retrievedDocumentIds.length > 0)).toBe(true);
  }, 300_000);
});
