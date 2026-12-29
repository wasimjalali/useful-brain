import { describe, expect, it } from "vitest";

import { signInPathFor, signInReturnPath } from "./return-path";

describe("where sign-in goes next", () => {
  it("goes back to the consent page it came from", () => {
    const next = new URLSearchParams(signInPathFor("client_id=c&state=a+b").split("?")[1]).get("next");
    expect(signInReturnPath(next)).toBe("/oauth/authorize?client_id=c&state=a+b");
  });

  it.each([
    undefined,
    ["/oauth/authorize?a=1", "/oauth/authorize?a=2"],
    "https://evil.example/oauth/authorize?a=1",
    "//evil.example/oauth/authorize?a=1",
    "/\\evil.example",
    "/oauth/authorize",
    "/oauth/authorize/../../evil?a=1",
    "/admin/people",
    "javascript:alert(1)",
    `/oauth/authorize?${"a".repeat(9000)}`,
  ])("goes home for %j", (next) => {
    expect(signInReturnPath(next)).toBe("/");
  });
});
