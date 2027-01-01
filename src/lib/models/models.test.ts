import { describe, expect, it } from "vitest";

import { liveRuntime } from "../brain/execute-turn";
import { modelDisplayName } from "../labels";
import { MODELS, routeOf } from "./models";
import { chatModel, CHAT_MODEL_ID } from "./selection";

describe("the models the app runs", () => {
  it("answers with DeepSeek V4.1 Flash on the fastest of several providers, and only on those", () => {
    expect(liveRuntime({ run: async () => ({}) })?.model).toEqual(chatModel(CHAT_MODEL_ID));
    expect(CHAT_MODEL_ID).toBe("deepseek/deepseek-v4.1-flash-1214");
    expect(MODELS.answer.providers.length).toBeGreaterThan(1);
    expect(routeOf(CHAT_MODEL_ID)).toEqual({ only: MODELS.answer.providers, sort: "throughput" });
  });

  it("never names a provider's fast tier or spot, nor a name alone that covers a spot version", () => {
    for (const { providers } of Object.values(MODELS)) {
      for (const provider of providers) expect(provider).not.toMatch(/\/(spot|flex|fast|turbo|priority|ultrafast)\b|^(together|fireworks)$/);
    }
  });

  it("gives every model a name people can read and one to three providers", () => {
    for (const { id, name, providers } of Object.values(MODELS)) {
      expect(modelDisplayName(id)).toBe(name);
      expect(name).not.toContain("/");
      expect(providers.length).toBeGreaterThan(0);
      expect(providers.length).toBeLessThanOrEqual(3);
      expect(routeOf(id)).toMatchObject({ only: providers });
    }
  });

  it("leaves an eval's candidate to any provider that keeps nothing", () => {
    expect(routeOf("z-ai/glm-5.3-flash")).toEqual({});
  });
});
