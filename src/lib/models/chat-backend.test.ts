import { describe, expect, it } from "vitest";

import { toPublicWorkerError } from "../cf/worker-errors";
import { ChatBackendConfigError, resolveChatBackend } from "./chat-backend";

const GATEWAY_ENV = {
  CHAT_BACKEND: "vertex-gateway",
  CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
  AI_GATEWAY_ID: "useful-brain",
  AI_GATEWAY_TOKEN: "gateway-run-token",
  VERTEX_PROJECT_ID: "brightwell-brain",
};

function failure(env: Record<string, string | undefined>): ChatBackendConfigError {
  try {
    resolveChatBackend(env);
  } catch (error) {
    expect(error).toBeInstanceOf(ChatBackendConfigError);
    return error as ChatBackendConfigError;
  }
  throw new Error("expected resolveChatBackend to throw");
}

describe("resolveChatBackend", () => {
  it("runs Workers AI when CHAT_BACKEND is workers-ai or unset, whatever gateway settings exist", () => {
    expect(resolveChatBackend({})).toEqual({ backend: "workers-ai" });
    expect(resolveChatBackend({ ...GATEWAY_ENV, CHAT_BACKEND: "workers-ai" })).toEqual({ backend: "workers-ai" });
  });

  it("reads a complete gateway config, defaulting the Vertex location to global", () => {
    expect(resolveChatBackend(GATEWAY_ENV)).toEqual({
      backend: "vertex-gateway",
      gateway: {
        accountId: "0123456789abcdef0123456789abcdef",
        gatewayId: "useful-brain",
        projectId: "brightwell-brain",
        location: "global",
        token: "gateway-run-token",
      },
    });
    expect(resolveChatBackend({ ...GATEWAY_ENV, VERTEX_LOCATION: "eu" })).toMatchObject({
      gateway: { location: "eu" },
    });
  });

  it.each([
    ["AI_GATEWAY_TOKEN", undefined],
    ["AI_GATEWAY_TOKEN", "  "],
    ["AI_GATEWAY_ID", ""],
    ["VERTEX_PROJECT_ID", undefined],
    ["CLOUDFLARE_ACCOUNT_ID", undefined],
  ])("fails loud without %s instead of falling back to Workers AI", (name, value) => {
    const error = failure({ ...GATEWAY_ENV, [name]: value });
    expect(error.code).toBe("CHAT_BACKEND_MISCONFIGURED");
    expect(error.message).toBe(`CHAT_BACKEND_MISCONFIGURED: vertex-gateway needs ${name}`);
  });

  it.each([
    ["CLOUDFLARE_ACCOUNT_ID", "not-an-account"],
    ["AI_GATEWAY_ID", "../other"],
    ["VERTEX_PROJECT_ID", "Brightwell Brain"],
    ["VERTEX_LOCATION", "us-central1"],
  ])("refuses an invalid %s", (name, value) => {
    expect(failure({ ...GATEWAY_ENV, [name]: value }).message).toBe(`CHAT_BACKEND_MISCONFIGURED: invalid ${name}`);
  });

  it("refuses an unknown backend and never echoes a setting's value", () => {
    expect(failure({ CHAT_BACKEND: "openai" }).message).toMatch(/CHAT_BACKEND must be one of workers-ai, vertex-gateway/);
    const error = failure({ ...GATEWAY_ENV, AI_GATEWAY_ID: "../gateway-run-token" });
    expect(error.message).not.toContain("gateway-run-token");
    // Members see the generic configuration error, not the setting names.
    expect(toPublicWorkerError(error, "r-1")).toMatchObject({
      code: "INTERNAL_ERROR",
      message: "The worker is not configured to serve this environment.",
    });
  });
});
