import { describe, expect, it } from "vitest";

import { seededRandom } from "../../test/seeded-random";
import { parseAskInput } from "./ask-input";

describe("parseAskInput", () => {
  it("keeps every field the ask action takes", () => {
    const full = {
      question: "How does leave work?",
      conversationId: "conv-1",
      requestId: "req-1",
      assumePrincipal: { userId: "u", roles: ["standard"], departments: ["hr"] },
      scopeDocumentId: "bw_hr_leave_and_time_off_policy",
      chatFileId: "cf-1",
      assumePrincipalId: "member-maya",
      retryOfMessageId: "m-1",
      repeatOfMessageId: "m-2",
    };
    expect(parseAskInput(full)).toEqual(full);
    expect(parseAskInput({ question: "q", conversationId: null, requestId: "r" })).toEqual({
      question: "q",
      conversationId: null,
      requestId: "r",
    });
  });

  it("refuses wrong types, unknown fields and long values", () => {
    const base = { question: "q", conversationId: null, requestId: "r" };
    const bad: unknown[] = [
      null,
      [],
      "q",
      { ...base, question: 7 },
      { ...base, requestId: undefined },
      { ...base, conversationId: undefined },
      { ...base, extra: true },
      { ...base, question: "x".repeat(4001) },
      { ...base, assumePrincipal: { userId: "u", roles: "admin", departments: [] } },
      { ...base, assumePrincipal: { userId: "u", roles: [], departments: [], isAdmin: true } },
      { ...base, scopeDocumentId: 3 },
      { ...base, chatFileId: ["cf-1"] },
      { ...base, repeatOfMessageId: {} },
    ];
    for (const body of bad) {
      expect(parseAskInput(body)).toBeNull();
    }
  });

  it("property: a parsed body holds only known fields of the right type", () => {
    const pool: unknown[] = ["text", "", 0, null, undefined, [], ["a"], {}, true];
    const keys = ["question", "conversationId", "requestId", "assumePrincipal", "scopeDocumentId", "chatFileId", "assumePrincipalId", "retryOfMessageId", "repeatOfMessageId", "history", "role"];
    for (let seed = 1; seed <= 2000; seed += 1) {
      const random = seededRandom(seed);
      const body: Record<string, unknown> = {};
      for (const key of keys) {
        if (random.chance(0.6)) body[key] = random.pick(pool);
      }
      const parsed = parseAskInput(body);
      if (!parsed) continue;
      expect(typeof parsed.question).toBe("string");
      expect(typeof parsed.requestId).toBe("string");
      expect(parsed).not.toHaveProperty("history");
      expect(parsed).not.toHaveProperty("role");
    }
  });
});
