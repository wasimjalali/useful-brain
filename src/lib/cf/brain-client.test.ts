import { beforeEach, describe, expect, it, vi } from "vitest";

const brainFetch = vi.fn();

vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: async () => ({ env: { BRAIN: { fetch: brainFetch } } }),
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

describe("brainJson error mapping", () => {
  beforeEach(() => {
    brainFetch.mockReset();
  });

  it("maps a Brain NOT_FOUND body to a non-retryable NOT_FOUND AppError", async () => {
    brainFetch.mockResolvedValue(
      Response.json(
        { code: "NOT_FOUND", message: "That resource was not found.", retryable: false },
        { status: 404 },
      ),
    );
    const { brainJson } = await import("./brain-client");
    await expect(brainJson("/documents/x")).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "That resource was not found.",
      retryable: false,
    });
  });

  it("tells the page that a question's file is gone, in Brain's own words", async () => {
    brainFetch.mockResolvedValue(Response.json({ code: "FILE_GONE", message: "The file is gone.", retryable: false }, { status: 404 }));
    const { brainJson } = await import("./brain-client");
    await expect(brainJson("/turns")).rejects.toMatchObject({ code: "FILE_GONE", message: "The file is gone.", retryable: false });
  });

  it("tells the page which daily limit refused a question and when it opens, and drops a malformed one", async () => {
    const { brainError } = await import("./brain-client");
    const { toPublicAppError } = await import("@/lib/rag/app-errors");
    const limit = { scope: "company", opensAt: 1_798_761_600_000 };
    const refused = (sent: unknown) => toPublicAppError(brainError(429, { code: "DAILY_LIMIT", message: "Used up.", limit: sent }));
    expect(refused(limit)).toEqual({ code: "DAILY_LIMIT", message: "Used up.", retryable: false, limit });
    for (const bad of [undefined, "company", { scope: "team", opensAt: 1 }, { scope: "person", opensAt: "soon" }]) {
      expect(refused(bad)).not.toHaveProperty("limit");
    }
  });

  it("carries the stored turn of a failed persisted turn into the action result", async () => {
    brainFetch.mockResolvedValue(
      Response.json(
        {
          code: "UNAVAILABLE",
          message: "The knowledge base is unavailable. Try the question again in a new turn.",
          retryable: true,
          requestId: "r-1",
          turn: { conversationId: "c-1", assistantMessageId: "m-2", extra: "dropped" },
        },
        { status: 503 },
      ),
    );
    const { brainJson } = await import("./brain-client");
    const { actionFailure } = await import("@/lib/rag/app-errors");
    const caught = await brainJson("/turns").catch((error: unknown) => error);
    expect(actionFailure(caught)).toEqual({
      ok: false,
      error: {
        code: "PROVIDER_TEMPORARY",
        message: "The knowledge base is unavailable. Try the question again in a new turn.",
        retryable: true,
        turn: { conversationId: "c-1", assistantMessageId: "m-2" },
      },
    });
  });

  it("a stopped turn can be retried, also when it was stopped from another tab", async () => {
    const { brainError } = await import("./brain-client");
    const turn = { conversationId: "c-1", assistantMessageId: "m-1" };
    const body = { code: "CANCELLED", message: "The answer was stopped.", retryable: true, turn };
    expect(brainError(409, body)).toMatchObject({ code: "CANCELLED", retryable: true, turn });
  });

  it("drops a malformed turn reference instead of passing it on", async () => {
    for (const turn of [
      { conversationId: "c-1" },
      { conversationId: 7, assistantMessageId: "m-2" },
      { conversationId: "c-1", assistantMessageId: "x".repeat(201) },
      "c-1",
    ]) {
      brainFetch.mockResolvedValue(
        Response.json({ code: "UNAVAILABLE", message: "down", retryable: true, turn }, { status: 503 }),
      );
      const { brainJson } = await import("./brain-client");
      const caught = await brainJson("/turns").catch((error: unknown) => error);
      expect(caught).not.toHaveProperty("turn");
    }
  });
});
