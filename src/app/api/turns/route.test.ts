import { beforeEach, describe, expect, it, vi } from "vitest";

const askGroundedQuestion = vi.fn();

vi.mock("@/app/actions", () => ({
  askGroundedQuestion: (...args: unknown[]) => askGroundedQuestion(...args),
}));

import { POST } from "./route";

function request(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("http://127.0.0.1:8787/api/turns", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://127.0.0.1:8787", host: "127.0.0.1:8787", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("POST /api/turns", () => {
  beforeEach(() => {
    askGroundedQuestion.mockReset();
  });

  it("asks through the same path as the ask action and returns its result", async () => {
    askGroundedQuestion.mockResolvedValue({ ok: true, data: { answer: "x" } });
    const response = await POST(request({ question: "How does leave work?", conversationId: null, requestId: "r-1" }));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ ok: true, data: { answer: "x" } });
    expect(askGroundedQuestion).toHaveBeenCalledWith({ question: "How does leave work?", conversationId: null, requestId: "r-1" });
  });

  it("refuses another origin or a form post without asking", async () => {
    const body = { question: "q", conversationId: null, requestId: "r" };
    const refused: Array<Record<string, string>> = [{ origin: "https://evil.example" }, { "content-type": "text/plain" }];
    for (const headers of refused) {
      const response = await POST(request(body, headers));
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    }
    expect(askGroundedQuestion).not.toHaveBeenCalled();
  });

  it("refuses a body it can't read without asking", async () => {
    for (const body of ["not json", { question: 7, conversationId: null, requestId: "r" }]) {
      const response = await POST(request(body));
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ ok: false, error: { code: "VALIDATION_FAILED" } });
    }
    expect(askGroundedQuestion).not.toHaveBeenCalled();
  });
});
