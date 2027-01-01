import { describe, expect, it } from "vitest";

import {
  EVAL_CHAT_MODELS,
  EvalModelOverrideForbidden,
  EvalModelOverrideInvalid,
  evalChatModel,
  parseEvalModelOverride,
  parseEvalFirstSearch,
  parseEvalReasoningEffort,
} from "./eval-override";
import { chatModel, CHAT_MODEL_ID, EVAL_REASONING_EFFORTS } from "./selection";

const OTHER_MODEL = "z-ai/glm-5.3-flash";

describe("eval model override", () => {
  it("returns undefined when the field is absent", () => {
    expect(parseEvalModelOverride("loopback", undefined)).toBeUndefined();
    expect(parseEvalModelOverride("access", null)).toBeUndefined();
  });

  it("accepts only approved candidates in loopback mode", () => {
    for (const model of EVAL_CHAT_MODELS) {
      expect(parseEvalModelOverride("loopback", model)).toBe(model);
    }
  });

  it("fails closed outside loopback identity mode", () => {
    expect(() => parseEvalModelOverride("access", CHAT_MODEL_ID)).toThrow(
      EvalModelOverrideForbidden,
    );
    expect(() => parseEvalModelOverride("disabled", CHAT_MODEL_ID)).toThrow(
      EvalModelOverrideForbidden,
    );
  });

  it("rejects unapproved or malformed model ids", () => {
    expect(() => parseEvalModelOverride("loopback", OTHER_MODEL)).toThrow(
      EvalModelOverrideInvalid,
    );
    expect(() => parseEvalModelOverride("loopback", 42)).toThrow(EvalModelOverrideInvalid);
    expect(() => parseEvalModelOverride("loopback", { id: CHAT_MODEL_ID })).toThrow(
      EvalModelOverrideInvalid,
    );
  });

  it("builds the production descriptor for the production id, and refuses a model that isn't on the list", () => {
    expect(evalChatModel(CHAT_MODEL_ID)).toEqual(chatModel(CHAT_MODEL_ID));
    expect(() => evalChatModel(OTHER_MODEL)).toThrow(EvalModelOverrideInvalid);
  });
});

describe("eval reasoning effort override", () => {
  it("accepts only the listed efforts, in loopback mode, for the production model", () => {
    expect(parseEvalReasoningEffort("access", undefined, CHAT_MODEL_ID)).toBeUndefined();
    for (const effort of EVAL_REASONING_EFFORTS) {
      expect(parseEvalReasoningEffort("loopback", effort, CHAT_MODEL_ID)).toBe(effort);
    }
    for (const raw of ["max", "medium", "", 0, { effort: "low" }]) {
      expect(() => parseEvalReasoningEffort("loopback", raw, CHAT_MODEL_ID)).toThrow(EvalModelOverrideInvalid);
    }
  });

  it.each(["access", "session", "disabled"] as const)("is refused in %s identity mode", (mode) => {
    expect(() => parseEvalReasoningEffort(mode, "low", CHAT_MODEL_ID)).toThrow(EvalModelOverrideForbidden);
  });

  it("is refused for another model, which would ignore or reject it and still record it", () => {
    expect(() => parseEvalReasoningEffort("loopback", "none", OTHER_MODEL)).toThrow(EvalModelOverrideInvalid);
  });
});

describe("eval first search override", () => {
  it("accepts model and host, in loopback mode, host for the production model only", () => {
    expect(parseEvalFirstSearch("session", undefined, CHAT_MODEL_ID)).toBeUndefined();
    expect(parseEvalFirstSearch("loopback", "host", CHAT_MODEL_ID)).toBe("host");
    expect(parseEvalFirstSearch("loopback", "model", OTHER_MODEL)).toBe("model");
    expect(() => parseEvalFirstSearch("loopback", "host", OTHER_MODEL)).toThrow(EvalModelOverrideInvalid);
    expect(() => parseEvalFirstSearch("loopback", "Host", CHAT_MODEL_ID)).toThrow(EvalModelOverrideInvalid);
  });

  it.each(["access", "session", "disabled"] as const)("is refused in %s identity mode", (mode) => {
    for (const raw of ["host", "model", "anything"]) {
      expect(() => parseEvalFirstSearch(mode, raw, CHAT_MODEL_ID)).toThrow(EvalModelOverrideForbidden);
    }
  });
});
