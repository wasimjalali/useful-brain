import { describe, expect, it } from "vitest";

import { linkedDocumentId, signInPathFor, signInPathForDocument, signInReturnPath } from "./return-path";

describe("where sign-in goes next", () => {
  it("goes back to the consent page it came from", () => {
    const next = new URLSearchParams(signInPathFor("client_id=c&state=a+b").split("?")[1]).get("next");
    expect(signInReturnPath(next)).toBe("/oauth/authorize?client_id=c&state=a+b");
  });

  it.each(["doc-eng-runbook", "bw_hr_parental_leave_policy", "a", "v1.2", "a".repeat(128)])("goes back to the document %s", (id) => {
    const next = new URLSearchParams(signInPathForDocument(id).split("?")[1]).get("next");
    expect(signInReturnPath(next)).toBe(`/chat?doc=${id}`);
  });

  it.each([null, "", "..", "//evil.example", "a b", " doc-1", "doc-1\n", "doc-1&next=//evil.example", "a".repeat(129)])(
    "asks for a plain sign-in when the document id is %j",
    (id) => {
      expect(signInPathForDocument(id)).toBe("/login");
    },
  );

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
    "",
    "//evil",
    "/\\evil",
    "\\\\evil",
    "/%2Fevil",
    "/%5Cevil",
    "/%2e%2e/evil",
    "%2Fchat?doc=doc-1",
    "https://evil.example/chat?doc=doc-1",
    "//evil.example/chat?doc=doc-1",
    "/\\evil.example/chat?doc=doc-1",
    "/chat",
    "/chat?doc=",
    "/chat/?doc=doc-1",
    "/chat/c-1?doc=doc-1",
    "/chat/../admin?doc=doc-1",
    "/CHAT?doc=doc-1",
    "/library?doc=doc-1",
    "chat?doc=doc-1",
    " /chat?doc=doc-1",
    "/chat?doc=doc-1 ",
    "/chat?doc=doc-1\n",
    "/chat?doc=doc-1\r\nset-cookie:a=b",
    "/chat?doc=doc\u00001",
    "/\t/evil.example",
    "/chat?doc=//evil.example",
    "/chat?doc=/\\evil.example",
    "/chat?doc=https://evil.example",
    "/chat?doc=..",
    "/chat?doc=%2e%2e%2fevil",
    "/chat?doc=doc%2D1",
    "/chat?doc=doc-1%0a",
    "/chat?doc=doc-1#//evil.example",
    "/chat?doc=doc-1&section=Pay",
    "/chat?viewAs=p1&doc=doc-1",
    "/chat?doc=doc-1&doc=doc-2",
    "/chat?doc[]=doc-1",
    "/chat?doc=doc-1&next=//evil.example",
    "/chat?doc=/oauth/authorize?client_id=c",
    "/login?next=/chat?doc=doc-1",
    ["/chat?doc=doc-1"],
    ["/chat?doc=doc-1", "//evil.example"],
    { toString: () => "/chat?doc=doc-1" },
    `/chat?doc=${"a".repeat(129)}`,
    `/chat?doc=${"a".repeat(100_000)}`,
  ])("goes home for %j", (next) => {
    expect(signInReturnPath(next)).toBe("/");
  });
});

describe("the document a link names", () => {
  const linked = (path: string) => linkedDocumentId(new URL(path, "https://brain.brightwell.example"));

  it("is read from this app's document links, whatever else the address carries", () => {
    expect(linked("/chat?doc=doc-1")).toBe("doc-1");
    // ChatGPT can add this to links people click.
    expect(linked("/chat?doc=doc-1&utm_source=chatgpt.com")).toBe("doc-1");
  });

  it.each(["/chat", "/chat?doc=", "/chat?doc=a&doc=b", "/chat?doc=%2F%2Fevil.example", "/chat?doc=doc-1%0a", "/library?doc=doc-1", "/chat/c-1?doc=doc-1"])(
    "is nothing for %s",
    (path) => {
      expect(linked(path)).toBeNull();
    },
  );
});
