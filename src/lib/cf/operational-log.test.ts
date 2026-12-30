import { describe, expect, it, vi } from "vitest";

import { redactOperationalLog, errorCause, writeOperationalLog, type OperationalLog } from "./operational-log";

describe("operational logs", () => {
  it("keeps the approved fields and drops private content", () => {
    const redacted = redactOperationalLog({
      requestId: "11111111-1111-4111-8111-111111111111",
      principalKind: "user",
      operation: "whoami",
      status: "ok",
      durationMs: 12,
      modelId: "@cf/test",
      inputTokens: 10,
      outputTokens: 4,
      retrievalConfigVersion: "v1",
      corpusGeneration: 3,
      errorCode: undefined,
      stage: "rerank",
      prompt: "secret question",
      retrievedText: "private document",
    } as OperationalLog & { prompt: string; retrievedText: string });
    expect(redacted).toEqual({
      requestId: "11111111-1111-4111-8111-111111111111",
      principalKind: "user",
      operation: "whoami",
      status: "ok",
      durationMs: 12,
      modelId: "@cf/test",
      inputTokens: 10,
      outputTokens: 4,
      retrievalConfigVersion: "v1",
      corpusGeneration: 3,
      stage: "rerank",
    });
    expect(JSON.stringify(redacted)).not.toMatch(/prompt|retrievedText|secret question/);
  });

  it("does not log Access assertions or secrets", () => {
    const redacted = redactOperationalLog({
      requestId: "eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.payload.sig",
      operation: "verify",
      status: "error",
      durationMs: 1,
      errorCode: "AUTH_REQUIRED",
    });
    expect(redacted.requestId).toBeUndefined();
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    writeOperationalLog({
      requestId: "22222222-2222-4222-8222-222222222222",
      operation: "whoami",
      status: "ok",
      durationMs: 3,
    });
    expect(log).toHaveBeenCalledWith(
      JSON.stringify({
        requestId: "22222222-2222-4222-8222-222222222222",
        operation: "whoami",
        status: "ok",
        durationMs: 3,
      }),
    );
    log.mockRestore();
  });
});

describe("errorCause", () => {
  it("names what failed as a code, never in the error's own words", () => {
    expect(errorCause(new Error("D1_ERROR: Network connection lost."))).toBe("D1_NETWORK_LOST");
    expect(errorCause(new Error("D1_ERROR: D1 DB is overloaded. Requests queued for too long."))).toBe("D1_OVERLOADED");
    for (const limit of [
      "D1 DB's isolate exceeded its memory limit and was reset.",
      "D1 DB exceeded its CPU time limit and was reset.",
      "D1 DB storage operation exceeded timeout which caused object to be reset.",
    ]) {
      expect(errorCause(new Error(`D1_ERROR: ${limit}`))).toBe("D1_LIMIT");
    }
    expect(errorCause(new Error("D1_ERROR: Internal error in D1 DB storage caused object to be reset."))).toBe("D1_RESET");
    expect(errorCause(new Error("D1_ERROR: no such table: document_catalog: SQLITE_ERROR"))).toBe("SQLITE_ERROR");
    expect(errorCause(new Error("D1_ERROR: something new about Maya's notes"))).toBe("D1_OTHER");
    expect(errorCause(new TypeError("Cannot read Maya's notes"))).toBe("TypeError");
    expect(errorCause("Maya's notes")).toBe("UNKNOWN");
  });
});
