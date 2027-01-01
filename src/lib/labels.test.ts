import { describe, expect, it } from "vitest";

import { DEMO_MODEL_ID } from "./demo/demo-runtime";
import { departmentLabel, modelDisplayName, plainModelName, roleLabel, shortGenerationId } from "./labels";

describe("labels", () => {
  it("formats departments", () => {
    expect(departmentLabel("hr")).toBe("HR");
    expect(departmentLabel("support")).toBe("Support");
    expect(departmentLabel("engineering")).toBe("Engineering");
  });

  it("formats roles from the README list", () => {
    expect(roleLabel("manager")).toBe("Managers");
    expect(roleLabel("director")).toBe("Directors");
    expect(roleLabel("hr_manager")).toBe("HR managers");
    expect(roleLabel("finance_manager")).toBe("Finance managers");
    expect(roleLabel("support_manager")).toBe("Support managers");
    expect(roleLabel("sales_manager")).toBe("Sales managers");
    expect(roleLabel("standard")).toBe("Members");
    expect(roleLabel("executive")).toBe("Executives");
    expect(roleLabel("it_admin")).toBe("IT admins");
  });
});

describe("modelDisplayName", () => {
  it("names known models and passes unknown ids through", () => {
    expect(modelDisplayName("@cf/deepseek-ai/deepseek-v4.1-flash-1214")).toBe("DeepSeek V4.1 Flash");
    // Stored answers and eval runs from before the 1214 pin.
    expect(modelDisplayName("@cf/deepseek-ai/deepseek-v4.1-flash-1017")).toBe("DeepSeek V4.1 Flash");
    expect(modelDisplayName("google/gemini-3.8-flash")).toBe("Gemini 3.8 Flash");
    expect(modelDisplayName("@cf/zai-org/glm-5.3-flash")).toBe("GLM 5.3 Flash");
    expect(modelDisplayName("@cf/zai-org/glm-5.3")).toBe("GLM 5.3");
    expect(modelDisplayName("@cf/baai/bge-m3")).toBe("BGE-M3");
    expect(modelDisplayName("@cf/qwen/qwen3-embedding-0.6b")).toBe("Qwen3 Embedding 0.6B");
    expect(modelDisplayName("@cf/baai/bge-reranker-base")).toBe("BGE Reranker Base");
    expect(modelDisplayName("@cf/acme/unknown")).toBe("@cf/acme/unknown");
    expect(plainModelName("@cf/acme/mystery-large-2")).toBe("Mystery Large 2");
    expect(plainModelName("google/gemini-3.8-flash")).toBe("Gemini 3.8 Flash");
    expect(plainModelName(DEMO_MODEL_ID)).toBe("A script, no AI model");
  });
});

describe("shortGenerationId", () => {
  it("keeps g- and eight hex characters", () => {
    expect(shortGenerationId("g-c305cf57-aaaa-4bbb-8ccc-123456789abc")).toBe("g-c305cf57");
    expect(shortGenerationId("g-c305cf57")).toBe("g-c305cf57");
    expect(shortGenerationId("None")).toBe("None");
  });
});
