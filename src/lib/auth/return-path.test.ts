import { describe, expect, it } from "vitest";

import { linkedPage, signInPathFor, signInPathTo, signInReturnPath } from "./return-path";

const nextOf = (signIn: string) => new URLSearchParams(signIn.split("?")[1]).get("next");

describe("where sign-in goes next", () => {
  it("goes back to the consent page it came from", () => {
    expect(signInReturnPath(nextOf(signInPathFor("client_id=c&state=a+b")))).toBe("/oauth/authorize?client_id=c&state=a+b");
  });

  it.each([
    "/chat",
    "/chat?doc=doc-eng-runbook",
    "/chat?doc=bw_hr_parental_leave_policy",
    `/chat?doc=${"a".repeat(128)}`,
    "/chat?doc=v1.2&section=Pay+%26+benefits%3A+cong%C3%A9",
    "/chat?scope=doc-1",
    "/chat?settings=1",
    "/chat/c-1",
    "/chat/c-1?evidence=cited&doc=doc-1&c=2&m=message-1",
    "/library",
    "/library?doc=doc-1",
    "/library?view=requests&settings=1",
    "/tickets/SUP-1042",
    "/admin/activity?view=changes&kind=people&person=maya",
    "/admin/activity?outcome=no_evidence&feedback=down&range=30d",
    "/admin/evals?run=run-1",
    "/admin/overview?range=30d",
    "/admin/people",
    "/admin/sources?upload=1&question=How+much+leave+do+I+get%3F",
    `/admin/sources?upload=1&question=${"%E4%BC%91".repeat(300)}`,
    "/admin/to-fix",
  ])("goes back to %s", (page) => {
    expect(signInPathTo(page)).toBe(`/login?${new URLSearchParams({ next: page })}`);
    expect(signInReturnPath(nextOf(signInPathTo(page)))).toBe(page);
  });

  it.each([null, "", "/", "//evil.example", "/login", "/invite/t", "/open", "/admin", "/api/library/titles", "/oauth/authorize?client_id=c"])(
    "asks for a plain sign-in for %j",
    (address) => {
      expect(signInPathTo(address)).toBe("/login");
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
    "https://evil.example/library",
    "//evil.example/chat?doc=doc-1",
    "//library",
    "/\\evil.example/chat?doc=doc-1",
    "/\\library",
    "/chat?",
    "/chat?doc=",
    "/chat/",
    "/chat/?doc=doc-1",
    "/chat/../admin?doc=doc-1",
    "/chat/..",
    "/chat/.",
    "/chat/%2e%2e",
    "/chat/c-1/../../api/health",
    "/chat/c-1/",
    "/chat/c-1%2Fevil",
    "/chat/c 1",
    "/chat/c-1\n",
    `/chat/${"a".repeat(129)}`,
    "/CHAT?doc=doc-1",
    "/library/",
    "/library/../api",
    "/library/%2e%2e/api",
    "/library%2F..%2Fapi",
    "/library/..\\api",
    "/library;/api",
    "/library@evil.example",
    "/library.evil.example",
    "/library?doc=doc-1&doc=doc-2",
    "/library?scope=doc-1",
    "/library#//evil.example",
    "/tickets",
    "/tickets/SUP-0",
    "/tickets/SUP-1/../../api",
    `/tickets/SUP-1${"0".repeat(10)}`,
    "/tickets/doc-1",
    "/admin",
    "/admin/",
    "/admin/unknown",
    "/admin/people/../../api/admin/people",
    "/admin/people?q=maya",
    "/api/admin/people",
    "/api/auth/login",
    "/api/demo/landed?to=/chat",
    "/invite/token",
    "/login",
    "/open",
    "/mcp",
    "/settings",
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
    "/chat?doc=doc-1&section=Pay%0aroll",
    `/chat?doc=doc-1&section=${"a".repeat(301)}`,
    "/chat?viewAs=p1",
    "/chat?viewAs=p1&doc=doc-1",
    "/chat?doc=doc-1&doc=doc-2",
    "/chat?doc[]=doc-1",
    "/chat?doc=doc-1&next=//evil.example",
    "/chat?next=/library",
    "/chat?doc=/oauth/authorize?client_id=c",
    "/login?next=/chat?doc=doc-1",
    ["/chat?doc=doc-1"],
    ["/chat?doc=doc-1", "//evil.example"],
    { toString: () => "/chat?doc=doc-1" },
    `/chat?doc=${"a".repeat(129)}`,
    `/chat?doc=${"a".repeat(100_000)}`,
    `/library?${"doc=a&".repeat(100_000)}`,
  ])("goes home for %j", (next) => {
    expect(signInReturnPath(next)).toBe("/");
  });
});

describe("the page an address opens", () => {
  it.each([
    // ChatGPT can add this to links people click.
    ["/chat?doc=doc-1&utm_source=chatgpt.com", "/chat?doc=doc-1"],
    ["/library?utm_source=mail&doc=doc-1&view=documents", "/library?doc=doc-1&view=documents"],
    ["/library?_rsc=abc", "/library"],
    // Another page's parameter.
    ["/library?doc=doc-1&scope=doc-2", "/library?doc=doc-1"],
    // It changes who is asking, so nobody lands in it from sign-in.
    ["/chat?viewAs=maya&scope=doc-1", "/chat?scope=doc-1"],
    ["/chat?doc=a&doc=b&scope=doc-1", "/chat?scope=doc-1"],
    [`/chat?${"m&".repeat(4000)}scope=doc-1`, "/chat?scope=doc-1"],
    ["/chat?doc=%2F%2Fevil.example", "/chat"],
    ["/chat?doc=doc-1%0a&c=2", "/chat?c=2"],
    ["/chat?doc=doc-1&section=a%00b", "/chat?doc=doc-1"],
    ["/chat?doc=doc-1&next=//evil.example", "/chat?doc=doc-1"],
    ["/chat/c-1?scope=doc-1&doc=doc-2", "/chat/c-1?doc=doc-2"],
    ["/chat?doc=doc-1&section=Pay%20%26%20benefits", "/chat?doc=doc-1&section=Pay+%26+benefits"],
  ])("keeps what the page reads: %s", (address, page) => {
    expect(linkedPage(address)).toBe(page);
    expect(signInReturnPath(page)).toBe(page);
  });

  it.each(["/", "/chatter?doc=doc-1", "/%63hat", "/admin/people/x", `/library?doc=${"a".repeat(9000)}`])("is nothing for %s", (address) => {
    expect(linkedPage(address)).toBeNull();
  });
});
