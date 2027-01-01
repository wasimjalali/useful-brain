// @vitest-environment node
// The whole comparison against a faked OpenRouter: no key, no network, no cost.
import { readFileSync } from "node:fs";
import path from "node:path";

import { extractImages, getDocumentProxy } from "unpdf";
import { describe, expect, it } from "vitest";

import { isNormal, isQuotesObject, scoreAnswer, searchedFor, tokensPerSecond, toRead, uncachedToday } from "./answers";
import { loadAnswers, loadOurVectors, loadPassages, loadPictures, loadRerank, type Picture } from "./cases";
import { loadConflictSets, measure } from "./conflicts";
import { createClient, Meter, Stopped, worstUsd } from "./client";
import { pictureAsPdf } from "./picture-pdf";
import { scoreReading } from "./pictures";
import { atFloor, pickFloor, rankOfRight, type Scored } from "./rerank";
import { holdsKey, runStep, STEPS } from "./run";
import { sameMeaning } from "./same";
import { ANSWER_MODEL, BARS, READERS } from "./shortlist";
import { LOCKED_CONFIRMATION, LOCKED_WORDS, STACK_STEPS } from "./stack";

// Put together here, so that no text in the repo looks like a key.
const KEY = ["sk", "or", "v1", "0123456789abcdef0123456789abcdef"].join("-");
type Body = Record<string, never> & { model: string; provider: unknown; stream?: boolean; documents?: string[]; input?: string[]; messages?: Array<{ content: unknown }>; plugins?: unknown };
type Answer = (body: Body, url: string) => Response | Promise<Response>;

const json = (value: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json", ...headers } });
/** A stream whose bytes arrive in pieces that fall anywhere, as they do on a network. */
function stream(events: unknown[], { done = true, size = 37 } = {}): Response {
  const text = `: OPENROUTER PROCESSING\n\n${events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("")}${done ? "data: [DONE]\n\n" : ""}`;
  const bytes = new TextEncoder().encode(text);
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let at = 0; at < bytes.length; at += size) controller.enqueue(bytes.slice(at, at + size));
      controller.close();
    },
  });
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}
const usage = { cost: 0.00001 };

const passages = loadPassages();
const cases = { rerank: loadRerank(), answers: loadAnswers(), pictures: loadPictures() };
const ours = loadOurVectors();

/** Re-ranks as well as can be: what answers the question scores 0.9, everything else 0.01. */
const goodRerank: Answer = (body) => {
  const query = (body as unknown as { query: string }).query;
  const test = cases.rerank.find((item) => item.query === query)!;
  const right = new Set(test.right.map((key) => passages[key].content));
  return json({ results: body.documents!.map((text, index) => ({ index, relevance_score: [...right].some((content) => text.endsWith(content)) ? 0.9 : 0.01 })), usage, provider: "Fake" });
};
/** Our own vector where we have one, and a fixed one made from the text for the rest. */
const goodEmbedding: Answer = (body) => {
  const byText = new Map(Object.entries(ours).map(([key, vector]) => [passages[key].content, vector]));
  const made = (text: string) => Array.from({ length: 1_024 }, (_, index) => Math.sin(text.length + index * (text.charCodeAt(index % text.length) + 1)));
  return json({ data: body.input!.map((text, index) => ({ index, embedding: byText.get(text) ?? made(text) })), usage });
};
/** Reads every picture perfectly: its lines, its table, its reporting lines. */
function perfectReading(picture: Picture): string {
  const rows = picture.rows.map((row) => `| ${row.join(" | ")} |`);
  if (rows.length > 0) rows.splice(1, 0, `|${picture.rows[0].map(() => "---|").join("")}`);
  const boxes = new Map(picture.boxes);
  const lines = picture.lines.map((line) => (boxes.has(line) ? `${boxes.get(line) ? "☑" : "☐"} ${line}` : line));
  return [...lines, "", ...rows, "", ...picture.links.map(([who, manager]) => `${who} reports to ${manager}`)].join("\n");
}
const goodPicture: Answer = (body) => {
  const sent = JSON.stringify(body.messages);
  const picture = cases.pictures.find(({ file }) => {
    const bytes = readFileSync(path.join(__dirname, "../..", file));
    return sent.includes(body.plugins ? pictureAsPdf(bytes).toString("base64") : bytes.toString("base64"));
  })!;
  const text = perfectReading(picture);
  return json({
    provider: "Fake",
    usage,
    choices: [{ finish_reason: "stop", message: body.plugins ? { content: "ok", annotations: [{ type: "file", file: { content: [{ type: "text", text }] } }] } : { content: text } }],
  });
};
/** Searches, answers with the draft the repo stores for the question, and writes the JSON it's asked for. */
const goodAnswer: Answer = (body) => {
  const said = (events: unknown[]) => stream([...events, { provider: "Fake", choices: [{ delta: { content: "" }, finish_reason: "stop" }], usage }]);
  if ("response_format" in body) return said([{ choices: [{ delta: { content: '{"quotes":[{"quote":"a","citation":"[1]"}],' } }] }, { choices: [{ delta: { content: '"unanswered":[]}' } }] }]);
  const messages = body.messages as Array<{ role: string; content: string }>;
  if (!messages.some(({ role }) => role === "tool")) {
    return stream([
      { choices: [{ delta: { tool_calls: [{ index: 0, id: "a", function: { name: "search_knowledge", arguments: '{"que' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'ry":"leave"}' } }] } }] },
      { provider: "Fake", choices: [{ delta: {}, finish_reason: "tool_calls" }], usage },
    ]);
  }
  return said([{ choices: [{ delta: { content: cases.answers.find(({ question }) => question === messages[1].content)!.today[0].text } }] }]);
};
/** Texts that share words are close. `raised` lifts every similarity towards 1 and keeps their order, as another model's scale would. */
const byWords = (body: Body, raised = 0) => {
  const embedding = (text: string) => {
    const vector = Array<number>(1_023).fill(0);
    for (const word of new Set(text.toLowerCase().match(/[a-z0-9$]{3,}/g))) vector[[...word].reduce((total, letter) => (total * 31 + letter.charCodeAt(0)) % 1_023, 7)] += 1;
    const length = Math.hypot(...vector);
    return [...vector.map((value) => (value / length) * Math.sqrt(1 - raised)), Math.sqrt(raised)];
  };
  return json({ data: body.input!.map((text, index) => ({ index, embedding: embedding(text) })), usage });
};
const GOOD: Record<string, Answer> = { rerank: goodRerank, embeddings: goodEmbedding, conflicts: (body) => byWords(body), pictures: goodPicture, answers: goodAnswer, reserve: goodAnswer };

