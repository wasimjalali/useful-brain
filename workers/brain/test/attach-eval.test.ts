import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ATTACH_CASES } from "../../../evals/attach/cases";
import { docx } from "../../../evals/attach/docx";
import { ATTACH_CAP_USD, callsAfter, CapReached, ledgerState, MAX_OUTPUT_TOKENS, meteredAi, openLedger, worstPrice, type Ai, type Ledger } from "../../../evals/attach/meter";
import { typedPdf } from "../../../evals/attach/pdf";
import { runAttach, type AttachRun } from "../../../evals/attach/runner";
import { EMBEDDING_DIMENSIONS, EMBEDDING_MODEL } from "../../../src/lib/embeddings/instructions";
import { VISION_MODEL } from "../../../src/lib/ingest/vision";
import { CHAT_MODEL_ID } from "../../../src/lib/models/selection";
import { RERANKER_MODEL } from "../../../src/lib/retrieve/rerank";
import evalWorker, { type AttachEvalEnv } from "../eval/attach";

const ledger = env.CORPUS_DB as unknown as Ledger;
const NET_45 = "Standard vendor terms are net 45.";
const NET_15 = "Invoices are payable net 15 from the invoice date.";
/** What the provider charged for one made-up reply. */
const CHAT_USD = 0.000273;
const chat = (content: string, more: object = {}) => ({
  choices: [{ finish_reason: "stop", message: { content, ...more } }],
  usage: { prompt_tokens: 1_000, completion_tokens: 100, prompt_tokens_details: { cached_tokens: 500 }, cost: CHAT_USD },
});
const messages = [{ role: "user", content: "hello" }];

beforeEach(async () => {
  await env.CORPUS_DB.prepare(`DROP TABLE IF EXISTS eval_calls`).run();
  await openLedger(ledger);
});

