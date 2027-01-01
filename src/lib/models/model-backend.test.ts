import { describe, expect, it, vi } from "vitest";

import { MODELS } from "./models";
import { ModelConfigError, modelRunner } from "./model-backend";
import { createWorkersAiRunner } from "./workers-ai-switch";

const KEY = "made-up-key-for-this-test";
const ai = { run: vi.fn() };

describe("modelRunner", () => {
  it("needs the key everywhere but on the demo and a developer's machine, and names it", () => {
    for (const RUNTIME_ENV of ["staging", "production", undefined]) {
      expect(() => modelRunner({ RUNTIME_ENV })).toThrow(ModelConfigError);
      expect(() => modelRunner({ RUNTIME_ENV, OPENROUTER_API_KEY: "  " })).toThrow("OPENROUTER_API_KEY is missing");
      expect(modelRunner({ RUNTIME_ENV, OPENROUTER_API_KEY: KEY })).toBeDefined();
    }
    expect(modelRunner({ RUNTIME_ENV: "development" })).toBeUndefined();
    expect(modelRunner({ RUNTIME_ENV: "development", OPENROUTER_API_KEY: KEY })).toBeDefined();
  });

  it("gives the demo no model, whatever it's handed", () => {
    expect(modelRunner({ DEMO_MODE: "true", RUNTIME_ENV: "staging", OPENROUTER_API_KEY: KEY, MODELS: ai })).toBeUndefined();
  });

  it("goes back to Workers AI only when told to, and never by itself", () => {
    expect(() => modelRunner({ RUNTIME_ENV: "staging", AI: ai })).toThrow("OPENROUTER_API_KEY is missing");
    expect(modelRunner({ RUNTIME_ENV: "staging", MODEL_BACKEND: "workers-ai", AI: ai })).toBeDefined();
    expect(() => modelRunner({ RUNTIME_ENV: "staging", MODEL_BACKEND: "workers-ai", OPENROUTER_API_KEY: KEY })).toThrow("needs the AI binding");
    expect(() => modelRunner({ RUNTIME_ENV: "staging", MODEL_BACKEND: "Workers-AI", OPENROUTER_API_KEY: KEY })).toThrow("MODEL_BACKEND must be one of");
  });

  it("never puts the key in the error", () => {
    let message = "";
    try {
      modelRunner({ RUNTIME_ENV: "staging", MODEL_BACKEND: "other", OPENROUTER_API_KEY: KEY });
    } catch (error) {
      message = `${String(error)} ${JSON.stringify(error)}`;
    }
    expect(message).toContain("MODEL_BACKEND");
    expect(message).not.toContain(KEY);
  });
});

/** The way back: OpenRouter's words in, Workers AI's out, and the reply turned round again. */
describe("the Workers AI switch", () => {
  const call = async (model: string, input: Record<string, unknown>, reply: unknown) => {
    const run = vi.fn(async () => reply);
    const result = await createWorkersAiRunner({ run }).run(model, input);
    return { result, sent: run.mock.calls[0] as unknown as [string, Record<string, unknown>] };
  };
  const messages = [{ role: "user", content: "hi" }];

  it.each([
    ["none", { chat_template_kwargs: { enable_thinking: false } }],
    ["high", { reasoning_effort: "high" }],
  ])("sends a chat call at effort %s in its words", async (effort, thinking) => {
    const reply = { choices: [] };
    const { result, sent } = await call(MODELS.answer.id, { messages, reasoning: { effort } }, reply);
    expect(sent.slice(0, 2)).toEqual(["@cf/deepseek-ai/deepseek-v4.1-flash-1214", { messages, ...thinking }]);
    expect(result).toBe(reply);
  });

  it("reads a picture's bare text, and a reply that used every token as cut off", async () => {
    const reply = (completion_tokens: number) => ({ response: "Words", usage: { completion_tokens } });
    const picture = [{ role: "user", content: [{ type: "text", text: "Read it" }, { type: "image_url", image_url: { url: "data:" } }] }];
    const ask = (tokens: number) => call(MODELS.pictures.id, { messages: picture, max_completion_tokens: 10, reasoning: { effort: "none" }, provider: {} }, reply(tokens));
    const read = async (tokens: number) => (await ask(tokens)).result;
    expect((await ask(3)).sent.slice(0, 2)).toEqual(["@cf/mistralai/mistral-small-3.1-24b-instruct", { messages: picture, max_completion_tokens: 10 }]);
    expect(await read(3)).toMatchObject({ choices: [{ finish_reason: "stop", message: { content: "Words" } }] });
    expect(await read(10)).toMatchObject({ choices: [{ finish_reason: "length" }] });
  });

  it("keeps the passages' scores in order, on the scale of the floor the search uses", async () => {
    const { result, sent } = await call(MODELS.rerank.id, { query: "q", documents: ["a", "b"] }, { response: [{ id: 1, score: 0.9 }, { id: 0, score: 0.035 }] });
    expect(sent[1]).toEqual({ query: "q", contexts: [{ text: "a" }, { text: "b" }] });
    const { results } = result as { results: Array<{ index: number; relevance_score: number }> };
    expect(results.map(({ index }) => index)).toEqual([1, 0]);
    expect(results[1].relevance_score).toBeCloseTo(MODELS.rerank.floor, 9);
    expect(results[0].relevance_score).toBeGreaterThan(MODELS.rerank.floor);
    expect(results[0].relevance_score).toBeLessThan(1);
  });

  it("makes no vectors unless they're known to be the same as OpenRouter's", async () => {
    const known = vi.spyOn(MODELS.embedding.sameVectorsAs as string[], "includes").mockReturnValue(false);
    await expect(call(MODELS.embedding.id, { input: ["a"] }, {})).rejects.toThrow("isn't known to make the same vectors");
    known.mockRestore();
  });

  it("turns its vectors round, as they are the same", async () => {
    const { result, sent } = await call(MODELS.embedding.id, { input: ["a", "b"] }, { data: [[1], [2]] });
    expect(sent[1]).toEqual({ contexts: [{ text: "a" }, { text: "b" }] });
    expect(result).toEqual({ data: [{ index: 0, embedding: [1] }, { index: 1, embedding: [2] }] });
  });
});