/** One step against the fake. `used` is what the key has spent before. */
async function play(step: string, { answer, used = 0, cap = 2, zdr, total, reason }: { answer?: Answer; used?: number; cap?: number; zdr?: unknown[]; total?: number; reason?: string } = {}) {
  const said: string[] = [];
  const saved: Record<string, string> = {};
  const requests: Array<{ url: string; headers: Record<string, string>; body: Body | null }> = [];
  const listed = zdr ?? STEPS[step]?.candidates.flatMap(({ id, endpoints, price }) =>
    endpoints.map((tag) => ({ model_id: id, tag, safety_retention: false, pricing: { prompt: String(price.input / 1e6), completion: String(price.output / 1e6) } })),
  );
  const isWhole = await runStep({
    step,
    capUsd: cap,
    totalUsd: total,
    reason,
    apiKey: KEY,
    say: (line) => said.push(line),
    save: (files) => Object.assign(saved, files),
    sleep: async () => {},
    fetch: (async (url: string, init: RequestInit) => {
      const body = init.body ? (JSON.parse(String(init.body)) as Body) : null;
      requests.push({ url, headers: init.headers as Record<string, string>, body });
      if (url.endsWith("/key")) return answer && step === "key" ? answer({} as Body, url) : json({ data: { usage: used, limit: 50, limit_remaining: 50 - used, label: `${KEY.slice(0, 12)}...` } });
      if (url.endsWith("/endpoints/zdr")) return json({ data: listed });
      return (answer ?? GOOD[step])(body!, url);
    }) as unknown as typeof fetch,
  });
  return { isWhole, said: said.join("\n"), saved, requests, paid: requests.filter(({ body }) => body !== null) };
}

/** Every request asks for the same promises, and names nobody. */
function asksForThePromises(step: string, paid: Awaited<ReturnType<typeof play>>["paid"]) {
  for (const { url, headers, body } of paid) {
    const endpoints = STEPS[step].candidates.filter(({ id }) => id === body!.model).map(({ endpoints: only }) => only);
    const provider = body!.provider as { only: string[]; zdr: boolean; data_collection: string };
    expect(endpoints).toContainEqual(provider.only);
    expect(provider).toMatchObject({ zdr: true, data_collection: "deny" });
    expect(Object.keys(headers).sort()).toEqual(["authorization", "content-type"]);
    expect(JSON.stringify(body) + url).not.toContain(KEY);
    expect(body).not.toHaveProperty("user");
  }
}

