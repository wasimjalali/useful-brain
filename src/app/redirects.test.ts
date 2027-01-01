import { describe, expect, it } from "vitest";

import { LEGACY_REDIRECTS } from "./redirects";

describe("old addresses", () => {
  it("go to today's pages, and /settings opens the dialog over chat", () => {
    expect(LEGACY_REDIRECTS).toEqual({
      "/knowledge": "/admin/sources",
      "/knowledge/new": "/admin/sources?upload=1",
      "/evaluations": "/admin/evals",
      "/settings": "/chat?settings=1",
    });
  });

  it("never lead to another old address", () => {
    for (const target of Object.values(LEGACY_REDIRECTS)) {
      expect(Object.keys(LEGACY_REDIRECTS)).not.toContain(target.split("?")[0]);
    }
  });
});