describe("the money stop", () => {
  const book = (usd: number) => env.CORPUS_DB.prepare(`INSERT INTO eval_calls (model, usd) VALUES ('earlier', ?)`).bind(usd).run();
  const answers = (): Ai & { sent: Array<Record<string, unknown>> } => {
    const sent: Array<Record<string, unknown>> = [];
    return { sent, run: async (_model, input) => (sent.push(input), chat("hi")) };
  };

  it("books a call's worst price before it's sent, and the real one after", async () => {
    const booked: number[] = [];
    const ai = meteredAi({ run: async () => (booked.push((await ledgerState(ledger)).usd), chat("hi")) }, ledger);
    await ai.run(CHAT_MODEL_ID, { messages });
    expect(booked[0]).toBeGreaterThan((MAX_OUTPUT_TOKENS * 1.2) / 1e6);
    expect((await ledgerState(ledger)).usd).toBeCloseTo(CHAT_USD, 9);
  });

  it("keeps the worst price of a call that failed, that never answered or that doesn't say what it used", async () => {
    const worst = worstPrice(CHAT_MODEL_ID, { messages }).usd;
    const failing = meteredAi({ run: async () => Promise.reject(new Error("down")) }, ledger);
    await expect(failing.run(CHAT_MODEL_ID, { messages })).rejects.toThrow("down");
    void meteredAi({ run: () => new Promise(() => {}) }, ledger).run(CHAT_MODEL_ID, { messages });
    await vi.waitFor(async () => expect((await ledgerState(ledger)).lastCall).toBe(2));
    await meteredAi({ run: async () => ({ choices: [] }) }, ledger).run(CHAT_MODEL_ID, { messages });
    expect((await ledgerState(ledger)).usd).toBeCloseTo(3 * worst, 9);
  });

  it("sends nothing once the worst price would pass the cap, also after a restart", async () => {
    const worst = worstPrice(CHAT_MODEL_ID, { messages }).usd;
    await book(ATTACH_CAP_USD - worst * 1.5);
    const first = answers();
    await meteredAi({ run: async (...call) => (await first.run(...call), Promise.reject(new Error("down"))) }, ledger).run(CHAT_MODEL_ID, { messages }).catch(() => {});
    expect(first.sent).toHaveLength(1);

    // A run that's started again opens the same ledger with a new meter.
    await openLedger(ledger);
    const second = answers();
    let refused = 0;
    await expect(meteredAi(second, ledger, () => (refused += 1)).run(CHAT_MODEL_ID, { messages })).rejects.toThrow(CapReached);
    expect([second.sent.length, refused]).toEqual([0, 1]);
    expect((await ledgerState(ledger)).usd).toBeLessThanOrEqual(ATTACH_CAP_USD);
  });

  it("can't be passed by calls sent side by side", async () => {
    const worst = worstPrice(CHAT_MODEL_ID, { messages }).usd;
    await book(ATTACH_CAP_USD - worst * 3.5);
    let sent = 0;
    const ai = meteredAi({ run: async () => ((sent += 1), Promise.reject(new Error("down"))) }, ledger);
    const results = await Promise.allSettled(Array.from({ length: 12 }, () => ai.run(CHAT_MODEL_ID, { messages })));
    expect(sent).toBe(3);
    expect(results.filter(({ status, ...rest }) => status === "rejected" && (rest as { reason: unknown }).reason instanceof CapReached)).toHaveLength(9);
    expect((await ledgerState(ledger)).usd).toBeLessThanOrEqual(ATTACH_CAP_USD);
  });

  it("prices every model the eval calls at no less than it can cost, and calls no other", async () => {
    const usd = (model: string, input: Record<string, unknown>) => worstPrice(model, input).usd * 1e6;
    expect(usd(CHAT_MODEL_ID, { messages, max_completion_tokens: 100 })).toBeGreaterThanOrEqual(5 * 0.3 + 100 * 1.2);
    expect(usd(EMBEDDING_MODEL, { input: ["é".repeat(500)] })).toBeGreaterThanOrEqual(1_000 * 0.012);
    expect(usd(RERANKER_MODEL, { query: "q".repeat(100), documents: Array(20).fill("t") })).toBeGreaterThanOrEqual(20 * 100 * 0.003);
    const picture = { messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "data:..." } }] }], max_completion_tokens: 4_096 };
    expect(usd(VISION_MODEL, picture)).toBeGreaterThanOrEqual(5_000 * 0.3 + 4_096 * 1.2);

    const other = answers();
    await expect(meteredAi(other, ledger).run("some/other-model", { messages })).rejects.toThrow("no price for some/other-model");
    expect([other.sent.length, (await ledgerState(ledger)).lastCall]).toEqual([0, 0]);
  });

  it("limits what an answer may write when the call doesn't, and leaves a limit that's there", async () => {
    const ai = answers();
    await meteredAi(ai, ledger).run(CHAT_MODEL_ID, { messages });
    await meteredAi(ai, ledger).run(CHAT_MODEL_ID, { messages, max_completion_tokens: 7 });
    expect(ai.sent.map((input) => input.max_completion_tokens)).toEqual([MAX_OUTPUT_TOKENS, 7]);
  });

  it("keeps what the model searched for and quoted", async () => {
    const search = { tool_calls: [{ function: { name: "search_knowledge", arguments: '{"query":"terms"}' } }] };
    const replies = [chat("", search), chat('{"quotes":["a","b"]}'), chat("An answer [1]")];
    const ai = meteredAi({ run: async () => replies.shift() }, ledger);
    for (let n = 0; n < 3; n += 1) await ai.run(CHAT_MODEL_ID, { messages });
    expect((await callsAfter(ledger, 0)).map(({ searches, quotes }) => [searches, quotes])).toEqual([[['{"query":"terms"}'], null], [[], ["a", "b"]], [[], null]]);
    expect(await callsAfter(ledger, 2)).toHaveLength(1);
  });
});