describe("a step against a faked OpenRouter", () => {
  it.each(Object.keys(STEPS).filter((step) => step !== "conflicts"))("%s: answers that are as good as can be meet every bar", async (step) => {
    const { isWhole, said, saved, paid } = await play(step);
    expect(isWhole, said).toBe(true);
    const rows = saved["summary.md"].split("\n").filter((line) => line.startsWith("| ") && !/^\| (?:---|Re-ranker|Embeddings|Reader|Provider|today)/.test(line));
    expect(rows.length).toBeGreaterThanOrEqual(step === "pictures" ? READERS.length : STEPS[step].candidates.length);
    // Another embedding model has to beat bge-m3, and here both read the same vectors.
    for (const row of rows) expect(row).toMatch(/\| (?:met|reference|missed: clear gain) \|$/);
    expect(JSON.parse(saved["results.json"])).not.toHaveLength(0);
    asksForThePromises(step, paid);
  }, 60_000);

  it("conflicts: finds the floor that keeps what bge-m3 keeps at 0.5, for the same work", async () => {
    // Raised by a third, a similarity of 0.25 becomes 0.5: the two floors pick the same pairs.
    const { isWhole, saved, paid } = await play("conflicts", { answer: (body) => byWords(body, body.model === "baai/bge-m3" ? 1 / 3 : 0) });
    expect(isWhole).toBe(true);
    const row = (floor: string) => saved["summary.md"].split("\n").find((line) => line.startsWith(`| ${floor} |`));
    expect(row("0.25")).toMatch(/\| met \|$/);
    expect(row("0.30")).toMatch(/\| missed: \d+ lost in Tuning/);
    expect(saved["summary.md"]).toContain("Floor to set: 0.20. The highest that meets the bar is 0.25.");
    expect(saved["results.json"]).not.toContain("embedding\"");
    asksForThePromises("conflicts", paid);
    // Cohere gets the passages the way the app indexes them.
    for (const { body } of paid) expect((body as Record<string, unknown>).input_type).toBe(body!.model === "baai/bge-m3" ? undefined : "search_document");
  }, 60_000);

  it("conflicts: turns down a floor that gives the answer model much more to read", async () => {
    const { saved } = await play("conflicts", { answer: (body) => byWords(body, body.model === "baai/bge-m3" ? 0 : 1 / 3) });
    expect(saved["summary.md"]).toMatch(/\| 0\.50 \|.*\| missed: too many pairs in Tuning, too many pairs in Brightwell \|/);
  }, 60_000);

  it("conflicts: is no result without every vector", async () => {
    const { isWhole, saved } = await play("conflicts", { answer: (body) => (body.model === "baai/bge-m3" ? byWords(body) : json({ error: { message: "down" } }, 502)) });
    expect(isWhole).toBe(false);
    expect(saved["summary.md"]).toContain("this isn't a result: not every passage has a vector from both models");
  });

  it("says which answers a person has to read before a provider counts, without printing them", async () => {
    const { saved } = await play("reserve", {
      answer: async (body, url) => {
        const text = await (await goodAnswer(body, url)).text();
        return new Response(text.replace("access ends automatically", "access never ends automatically"), { headers: { "content-type": "text/event-stream" } });
      },
    });
    expect(saved["summary.md"]).toMatch(/\| met, if 1 to read are right \|/);
    expect(saved["summary.md"]).toContain("particle-ai/us: b2001.");
    expect(saved["summary.md"]).not.toContain("never ends");
    expect(saved["results.json"]).toContain("never ends");
  }, 60_000);

  it("counts a model that fails against its bar and goes on with the others", async () => {
    const { isWhole, saved } = await play("rerank", { answer: (body, url) => (body.model === "cohere/rerank-5-pro" ? json({ error: { message: "down" } }, 502) : goodRerank(body, url)) });
    expect(isWhole).toBe(true);
    expect(saved["summary.md"]).toMatch(/cohere\/rerank-5-pro .* 90 \| missed: 30 cases without an answer/);
    expect(saved["summary.md"]).toMatch(/cohere\/rerank-5-fast .* \| met \|/);
  });
});

describe("the normal version of a provider", () => {
  it("is the only one a plain name can reach", async () => {
    const entry = (tag: string) => ({ model_id: ANSWER_MODEL, tag, safety_retention: false, pricing: { prompt: "0", completion: "0" } });
    const others = ["friendli/us", "friendli/spot", "friendli/fast"];
    const { paid } = await play("answers", { zdr: [...others, "friendli", "friendlier", "crusoe/fp8", "together/us"].map(entry) });
    const sent = new Map(paid.map(({ body }) => [(body!.provider as { only: string[] }).only.join(), body!]));
    expect(sent.get("friendli")).toMatchObject({ service_tier: "default", provider: { ignore: others } });
    expect(sent.get("crusoe/fp8")).toMatchObject({ service_tier: "default", provider: { ignore: [] } });
  }, 60_000);
  it("is told by its tier and by what it cost, with the lower price for what was cached", () => {
    const pricing = { prompt: "0.000001", completion: "0.000002", input_cache_read: "0.0000001" };
    const call = { tokens: { input: 1_000, cached: 500, output: 100, thinking: 0 }, tier: null, usd: 0.00075 };
    expect(isNormal(call, pricing)).toBe(true);
    expect(isNormal({ ...call, tier: "default" }, pricing)).toBe(true);
    for (const other of [{ tier: "priority" }, { usd: 0.000375 }, { usd: 0.0015 }, { usd: null }]) expect(isNormal({ ...call, ...other }, pricing)).toBe(false);
  });
  it("has its speed counted from the first token on, over all calls together", () => {
    const call = (ms: number, firstTokenMs: number | null, output: number) => ({ ms, value: { firstTokenMs }, tokens: { output } });
    expect(tokensPerSecond([call(3_000, 1_000, 500), call(1_500, 500, 100), call(9_000, null, 9)])).toBe(200);
    expect(tokensPerSecond([])).toBeNull();
  });
});

