import { describe, expect, it } from "vitest";

import { isSameOriginJsonRequest } from "./same-origin";

function post(headers: Record<string, string>): Request {
  return new Request("http://127.0.0.1:8787/api/turns", { method: "POST", headers, body: "{}" });
}

describe("isSameOriginJsonRequest", () => {
  it("accepts JSON from this host", () => {
    expect(
      isSameOriginJsonRequest(
        post({ "content-type": "application/json", origin: "http://127.0.0.1:8787", host: "127.0.0.1:8787" }),
      ),
    ).toBe(true);
    expect(
      isSameOriginJsonRequest(post({ "content-type": "application/json; charset=utf-8", "sec-fetch-site": "same-origin" })),
    ).toBe(true);
  });

  it("refuses another origin, a missing origin without a same-origin fetch, and a form post", () => {
    const cases: Array<Record<string, string>> = [
      { "content-type": "application/json", origin: "https://evil.example", host: "127.0.0.1:8787" },
      { "content-type": "application/json", origin: "null", host: "127.0.0.1:8787" },
      { "content-type": "application/json", host: "127.0.0.1:8787" },
      { "content-type": "application/json", "sec-fetch-site": "cross-site" },
      { "content-type": "text/plain", origin: "http://127.0.0.1:8787", host: "127.0.0.1:8787" },
      { "content-type": "application/x-www-form-urlencoded", origin: "http://127.0.0.1:8787", host: "127.0.0.1:8787" },
      { "content-type": "application/jsonp", origin: "http://127.0.0.1:8787", host: "127.0.0.1:8787" },
    ];
    for (const headers of cases) {
      expect(isSameOriginJsonRequest(post(headers))).toBe(false);
    }
  });
});
