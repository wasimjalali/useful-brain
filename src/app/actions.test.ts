import { beforeEach, describe, expect, it, vi } from "vitest";

const brainJson = vi.fn();

vi.mock("@/lib/cf/brain-client", () => ({
  brainJson: (...args: unknown[]) => brainJson(...args),
}));

vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`REDIRECT:${path}`);
  },
}));

describe("askGroundedQuestion", () => {
  beforeEach(() => {
    vi.resetModules();
    brainJson.mockReset();
  });

  async function importAction() {
    const mod = await import("./actions");
    return mod.askGroundedQuestion;
  }

  it("returns a serialized success result", async () => {
    const answer = {
      question: "What is the first-response target for a P1 support ticket?",
      answer: "P1 tickets have a first-response target of 1 hour. [1]",
    };
    brainJson.mockResolvedValue(answer);
    const askGroundedQuestion = await importAction();

    const result = await askGroundedQuestion({
      question: "What is the first-response target for a P1 support ticket?",
      conversationId: null,
      requestId: "request-1",
    });

    expect(result).toEqual({ ok: true, data: answer });
    expect(brainJson).toHaveBeenCalledWith(
      "/turns",
      expect.objectContaining({
        method: "POST",
        json: expect.objectContaining({
          question: "What is the first-response target for a P1 support ticket?",
          conversationId: undefined,
          requestId: "request-1",
        }),
      }),
    );
    expect(brainJson.mock.calls[0][1].json).not.toHaveProperty("history");
  });

  it("sends the file a question was asked with", async () => {
    brainJson.mockResolvedValue({});
    const askGroundedQuestion = await importAction();
    await askGroundedQuestion({ question: "Does this fit?", conversationId: null, requestId: "r-1", chatFileId: "cf-1" });
    expect(brainJson.mock.calls[0][1].json.chatFileId).toBe("cf-1");
  });

  it("names the answered message a question asks again, but not in View as, which reads no earlier turns", async () => {
    brainJson.mockResolvedValue({});
    const askGroundedQuestion = await importAction();
    const input = { question: "And for part-timers?", conversationId: "c-1", requestId: "r-1", repeatOfMessageId: "m-1" };

    await askGroundedQuestion(input);
    expect(brainJson.mock.calls[0][1].json).toMatchObject({ conversationId: "c-1", repeatOfMessageId: "m-1" });
    await askGroundedQuestion({ ...input, assumePrincipalId: "member-maya" });
    expect(brainJson.mock.calls[1][1].json.repeatOfMessageId).toBeUndefined();
  });

  it("returns stable provider error data instead of throwing", async () => {
    // The action's own AppError class: resetModules gives every test a fresh module graph.
    const { AppError } = await import("@/lib/rag/app-errors");
    brainJson.mockRejectedValue(
      new AppError(
        "PROVIDER_TEMPORARY",
        "The model service is temporarily unavailable. Try again.",
        true,
      ),
    );
    const askGroundedQuestion = await importAction();

    const result = await askGroundedQuestion({
      question: "What is the first-response target for a P1 support ticket?",
      conversationId: null,
      requestId: "request-2",
    });

    expect(result).toEqual({
      ok: false,
      error: {
        code: "PROVIDER_TEMPORARY",
        message: "The model service is temporarily unavailable. Try again.",
        retryable: true,
      },
    });
  });

  it("returns a validation error result for an empty question", async () => {
    const askGroundedQuestion = await importAction();

    const result = await askGroundedQuestion({
      question: "   ",
      conversationId: null,
      requestId: "request-3",
    });

    expect(result).toEqual({
      ok: false,
      error: {
        code: "VALIDATION_FAILED",
        message: "Enter a question to get an answer.",
        retryable: false,
      },
    });
    expect(brainJson).not.toHaveBeenCalled();
  });
});