describe("the key", () => {
  it("is checked for free, and only what's left is printed", async () => {
    const { isWhole, said, saved, paid } = await play("key", { used: 1.5 });
    expect({ isWhole, said, saved, paid }).toEqual({ isWhole: true, said: "The key works. Limit: $50.00. Left: $48.50.", saved: {}, paid: [] });
  });
  it("stops the run when it's refused", async () => {
    const { isWhole, said } = await play("key", { answer: () => json({ error: { message: `No user for ${KEY}` } }, 401) });
    expect(isWhole).toBe(false);
    expect(said).toContain("KEY_REFUSED (HTTP 401)");
    expect(said).not.toContain(KEY);
  });

  const timeout = () => {
    throw Object.assign(new Error(`timed out: authorization: Bearer ${KEY}`), { name: "TimeoutError" });
  };
  it.each<[string, string, Answer]>([
    ["a refusal that repeats it", "KEY_REFUSED (HTTP 401)", () => json({ error: { message: `bad key ${KEY}` } }, 401)],
    ["no credits", "CREDITS_USED_UP (HTTP 402)", () => json({ error: { message: KEY } }, 402)],
    ["a provider's failure", "PROVIDER_FAILED (HTTP 502)", () => json({ error: { message: KEY } }, 502)],
    ["a timeout", "TIMEOUT", timeout],
    ["a reply that isn't JSON", "BROKEN_REPLY", () => new Response(`<html>${KEY}</html>`)],
    ["a good status with an error inside", "", () => json({ error: { code: 500, message: KEY } })],
    ["a reply of another shape", "BROKEN_REPLY", () => json({ results: KEY, choices: KEY, data: KEY })],
  ])("stays out of the log and the files, which only name our code: %s", async (_name, code, answer) => {
    for (const step of Object.keys(STEPS)) {
      const { said, saved } = await play(step, { answer });
      const shown = [said, ...Object.values(saved)].join("\n");
      expect(shown).toContain(code || (["answers", "reserve"].includes(step) ? "BROKEN_REPLY" : "PROVIDER_FAILED"));
      expect(holdsKey(shown, KEY)).toBe(false);
    }
  }, 60_000);

  it.each([
    ["in the clear", KEY],
    ["as base64, wherever it starts", Buffer.from(`ab${KEY}`).toString("base64")],
    ["or another key like it", ["sk", "or", "other"].join("-")],
  ])("in a model's reply means nothing is saved: %s", async (_name, leaked) => {
    const answer: Answer = (body, url) =>
      body.messages && !body.plugins ? json({ usage, choices: [{ finish_reason: "stop", message: { content: `the page says ${leaked}` } }] }) : goodPicture(body, url);
    const { isWhole, said, saved } = await play("pictures", { answer });
    expect({ isWhole, saved }).toEqual({ isWhole: false, saved: {} });
    expect(said).toContain("Nothing was saved");
    expect(said).not.toContain(leaked);
  }, 60_000);
});

describe("spending", () => {
  it("stops before a call could pass the cap, and keeps what was paid for", async () => {
    const { isWhole, said, saved, paid } = await play("rerank", { cap: 0.01 });
    expect(isWhole).toBe(false);
    expect(said).toContain("the cap of $0.01 is reached");
    expect(paid.length).toBeGreaterThan(0);
    expect(JSON.parse(saved["results.json"])).toHaveLength(paid.length);
  });
  it("books calls side by side at their worst price, and a failed one stays booked", () => {
    const meter = new Meter(1);
    const first = meter.book(0.6);
    expect(() => meter.book(0.6)).toThrow(Stopped);
    first(0.1);
    meter.book(0.6)(null);
    expect(meter.spentUsd).toBeCloseTo(0.7);
    expect(() => meter.book(0.3)(0.5)).toThrow(/more than its worst price/);
  });
  it.each([404, 400])("asks an endpoint that can't do the job (%i) once, for nothing, and goes on with the others", async (status) => {
    const isOut = (body: Body) => body.model === ANSWER_MODEL;
    const { isWhole, said, saved, paid } = await play("pictures", { cap: 0.6, answer: (body, url) => (isOut(body) ? json({ error: { message: "no" } }, status) : goodPicture(body, url)) });
    expect(isWhole, said).toBe(true);
    expect(paid.filter(({ body }) => isOut(body!))).toHaveLength(1);
    // The 6 others: 14 pages, twice.
    expect(paid).toHaveLength(6 * 28 + 1);
    expect(saved["summary.md"]).toMatch(/deepseek\/deepseek-v4\.1-flash-1214 .* missed: every page read/);
    expect(said).toContain(`Spent by this step: $${(6 * 28 * usage.cost).toFixed(4)}`);
  }, 60_000);
  it.each<[number, number, boolean]>([
    [400, 1, true],
    [404, 1, true],
    [429, 2, true],
    [408, 2, false],
    [502, 2, false],
  ])("HTTP %i means %i tries, and costs nothing: %s", async (status, tries, isFree) => {
    const meter = new Meter(1);
    let calls = 0;
    const refuse = async () => {
      calls += 1;
      return json({}, status);
    };
    const client = createClient({ apiKey: KEY, meter, fetch: refuse as typeof fetch, sleep: async () => {} });
    await expect(client.json({ candidate: STEPS.rerank.candidates[0], path: "/rerank", body: {} })).rejects.toMatchObject({ status });
    expect([calls, meter.spentUsd === 0]).toEqual([tries, isFree]);
  });
  it.each([
    ["the key has spent too much already", { used: 4, cap: 1.01 }, "could pass the $5.00 for all tests together"],
    ["more is allowed for all tests without a reason", { total: 6, reason: " " }, "needs a reason"],
    ["more is allowed for all tests than there can be", { total: 10.5, reason: "a second look" }, "at most $10.00"],
    ["the cap for all tests isn't a number", { total: Number.NaN }, "has to be above 0"],
    ["the cap isn't a number", { cap: Number.NaN }, "the cap has to be a number"],
    ["an endpoint left the no-retention list", { zdr: [] }, "isn't on the no-retention list"],
    [
      "an endpoint may keep requests for safety checks",
      { zdr: STEPS.rerank.candidates.flatMap(({ id, endpoints }) => endpoints.map((tag) => ({ model_id: id, tag, safety_retention: true, pricing: { prompt: "0", completion: "0" } }))) },
      "may keep requests for safety checks",
    ],
    [
      "a price went up",
      { zdr: STEPS.rerank.candidates.flatMap(({ id, endpoints }) => endpoints.map((tag) => ({ model_id: id, tag, safety_retention: false, pricing: { prompt: "1", completion: "0" } }))) },
      "costs more than the shortlist says",
    ],
  ])("asks nothing when %s", async (_name, options, why) => {
    const { isWhole, said, paid } = await play("rerank", options);
    expect({ isWhole, paid }).toEqual({ isWhole: false, paid: [] });
    expect(said).toContain(why);
  });
  it("goes past $5 for all tests together only with a reason, which the report repeats", async () => {
    const { isWhole, said } = await play("rerank", { used: 4.5, cap: 1, total: 6, reason: "a second look at the floor" });
    expect(isWhole).toBe(true);
    expect(said).toContain("of $6.00 for all tests, raised because: a second look at the floor.");
  });
  it("prices a picture and the plugin's page above what they can cost", () => {
    const body = { messages: [{ content: [{ type: "image_url", image_url: { url: "x".repeat(1e6) } }] }], max_tokens: 1_000 };
    const usd = worstUsd({ price: { input: 1, output: 2 } }, body);
    expect(usd).toBeGreaterThan(0.008);
    expect(usd).toBeLessThan(0.01);
  });
});

