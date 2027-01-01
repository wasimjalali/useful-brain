import { describe, expect, it, vi } from "vitest";

import { ModelConfigError, modelRunner } from "./model-backend";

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
});