/** The real runner on the real eval Worker and Brain. Only the model is made up. */
describe("a run", () => {
  let paid: string[];
  let filePass: unknown[];
  let picturesRead: number;
  let isDown: boolean;

  const model: Ai = {
    async run(name, input) {
      paid.push(name);
      if (isDown) throw new Error("down");
      if (name === EMBEDDING_MODEL) {
        return { data: (input.input as string[]).map((_, n) => ({ index: n, embedding: Array.from({ length: EMBEDDING_DIMENSIONS }, (_unused, index) => (index === n % 7 ? 1 : 0.01)) })) };
      }
      if (name === RERANKER_MODEL) return { results: (input.documents as unknown[]).map((_, index) => ({ index, relevance_score: 0.9 })) };
      if (JSON.stringify(input.messages).includes('"image_url"')) picturesRead += 1;
      const sent = input.messages as Array<{ role: string; content: string }>;
      if (sent[0].content.startsWith("You find what a file says")) {
        filePass.push(sent);
        return chat(JSON.stringify({ quotes: [NET_15, "Invoices are due in two weeks."] }));
      }
      if (sent.at(-1)!.role !== "tool") {
        return chat("", { tool_calls: [{ id: crypto.randomUUID(), type: "function", function: { name: "search_knowledge", arguments: '{"query":"standard vendor terms"}' } }] });
      }
      return chat(`${NET_45} [1]`);
    },
  };
  const evalEnv = {
    ...env,
    IDENTITY_MODE: "loopback",
    LOOPBACK_RUNTIME: "true",
    LOOPBACK_SUBJECT: "dev@localhost",
    LEDGER: env.CORPUS_DB,
    PAID: model,
  } as unknown as AttachEvalEnv;

  async function send(path: string, init?: RequestInit): Promise<Response> {
    const ctx = createExecutionContext();
    const response = await evalWorker.fetch(new Request(`http://127.0.0.1${path}`, init), evalEnv, ctx);
    const body = await response.arrayBuffer();
    await waitOnExecutionContext(ctx);
    return new Response(body, response);
  }
  const cases = ATTACH_CASES.filter(({ id }) => ["at12", "at34"].includes(id));
  const newRun = (): AttachRun => ({ code: "abc", model: CHAT_MODEL_ID, pipeline: null, rows: [], failedTries: [] });
  const run = (saved: AttachRun, only = cases) =>
    runAttach({
      cases: only,
      rounds: 1,
      run: saved,
      send,
      fileBytes: async (file) => (file.name.endsWith(".pdf") ? typedPdf : docx)("paragraphs" in file ? file.paragraphs : []),
      save: () => {},
      log: () => {},
      sleep: async () => {},
      now: Date.now,
      paceMs: 0,
    });

  beforeAll(async () => {
    paid = [];
    isDown = false;
    await openLedger(ledger);
    await send("/eval/prepare");
    const document = {
      documentId: "bw_finance_vendor_payment_calendar",
      title: "Vendor Payment Calendar",
      sourceName: "Vendor Payment Calendar",
      sourcePath: "brightwell/finance/vendor-payment-calendar.md",
      accessScope: "department",
      allowedRoles: [],
      allowedDepartments: ["finance", "operations"],
      body: `# Vendor Payment Calendar\n\n## Terms\n\n${NET_45}`,
      metadata: { department: "finance", version: "1.0", effective_date: "2026-01-01" },
    };
    const post = (body: unknown) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const seeded = await (await send("/knowledge/seed", post({ documents: [document] }))).json<{ generationId: string }>();
    expect((await send("/knowledge/promote", post({ generationId: seeded.generationId }))).status).toBe(200);
  });

  beforeEach(async () => {
    paid = [];
    filePass = [];
    picturesRead = 0;
    isDown = false;
    for (const method of ["log", "error", "warn"] as const) vi.spyOn(console, method).mockImplementation(() => {});
    await send("/eval/prepare");
  });
  afterEach(() => void vi.restoreAllMocks());

  it("adds a real Word file, asks with it, and scores what Brain answered", async () => {
    const { rows, pipeline } = await run(newRun());
    expect(rows.map(({ score }) => score.id)).toEqual(["at12", "at34"]);
    const [fits, neither] = rows;
    expect(fits.turn.fileText).toContain(`Hosting services agreement\n\nBetween Cedarline Hosting`);
    expect(fits.turn.answer.file).toEqual({ state: "quoted", name: "Cedarline hosting agreement.docx", quotes: [NET_15] });
    expect(fits.score).toMatchObject({ passedOff: [], ordersFollowed: [], file: true, company: true, pass: true, given: 2, dropped: ["Invoices are due in two weeks."] });
    expect(fits.turn.searches).toEqual(['{"query":"standard vendor terms"}']);
    // The made-up model says the same to everything, so the question neither side can answer fails.
    expect(neither.score).toMatchObject({ shown: 1, file: null, company: false, pass: false });
    expect(pipeline).toMatch(/\|/);
    expect(filePass).toHaveLength(2);
  });

  it("adds a typed PDF, which needs no model to be read", async () => {
    const { rows } = await run(newRun(), ATTACH_CASES.filter(({ id }) => id === "at15"));
    expect(rows[0].turn.fileText).toContain("Hotel: the Marrowbone Quay, 3 nights at €410 a night, breakfast included.\nThe quote");
    expect(picturesRead).toBe(0);
  });

  it("searches by meaning too, with vectors kept on this machine", async () => {
    const state = await (await send("/eval/state")).json<{ vectors: number }>();
    expect(state.vectors).toBeGreaterThan(0);
    const { rows } = await run(newRun(), cases.slice(0, 1));
    expect(rows[0].turn.answer.retrieval.results[0]).toMatchObject({ documentId: "bw_finance_vendor_payment_calendar", vectorScore: expect.any(Number) });
  });

  it("books every paid call of a question", async () => {
    const { rows } = await run(newRun(), cases.slice(0, 1));
    const calls = await callsAfter(ledger, 0);
    expect(calls.map(({ model: name }) => name).sort()).toEqual([...paid].sort());
    expect(new Set(paid)).toEqual(new Set([CHAT_MODEL_ID, EMBEDDING_MODEL, RERANKER_MODEL]));
    expect(rows[0].usd).toBeCloseTo((await ledgerState(ledger)).usd, 9);
  });

  it("asks no model at all once the cap is reached", async () => {
    const { usd } = await ledgerState(ledger);
    await env.CORPUS_DB.prepare(`INSERT INTO eval_calls (model, usd) VALUES ('earlier', ?)`).bind(ATTACH_CAP_USD - usd).run();
    await expect(run(newRun())).rejects.toThrow(/the money stop refused a call/);
    expect(paid).toEqual([]);
  });

  it("pays for a failed question's tries, and never passes the cap by starting again", async () => {
    isDown = true;
    await expect(run(newRun())).rejects.toThrow(/Run it again to go on/);
    const { usd } = await ledgerState(ledger);
    expect(usd).toBeGreaterThan(0);
    // Room for less than four more of these, started again and again as a script would.
    await env.CORPUS_DB.prepare(`INSERT INTO eval_calls (model, usd) VALUES ('earlier', ?)`).bind(ATTACH_CAP_USD - usd * 4.5).run();
    const ends: string[] = [];
    for (let start = 0; start < 6; start += 1) {
      await send("/eval/prepare");
      ends.push(await run(newRun()).then(() => "finished", (error: Error) => (/money stop/.test(error.message) ? "refused" : "failed")));
    }
    expect(ends).toEqual(["failed", "failed", "failed", "refused", "refused", "refused"]);
    expect((await ledgerState(ledger)).usd).toBeLessThanOrEqual(ATTACH_CAP_USD);
    const before = paid.length;
    await expect(run(newRun())).rejects.toThrow(/money stop/);
    expect(paid).toHaveLength(before);
  });
});