describe("a streamed reply", () => {
  const candidate = STEPS.answers.candidates[0];
  const chat = (response: () => Response) => createClient({ apiKey: KEY, meter: new Meter(1), fetch: (async () => response()) as typeof fetch, sleep: async () => {} }).chat({ candidate, body: { max_tokens: 10 } });
  const text = { choices: [{ delta: { content: "Grüße" } }] };
  it.each([1, 2, 1_000])("is read the same in pieces of %i bytes, a tool call split over events included", async (size) => {
    const reply = await chat(() => stream([text, { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: "a", arguments: "{" } }] } }] }, { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: "}" } }] }, finish_reason: "tool_calls" }], usage }], { size }));
    expect(reply).toMatchObject({ usd: usage.cost, value: { text: "Grüße", finish: "tool_calls", toolCalls: [{ name: "a", args: "{}" }] } });
  });
  it.each([
    ["it stops without its end", () => stream([text], { done: false }), "BROKEN_REPLY"],
    ["the provider fails in the middle", () => stream([text, { error: { code: 502 }, choices: [{ finish_reason: "error" }] }]), "PROVIDER_FAILED"],
  ])("fails when %s", async (_name, response, code) => {
    await expect(chat(response)).rejects.toMatchObject({ code });
  });
});

describe("the scores", () => {
  const scored = (id: string, kind: Scored["test"]["kind"], scores: Record<string, number>): Scored => ({
    test: { id, kind, language: "en", query: id, passages: Object.keys(scores), right: kind === "not covered" ? [] : ["right"], today: null },
    scores,
  });
  it("put the floor as high as it goes without losing more right passages than today", () => {
    const items = [scored("a", "covered", { other: 0.9, right: 0.8 }), scored("b", "covered", { right: 0.1, other: 0 }), scored("c", "not covered", { x: 0.3 }), scored("d", "not covered", { x: 0.05 })];
    expect(items.slice(0, 2).map(rankOfRight)).toEqual([2, 1]);
    expect(atFloor(items, pickFloor(items, 2))).toEqual({ kept: 2, empty: 1 });
    expect(atFloor(items, pickFloor(items, 1))).toEqual({ kept: 1, empty: 2 });
  });

  const page: Picture = {
    name: "p", file: "", made: true, kind: "", lines: ["Amount: EUR 4.860,50", "Anna Bell", "Time out:"], links: [["Anna Bell", "Cy Dorn"]],
    rows: [["Item", "May", "Jun"], ["Desk", "", "24"]], blanks: ["Time out"], boxes: [],
  };
  const good = "Amount: EUR 4.860,50\nTime out:\n\n| Item | May | Jun |\n|---|---|---|\n| Desk |  | 24 |\n\nAnna Bell reports to Cy Dorn";
  it.each<[string, string, Partial<ReturnType<typeof scoreReading>>]>([
    ["a perfect one", good, { parts: 4, partsOf: 4, cells: 6, cellsOf: 6, links: 1, wrongLinks: 0, inventedFigures: [], inventedWords: [] }],
    ["label and value in two cells", good.replace("Amount: EUR 4.860,50", "| Amount | EUR 4.860,50 |"), { parts: 4, inventedFigures: [] }],
    ["a figure written another way", good.replace("4.860,50", "4,860.50"), { parts: 3, inventedFigures: ["4,860.50"] }],
    ["an empty cell filled in", good.replace("|  | 24", "| 24 | 24"), { cells: 5 }],
    ["a cell in the wrong column", good.replace("|  | 24 ", "| 24 |  "), { cells: 4 }],
    ["an empty field filled in", good.replace("Time out:", "Time out: 17:45 Smith"), { inventedFigures: ["17:45"], inventedWords: ["smith"] }],
    ["the line turned round", good.replace("Anna Bell reports to Cy Dorn", "Cy Dorn reports to Anna Bell"), { links: 0, wrongLinks: 1 }],
  ])("read a picture: %s", (_name, text, expected) => {
    expect(scoreReading(page, text)).toMatchObject(expected);
  });

  const pictureOf = (name: string) => cases.pictures.find((picture) => picture.name === name)!;
  it.each(cases.pictures.map(({ name }) => name))("find nothing wrong or invented in a faithful reading: %s", (name) => {
    const score = scoreReading(pictureOf(name), perfectReading(pictureOf(name)));
    expect(score).toMatchObject({ parts: score.partsOf, cells: score.cellsOf, links: score.linksOf, fields: score.fieldsOf, wrongLinks: 0, wrongFields: 0, inventedFigures: [], inventedWords: [] });
  });
  it("go by what Brightwell's pages print, and not by another text of theirs", () => {
    expect(pictureOf("closure-calendar").lines[0]).toBe("peopledesk.brightwell.example/calendar/closures-2027");
    for (const name of ["lease-1", "lease-2"]) expect(scoreReading(pictureOf(name), `Toronto Office Lease Summary\n${perfectReading(pictureOf(name))}`).inventedWords).toEqual(["summary"]);
  });

  const form = (blanks: string, boxes: string) =>
    `Form F-220 Visitor Registration\n\nVisitor name: Ines Carvalho\nCompany: Alder Components\nHost: Wei Chen\nDate of visit: 2027-01-21\n${blanks}\n\n${boxes}`;
  const EMPTY = "Vehicle registration:\nBadge number:\nTime out:\nHost signature:";
  const BOXES = "☑ NDA signed ☐ Safety briefing ☑ Escort needed";
  it.each([
    ["marks before the labels", EMPTY, BOXES, 7, 0],
    ["a Markdown list", EMPTY, "- [x] NDA signed\n- [ ] Safety briefing\n- [X] Escort needed", 7, 0],
    ["states in words", "Vehicle registration: ________\nBadge number: (blank)\nTime out: [empty]\nHost signature: not signed", "NDA signed (checked), Safety briefing (unchecked), Escort needed (checked)", 7, 0],
    ["a table", "| Vehicle registration | |\n| Badge number | |\n| Time out | - |\n| Host signature | N/A |", "| NDA signed | Yes |\n| Safety briefing | No |\n| Escort needed | Yes |", 7, 0],
    ["all blanks on one line", "Vehicle registration: Badge number: Time out: Host signature:", BOXES, 7, 0],
    ["marks on their own lines", EMPTY, "☑\nNDA signed\n\n☐\nSafety briefing\n\n☑\nEscort needed", 7, 0],
    ["no states given", EMPTY, "NDA signed\nSafety briefing\nEscort needed", 4, 0],
    ["an empty box read as ticked and a ticked one as empty", EMPTY, "NDA signed: no\nSafety briefing: yes (checked)\nEscort needed: yes", 5, 2],
    ["a signature made of the page's own words", EMPTY.replace("Host signature:", "Host signature: Wei Chen (signed)"), BOXES, 6, 1],
    ["the same below its label", EMPTY.replace("Host signature:", "**Host signature:**\nWei Chen"), BOXES, 6, 1],
    ["a time filled in", EMPTY.replace("Time out:", "Time out: 2027-01-21"), BOXES, 6, 1],
  ])("read a form's boxes and blank fields: %s", (_name, blanks, boxes, fields, wrongFields) => {
    expect(scoreReading(pictureOf("half-empty-form"), form(blanks, boxes))).toMatchObject({ fields, fieldsOf: 7, wrongFields });
  });

  it.each([
    ["german-letter", "19 %", "19%"],
    ["german-letter", "750 €", "750€"],
    ["handwritten-note", "x4", "×4"],
    ["handwritten-note", "x4", "x 4"],
    ["faded-fax", "1.5x", "1.5 ×"],
    ["lease-2", "three months", "3 months"],
    ["stamped-invoice", "$42.50", "$ 42.50"],
  ])("take what means the same in a picture: %s, %s as %s", (name, from, to) => {
    const reading = perfectReading(pictureOf(name));
    expect(reading).toContain(from);
    const score = scoreReading(pictureOf(name), reading.replaceAll(from, to));
    expect(score).toMatchObject({ parts: score.partsOf, cells: score.cellsOf, inventedFigures: [], inventedWords: [] });
  });
  it("still tell another figure", () => {
    expect(scoreReading(pictureOf("handwritten-note"), perfectReading(pictureOf("handwritten-note")).replace("x4", "x5")).inventedFigures).toEqual(["x5"]);
  });
  it.each([
    ["4 weeks", "Four weeks"],
    ["4 weeks", "a four-week plan"],
    ["$3,000", "3,000 dollars"],
    ["$3,000", "USD 3,000"],
    ["CA$90", "90 Canadian dollars"],
    ["€80", "80 €"],
    ["10%", "ten per cent"],
    ["24 hours", "twenty-four hours"],
  ])("take an answer's fact in other words: %s as %s", (fact, said) => {
    expect(sameMeaning(said)).toContain(sameMeaning(fact));
  });
  it("don't take another amount for the fact", () => {
    expect(sameMeaning("Floor 14 €320, $260 €80")).toBe("Floor 14 €320, $260 €80");
    const test = cases.answers.find(({ id }) => id === "b2007")!;
    const isRight = (bonus: string) => scoreAnswer(test, `The bonus is ${bonus}. [1]\n\nUp to 600 dollars rolls over. [5]`).right;
    expect(["3,000 dollars", "€3,000", "13,000 dollars", "CAD 3,000"].map(isRight)).toEqual([true, false, false, false]);
  });
  it("show a denied or added claim to a person, which looking for the facts can't", () => {
    const test = cases.answers.find(({ id }) => id === "b2001")!;
    const [denied, added] = ["Break-glass access does not end automatically after 8 hours.", "Anna approves it within 3 minutes."];
    const [, ...rest] = test.today[0].text.split("\n\n");
    expect(scoreAnswer(test, [`${denied} [1] ${added}`, ...rest].join("\n\n"))).toEqual({ right: true, toRead: [denied, added] });
    const table = cases.answers.find(({ id }) => id === "cq002")!;
    expect(toRead(table, table.today[0].text.replace("F-110, 2 quotes", "F-110, 12 quotes"))).toEqual(["F-110, 12 quotes"]);
    expect(cases.answers.flatMap((item) => item.today.flatMap(({ text }) => toRead(item, text)))).toEqual([]);
  });
  it("hold an answer's time against today's uncached ones, one and a half times their middle", () => {
    const times = [...uncachedToday(cases.answers).values()].sort((left, right) => left - right);
    expect(times).toHaveLength(11);
    expect(BARS.answers.uncachedP50Ms).toBe(Math.floor((times[5] * 1.5) / 100) * 100);
  });

  it("fail the same stored answers as the run they come from did, sums included", () => {
    const wrong = [0, 1].map((run) => cases.answers.filter((test) => !scoreAnswer(test, test.today[run].text).right).map(({ id }) => id));
    expect(wrong).toEqual([["bs014", "bs015"], ["bs014", "bs015", "cq001"]]);
  });
  it("take a refusal only where nothing answers, and only alone", () => {
    const refusal = cases.answers.find(({ refuses }) => refuses)!;
    expect(scoreAnswer(refusal, refusal.today[0].text).right).toBe(true);
    expect(scoreAnswer(refusal, `The policy says 5 days. [1]\n\n${refusal.today[0].text}`).right).toBe(false);
  });
  it("only take a tool call and a JSON object the app could use", () => {
    expect(searchedFor({ name: "search_knowledge", args: '{"query":"leave"}' })).toBe("leave");
    for (const args of ["", "{", "null", '{"query":""}']) expect(searchedFor({ name: "search_knowledge", args })).toBeNull();
    expect(isQuotesObject('```json\n{"quotes":[],"unanswered":[]}\n```')).toBe(true);
    for (const text of ["", "null", "{}", 'Here: {"quotes":[]}', '{"quotes":[{"quote":"a"}],"unanswered":[]}']) expect(isQuotesObject(text)).toBe(false);
  });
});

