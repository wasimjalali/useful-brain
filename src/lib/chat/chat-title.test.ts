import { describe, expect, it } from "vitest";

import { CHAT_TITLE_MAX, cleanChatTitle } from "./chat-title";

describe("cleanChatTitle", () => {
  it("trims, joins runs of space and drops control characters", () => {
    expect(cleanChatTitle("  Leave\u0000 in\t\r\n Lisbon \u007f\u0085")).toBe("Leave in Lisbon");
  });

  it("refuses anything but text with something in it, up to the limit", () => {
    for (const value of [undefined, null, 3, {}, "", " \n\u0000 ", "x".repeat(CHAT_TITLE_MAX + 1)]) {
      expect(cleanChatTitle(value)).toBeNull();
    }
    expect(cleanChatTitle("x".repeat(CHAT_TITLE_MAX))).toHaveLength(CHAT_TITLE_MAX);
  });
});
