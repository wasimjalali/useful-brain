import { describe, expect, it } from "vitest";

import { emptyText, matchesEvery, paletteGroups, palettePages, stepTab, TABS } from "./palette-view";

describe("paletteGroups", () => {
  it("shows actions, pages and recent chats before typing, and results first after", () => {
    expect(paletteGroups("all", " ")).toEqual([
      { kind: "actions", heading: "Actions" },
      { kind: "pages", heading: "Pages" },
      { kind: "chats", heading: "Recent chats" },
    ]);
    expect(paletteGroups("all", "leave").map((group) => group.kind)).toEqual(["documents", "chats", "pages", "actions"]);
  });

  it("shows one unheaded group on every other tab", () => {
    for (const tab of ["chats", "documents", "pages"] as const) {
      expect(paletteGroups(tab, "")).toEqual([{ kind: tab }]);
      expect(paletteGroups(tab, "leave")).toEqual([{ kind: tab }]);
    }
  });
});

describe("stepTab", () => {
  it("walks every tab forward and back, wrapping at both ends", () => {
    expect(TABS.map((tab) => stepTab(tab, 1))).toEqual(["chats", "documents", "pages", "all"]);
    expect(TABS.map((tab) => stepTab(tab, -1))).toEqual(["pages", "all", "chats", "documents"]);
    for (const tab of TABS) expect(stepTab(stepTab(tab, 1), -1)).toBe(tab);
  });
});

describe("emptyText", () => {
  it("names the tab and the query", () => {
    expect(emptyText("chats", " zebra ").title).toBe("No chats match “zebra”");
    expect(emptyText("all", "zebra")).toEqual({
      title: "No results for “zebra”",
      description: "Try another word, or ask about it in a chat.",
    });
    expect(emptyText("documents", "").title).toBe("Type to search your documents");
  });
});

describe("pages", () => {
  it("lists Library for everyone and the admin pages only for an admin", () => {
    expect(palettePages(false, true).map((page) => page.href)).toEqual(["/library"]);
    expect(palettePages(true, true).map((page) => page.href)).toEqual([
      "/library",
      "/admin/overview",
      "/admin/to-fix",
      "/admin/sources",
      "/admin/people",
      "/admin/evals",
      "/admin/activity",
    ]);
    expect(palettePages(true, false).map((page) => page.id)).not.toContain("evals");
  });

  it("says what every page is for and finds it by other words", () => {
    for (const page of palettePages(true, true)) {
      expect(page.description, page.id).not.toBe("");
      expect(page.keywords, page.id).not.toEqual([]);
    }
  });

  it("matches a page when every word starts a word of its label or keywords", () => {
    const sources = palettePages(true, true).find((page) => page.id === "sources")!;
    const fields = [sources.label, ...sources.keywords];
    expect(matchesEvery(fields, ["upl"])).toBe(true);
    expect(matchesEvery(fields, ["sources", "draft"])).toBe(true);
    expect(matchesEvery(fields, ["sources", "zebra"])).toBe(false);
    expect(matchesEvery(fields, ["ources"])).toBe(false);
    expect(matchesEvery(fields, [])).toBe(true);
  });
});