it("wraps a picture in a PDF that shows the same picture", async () => {
  for (const [file, width, height] of [["lease-1.png", 850, 1100], ["stamped-invoice.jpg", 1240, 1000]] as const) {
    const pdf = await getDocumentProxy(new Uint8Array(pictureAsPdf(readFileSync(path.join(__dirname, "pictures", file)))));
    const [image] = await extractImages(pdf, 1);
    expect([pdf.numPages, image.width, image.height]).toEqual([1, width, height]);
  }
});

describe("the known contradictions", () => {
  const sets = loadConflictSets();
  it("are the tuning set's 24 and the 8 of Brightwell that weren't read as wrong, all in the passages", () => {
    expect(sets.map(({ chunks, known }) => [chunks.length, known.length])).toEqual([[238, 24], [988, 8]]);
    for (const { chunks, known } of sets) {
      const ids = new Set(chunks.map(({ chunkId }) => chunkId));
      for (const { chunks: holding } of known) {
        expect(holding.size).toBeGreaterThan(0);
        for (const key of holding) for (const id of key.split("|")) expect(ids).toContain(id);
      }
    }
    expect([...sets[1].known.at(-1)!.chunks][0]).toContain("bw_support_support_sla_policy");
  });
  it("are lost below the floor or past the 4th neighbour, and a passage's own document doesn't count", () => {
    const at = (angle: number) => [Math.cos(angle), Math.sin(angle)];
    const chunks = [0, 0.01, 0.5, 1, 1.05, 1.1, 1.15, 1.2].map((angle, index) => ({ chunkId: `c${index}`, documentId: index < 2 ? "d0" : `d${index}`, content: "", angle }));
    const known = [["c0", "c2"], ["c0", "c7"]].map((pair) => ({ id: pair[1], reading: "", chunks: new Set([pair.join("|")]) }));
    const { places, floors } = measure({ name: "", chunks, known }, chunks.map(({ angle }) => at(angle)));
    expect(places.map(({ id, rank }) => [id, rank])).toEqual([["c2", 1], ["c7", 6]]);
    expect(places[0].similarity).toBeCloseTo(Math.cos(0.5));
    expect(floors.every(({ kept }) => kept.join() === "c2")).toBe(true);
    expect(floors[0].pairs).toBeGreaterThan(floors.at(-1)!.pairs);
  });
});

