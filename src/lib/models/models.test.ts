import { describe, expect, it } from "vitest";

import { liveRuntime } from "../brain/execute-turn";
import { modelDisplayName } from "../labels";
import { MODELS, routeOf, routeTo } from "./models";
import { chatModel, CHAT_MODEL_ID } from "./selection";

describe("the models the app runs", () => {
  it("answers with DeepSeek V4.1 Flash on several providers in a fixed order, and only on those", () => {
    expect(liveRuntime({ run: async () => ({}) })?.model).toEqual(chatModel(CHAT_MODEL_ID));
    expect(CHAT_MODEL_ID).toBe("deepseek/deepseek-v4.1-flash-1214");
    expect(MODELS.answer.providers.length).toBeGreaterThan(1);
    expect(routeOf(CHAT_MODEL_ID)).toEqual({ only: MODELS.answer.providers, order: MODELS.answer.providers, ignore: ["together/spot"] });
  });

  it("never names a provider's fast tier or spot", () => {
    for (const { providers } of Object.values(MODELS)) {
      for (const provider of providers) expect(provider).not.toMatch(/\/(spot|flex|fast|turbo|priority|ultrafast)\b/);
    }
  });

  it("gives every model a name people can read and one to three providers", () => {
    for (const { id, name, providers } of Object.values(MODELS)) {
      expect(modelDisplayName(id)).toBe(name);
      expect(name).not.toContain("/");
      expect(providers.length).toBeGreaterThan(0);
      expect(providers.length).toBeLessThanOrEqual(3);
      expect(routeTo(providers)).toMatchObject({ only: providers, order: providers });
    }
  });

  it("never leaves a document whose score passes the first search's bar under the floor", () => {
    expect(MODELS.rerank.firstSearchMinScore).toBeGreaterThanOrEqual(MODELS.rerank.floor);
  });

  it("leaves an eval's candidate to any provider that keeps nothing", () => {
    expect(routeOf("z-ai/glm-5.3-flash")).toEqual({});
  });
});