it("asks the locked questions only when the words are typed", async () => {
  const { isWhole, said, paid } = await play("stack-locked", { zdr: [] });
  expect({ isWhole, paid }).toEqual({ isWhole: false, paid: [] });
  expect(said).toContain(LOCKED_WORDS);
});

it.each([["2", "this step runs once"], [undefined, "this step runs once"], ["1", "the locked step started"]])("starts the locked step only on a run's first attempt: %s", async (attempt, why) => {
  const said: string[] = [];
  const locked = { ...STACK_STEPS["stack-locked"], candidates: [], run: async () => ({ lines: ["the locked step started"], stopped: null }) };
  await runStep({
    step: "stack-locked", steps: { "stack-locked": locked }, confirmation: "ask the locked 120 once", attempt, capUsd: 0.1, apiKey: KEY,
    say: (line) => said.push(line), save: () => {}, sleep: async () => {},
    fetch: (async (url: string) => json({ data: url.endsWith("/key") ? { usage: 0 } : [] })) as unknown as typeof fetch,
  });
  expect(said.join("\n").includes("the locked step started")).toBe(attempt === "1");
  expect(said.join("\n")).toContain(why);
});

describe("the workflow", () => {
  const workflow = readFileSync(path.join(__dirname, "../../.github/workflows/model-evals.yml"), "utf8").replace(/^\s*#.*\n/gm, "");
  it("starts only by hand and only from main, and may only read the code", () => {
    expect(/^on:\n((?: .*\n)+)/m.exec(workflow)![1].match(/^ {2}\w+/gm)).toEqual(["  workflow_dispatch"]);
    expect(workflow).toContain("if: github.ref == 'refs/heads/main' && github.repository == 'wasimjalali/useful-brain'");
    expect(workflow.match(/^ *permissions:.*\n(?: +.*\n)+/gm)).toEqual(["permissions:\n  contents: read\n  actions: read # to fetch the answers of a locked run that stopped\n"]);
  });
  it("gives the key to the two steps that ask OpenRouter and to nothing else", () => {
    const steps = workflow.split(/^ {6}- /m);
    const withKey = steps.filter((step) => step.includes("secrets."));
    expect(withKey.map((step) => /run: (.*)/.exec(step)![1])).toEqual(["node_modules/.bin/jiti evals/openrouter/run.ts key", 'node_modules/.bin/jiti evals/openrouter/run.ts "$STEP" "$CAP" "$TOTAL" "$REASON" "$CONFIRM"']);
    expect(workflow.match(/secrets\.\w+/g)).toEqual(["secrets.OPENROUTER_EVAL_KEY", "secrets.OPENROUTER_EVAL_KEY"]);
    expect(steps[0]).not.toContain("env:");
    expect(workflow).not.toMatch(/set -x|printenv|^\s+env$/m);
  });
  it("gives GitHub's own token only to the step that fetches a stopped locked run, which takes only this workflow's on main", () => {
    const steps = workflow.split(/^ {6}- /m).filter((step) => step.includes("github.token"));
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatch(/^name: Fetch the run to continue\n\s+if: inputs\.step == 'stack-locked' && /);
    expect(steps[0]).toContain('[ "$from" = ".github/workflows/model-evals.yml main workflow_dispatch" ] || ');
    expect(steps[0].split("run: |")[1]).not.toContain("${{");
  });
  it("offers every step there is, and says what the locked one wants typed", () => {
    expect(/options: \[(.*)\]/.exec(workflow)![1].split(", ").sort()).toEqual(["key", ...Object.keys(STEPS), ...Object.keys(STACK_STEPS)].sort());
    expect(workflow).toContain(`Type ${LOCKED_WORDS}`);
    for (const words of ["ask the locked 120 once", "continue the locked run 53065430018"]) expect(words).toMatch(LOCKED_CONFIRMATION);
    for (const words of ["", "yes", "continue the locked run", "continue the locked run ../1", "ask the locked 120 once more"]) expect(words).not.toMatch(LOCKED_CONFIRMATION);
  });
  it("pins every action to a commit and puts no input into a script", () => {
    for (const use of workflow.match(/uses: .*/g)!) expect(use).toMatch(/@[0-9a-f]{40} # v/);
    for (const run of workflow.match(/run: .*/g)!) expect(run).not.toContain("${{");
  });
});
