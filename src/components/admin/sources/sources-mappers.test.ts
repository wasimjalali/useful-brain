import { describe, expect, it } from "vitest";

import { isPermanentFileFailure } from "@/lib/connectors/github-tree";
import { UPLOAD_ERROR_CODES, type SourcesDocument, type SourcesDraft, type SourcesResponse } from "@/lib/contracts/sources";

import { filterRows, mapSources, syncFailureMessage } from "./sources-mappers";

const NOW = Date.UTC(2026, 8, 6, 12);

function doc(over: Partial<SourcesDocument> = {}): SourcesDocument {
  return {
    id: "d1",
    title: "Leave Policy",
    fileName: "leave-policy.md",
    department: "hr",
    readers: { kind: "everyone", names: [] },
    chunks: 4,
    updatedAt: NOW,
    effectiveDate: null,
    reviewBy: null,
    status: "active",
    ...over,
  };
}

function draft(over: Partial<SourcesDraft> = {}): SourcesDraft {
  return {
    id: "g-7d19a4e0",
    kind: "upload",
    state: "building",
    revision: 1,
    embeddedChunks: 41,
    totalChunks: 58,
    documents: 2,
    removed: 0,
    changed: 0,
    failedFiles: 1,
    canRerunChecks: false,
    ...over,
  };
}

function response(over: Partial<SourcesResponse> = {}): SourcesResponse {
  return {
    active: { id: "g-c305cf57", promotedAt: NOW, documents: 62, chunks: 787, retrieval: "hybrid" },
    draft: null,
    documents: [doc()],
    pastGenerations: [],
    history: { drafts: [], syncs: [] },
    ...over,
  };
}

it("has words for every upload code that can stop a GitHub sync", () => {
  const stopping = UPLOAD_ERROR_CODES.filter((code) => !isPermanentFileFailure(code));
  expect(stopping.filter((code) => syncFailureMessage(code) === null)).toEqual([]);
});

describe("mapSources", () => {
  it("maps the active generation", () => {
    expect(mapSources(response()).active).toEqual({
      id: "g-c305cf57",
      promotedLabel: "6 Sep 2026",
      documents: 62,
      chunks: 787,
      retrieval: "Hybrid",
    });
  });

  it("shows an empty active generation when none is promoted", () => {
    expect(mapSources(response({ active: null })).active).toMatchObject({ id: "None", documents: 0, chunks: 0 });
  });

  it("never exposes the title or file name of a private document", () => {
    const view = mapSources(
      response({ documents: [doc({ title: "Private document", fileName: "", department: null, readers: { kind: "private", names: [] } })] }),
    );
    expect(view.rows[0]).toMatchObject({ title: null, fileName: null, readers: "Private", department: "None" });
  });

  it("labels readers and departments", () => {
    const rows = mapSources(
      response({
        documents: [
          doc({ id: "a", readers: { kind: "departments", names: ["hr", "finance"] } }),
          doc({ id: "b", readers: { kind: "roles", names: ["hr_manager"] }, department: null }),
        ],
      }),
    ).rows;
    expect(rows[0]).toMatchObject({ readers: "HR, Finance", department: "HR" });
    expect(rows[1]).toMatchObject({ readers: "HR managers", department: "None" });
  });

  it("counts statuses and ignores failed files in the document count", () => {
    const view = mapSources(
      response({
        documents: [doc({ id: "a" }), doc({ id: "b", status: "draft" }), doc({ id: "c", status: "failed", errorMessage: "This file is empty." })],
      }),
    );
    expect(view.counts).toEqual({ all: 3, active: 1, draft: 1, failed: 1 });
    expect(view.rows[2]).toMatchObject({ errorMessage: "This file is empty.", chunks: null });
  });

  it("maps a building draft to its embedding progress", () => {
    expect(mapSources(response({ draft: draft({ state: "building" }) })).draft).toEqual({
      state: "building",
      id: "g-7d19a4e0",
      label: "Draft",
      embeddedChunks: 41,
      totalChunks: 58,
      summary: "Embedding 41 of 58 chunks · 2 documents · 1 failed",
    });
  });

  it("counts a building draft of one piece in the singular", () => {
    const building = draft({ state: "building", documents: 1, embeddedChunks: 0, totalChunks: 1, failedFiles: 0 });
    expect(mapSources(response({ draft: building })).draft).toMatchObject({ summary: "Embedding 0 of 1 chunk · 1 document" });
  });

  it.each([
    ["only a deletion", { documents: 0, totalChunks: 0, removed: 1 }, "1 deleted"],
    ["only new readers", { documents: 0, totalChunks: 0, changed: 2 }, "2 with new readers or dates"],
    ["a file and a deletion", { documents: 1, totalChunks: 4, removed: 1 }, "1 document, 4 chunks · 1 deleted"],
    ["one piece", { documents: 1, totalChunks: 1 }, "1 document, 1 chunk"],
    ["nothing", { documents: 0, totalChunks: 0 }, "0 documents, 0 chunks"],
  ])("says what a draft with %s changes", (_label, over, summary) => {
    expect(mapSources(response({ draft: draft({ state: "checking", failedFiles: 0, ...over }) })).draft).toMatchObject({ summary });
  });

  it("maps a draft being checked to the checking view, not a full progress bar", () => {
    expect(mapSources(response({ draft: draft({ state: "checking", totalChunks: 58 }) })).draft).toEqual({
      state: "checking",
      id: "g-7d19a4e0",
      summary: "2 documents, 58 chunks",
    });
    expect(mapSources(response({ draft: draft({ state: "checking", slowChecks: true }) })).draft).toMatchObject({ slow: true });
  });

  it.each([
    ["upload", "Draft"],
    ["reindex", "Re-index draft"],
  ] as const)("labels a building %s draft %s", (kind, label) => {
    expect(mapSources(response({ draft: draft({ kind }) })).draft).toMatchObject({ state: "building", label });
  });

  it("maps checks passed with the check results", () => {
    const view = mapSources(
      response({
        draft: draft({
          state: "checks_passed",
          totalChunks: 58,
          checks: { reconciled: true, aclLeaks: 0, liveRecall: 0.995, titleSearch: null, errorCode: null },
        }),
      }),
    );
    expect(view.draft).toEqual({
      state: "checks_passed",
      id: "g-7d19a4e0",
      summary: "2 documents, 58 chunks · reconciled · ACL leaks 0 · live recall 0.99 (floor 0.85)",
    });
  });

  it.each([
    [0.8723404255319149, "0.87"],
    [0.85, "0.85"],
    [0.29, "0.29"],
    [0.86, "0.86"],
    [1, "1.00"],
  ])("shows live recall %s as %s, rounded down, beside the floor", (liveRecall, shown) => {
    const view = mapSources(
      response({ draft: draft({ state: "checks_passed", checks: { reconciled: true, aclLeaks: 0, liveRecall, titleSearch: null, errorCode: null } }) }),
    );
    expect(view.draft).toMatchObject({ summary: expect.stringMatching(new RegExp(`live recall ${shown} \\(floor 0\\.85\\)$`)) });
  });

  it.each([
    ["says nothing about titles that weren't searched for", null, undefined],
    ["says nothing when every title came up", { searched: 10, missed: 0 }, undefined],
    ["warns about some of them", { searched: 10, missed: 2 }, "Searching by title didn't bring up 2 of the 10 documents we tried. That's common for scans and near-copies, so you can still promote."],
    ["warns about the only one", { searched: 1, missed: 1 }, "Searching by title didn't bring up the 1 document we tried. That's common for scans and near-copies, so you can still promote."],
  ])("a draft checked without the Brightwell questions %s", (_, titleSearch, warning) => {
    const view = mapSources(
      response({ draft: draft({ state: "checks_passed", totalChunks: 58, checks: { reconciled: true, aclLeaks: 0, liveRecall: null, titleSearch, errorCode: null } }) }),
    );
    expect(view.draft).toEqual({
      state: "checks_passed",
      id: "g-7d19a4e0",
      summary: "2 documents, 58 chunks · reconciled · ACL leaks 0",
      ...(warning ? { warning } : {}),
    });
  });

  it("explains a failed check from the closed code, never the raw code", () => {
    const view = mapSources(
      response({
        draft: draft({ state: "checks_failed", checks: { reconciled: true, aclLeaks: 2, liveRecall: null, titleSearch: null, errorCode: "ACL_LEAK" } }),
      }),
    );
    expect(view.draft?.state).toBe("checks_failed");
    expect(view.draft).toMatchObject({ summary: expect.not.stringContaining("ACL_LEAK") });
    expect((view.draft as { summary: string }).summary.length).toBeGreaterThan(10);
  });

  it("falls back to a generic line for an unknown code and for a failed draft", () => {
    const unknown = mapSources(
      response({ draft: draft({ state: "checks_failed", checks: { reconciled: false, aclLeaks: 0, liveRecall: null, titleSearch: null, errorCode: "WHO_KNOWS" } }) }),
    ).draft as { summary: string };
    expect(unknown.summary).toBe("The checks didn't pass.");
    const failed = mapSources(response({ draft: draft({ state: "failed" }) })).draft;
    expect(failed).toMatchObject({ state: "checks_failed", summary: "The draft couldn't be built." });
  });

  it("maps a paused check", () => {
    const view = mapSources(response({ draft: draft({ state: "checks_paused" }) }));
    expect(view.draft).toMatchObject({ state: "paused", summary: "Checks are paused for today. They resume tomorrow." });
  });

  it("names the repository a synced document came from, and finds it by that name", () => {
    const rows = mapSources(
      response({
        documents: [
          doc({ id: "gh", title: "Deploys", fileName: "docs/deploys.md", source: "brightwell-synthetic/handbook" }),
          doc({ id: "up", title: "Leave Policy", fileName: "leave-policy.md" }),
        ],
      }),
    ).rows;
    expect(rows.map((row) => row.fileName)).toEqual(["brightwell-synthetic/handbook · docs/deploys.md", "leave-policy.md"]);
    expect(filterRows(rows, "all", "handbook").map((row) => row.id)).toEqual(["gh"]);
  });

  it("keeps a synced file's link to Google Drive, never another link or a private document's", () => {
    const sourceUrl = "https://docs.google.com/document/d/leave/edit";
    const rows = mapSources(
      response({
        documents: [
          doc({ id: "a", source: "HR policies", sourceUrl }),
          doc({ id: "b", sourceUrl: "https://docs.google.com.example.com/document/d/leave" }),
          doc({ id: "c", sourceUrl, readers: { kind: "private", names: [] } }),
        ],
      }),
    ).rows;
    expect(rows.map((row) => row.originalUrl)).toEqual([sourceUrl, undefined, undefined]);
  });
});

describe("mapSources admin changes and history", () => {
  it("keeps each document's dates and flags one past its review", () => {
    const rows = mapSources(
      response({ documents: [doc({ effectiveDate: "2024-01-01", reviewBy: "2025-01-01" }), doc({ id: "d2", reviewBy: "9999-01-01" })] }),
    ).rows;
    expect(rows.map((row) => [row.dates, row.reviewOverdue])).toEqual([
      [{ effectiveDate: "2024-01-01", reviewBy: "2025-01-01" }, true],
      [{ effectiveDate: null, reviewBy: "9999-01-01" }, false],
    ]);
  });

  it("offers changes only on changeable rows with nothing pending, and keeps the current readers", () => {
    const rows = mapSources(
      response({
        documents: [
          doc({ id: "a", changeable: true, readers: { kind: "roles", names: ["hr_manager"] } }),
          doc({ id: "b", changeable: true, pendingChange: "remove" }),
          doc({ id: "c" }),
          doc({ id: "d", changeable: true, readers: { kind: "private", names: [] } }),
        ],
      }),
    ).rows;
    expect(rows.map((row) => [row.id, row.changeableReaders, row.pendingLabel])).toEqual([
      ["a", { kind: "roles", names: ["hr_manager"] }, null],
      ["b", null, "Removed in the draft"],
      ["c", null, null],
      ["d", null, null],
    ]);
  });

  it("says when checks can run again instead of the raw failure", () => {
    const lagged = mapSources(
      response({
        draft: draft({
          state: "checks_failed",
          checks: { reconciled: false, aclLeaks: 0, liveRecall: null, titleSearch: null, errorCode: "RECONCILIATION_FAILED" },
          canRerunChecks: true,
        }),
      }),
    ).draft;
    expect(lagged).toEqual({
      state: "checks_failed",
      id: "g-7d19a4e0",
      summary: "The search index hadn't caught up with the draft. Run the checks again.",
      canRerun: true,
    });
    const untested = (canRerunChecks: boolean) =>
      mapSources(
        response({
          draft: draft({
            state: "checks_failed",
            checks: { reconciled: true, aclLeaks: 0, liveRecall: null, titleSearch: null, errorCode: "RETRIEVAL_UNAVAILABLE" },
            canRerunChecks,
          }),
        }),
      ).draft;
    expect(untested(true)).toMatchObject({ summary: "Search couldn't be tested. Run the checks again in a few minutes.", canRerun: true });
    expect(untested(false)).toMatchObject({ summary: "Search couldn't be tested.", canRerun: false });
  });

  it("labels past generations by dates, and by replacement alone when the promotion predates the record", () => {
    const [known, older, short] = mapSources(
      response({
        pastGenerations: [
          { id: "g1", promotedAt: Date.UTC(2026, 8, 1), replacedAt: NOW, emptied: false, documents: 3, chunks: 9, promotedBy: "Jordan Ellis", comesBack: 2, readersChanged: 1 },
          { id: "g0", promotedAt: null, replacedAt: Date.UTC(2026, 8, 1), emptied: false, documents: 2, chunks: 5, promotedBy: null, comesBack: 0, readersChanged: 0 },
          { id: "g-1", promotedAt: Date.UTC(2026, 7, 3, 9), replacedAt: Date.UTC(2026, 7, 3, 17), emptied: true, documents: 2, chunks: 5, promotedBy: null, comesBack: 0, readersChanged: 0 },
        ],
      }),
    ).pastGenerations;
    expect(short.liveLabel).toBe("Live on 3 Aug 2026");
    expect(known.liveLabel).toBe("Live 1 Sep 2026 to 6 Sep 2026");
    expect(older.liveLabel).toBe("Replaced 1 Sep 2026");
    expect(older.promotedBy).toBeNull();
    expect(known).toMatchObject({ emptied: false, comesBack: 2, readersChanged: 1 });
    expect(short.emptied).toBe(true);
  });

  it("explains a failed draft from its code and keeps the checks code after a discard", () => {
    const model = mapSources(
      response({
        history: {
          drafts: [
            { id: "x", kind: "upload", createdAt: NOW, closedAt: NOW, outcome: "failed", errorCode: "ACL_LEAK", checksErrorCode: "ACL_LEAK" },
            { id: "y", kind: "upload", createdAt: NOW, closedAt: NOW, outcome: "discarded", errorCode: "DISCARDED", checksErrorCode: null },
          ],
          syncs: [{ id: "s", provider: "github", name: "o/r", status: "failed", errorCode: "SOMETHING_NEW", errorItem: null, skipped: 0, createdAt: NOW, finishedAt: null }],
        },
      }),
    );
    expect(model.draftHistory[0]).toMatchObject({ outcome: "Failed", tone: "danger", code: "ACL_LEAK" });
    expect(model.draftHistory[0].detail).toBeTruthy();
    expect(model.draftHistory[1]).toMatchObject({ outcome: "Discarded", tone: "neutral", detail: null, code: null });
    // An unknown sync code shows alone rather than a made-up reason.
    expect(model.syncHistory[0]).toMatchObject({ outcome: "Failed", detail: null, code: "SOMETHING_NEW", dateLabel: "6 Sep 2026" });
  });

  it("doesn't show a Drive sync that left files out as all green", () => {
    const sync = { provider: "drive" as const, name: "HR policies", status: "succeeded" as const, errorCode: null, errorItem: null, createdAt: NOW, finishedAt: NOW };
    const [left, clean] = mapSources(response({ history: { drafts: [], syncs: [{ ...sync, id: "a", skipped: 2 }, { ...sync, id: "b", skipped: 0 }] } })).syncHistory;
    expect(left).toMatchObject({ outcome: "Synced", tone: "neutral", detail: "2 files didn't sync. Settings, Documents lists them with why." });
    expect(clean).toMatchObject({ outcome: "Synced", tone: "success", detail: null });
  });
});

describe("filterRows", () => {
  const rows = mapSources(
    response({
      documents: [
        doc({ id: "a", title: "Leave Policy", fileName: "leave-policy.md" }),
        doc({ id: "b", title: "Expenses", fileName: "travel.pdf", status: "draft" }),
        doc({ id: "c", title: "Private document", fileName: "", readers: { kind: "private", names: [] } }),
      ],
    }),
  ).rows;

  it("filters by status and by title or file name, case-insensitively", () => {
    expect(filterRows(rows, "all", "").length).toBe(3);
    expect(filterRows(rows, "draft", "").map((r) => r.id)).toEqual(["b"]);
    expect(filterRows(rows, "all", "LEAVE").map((r) => r.id)).toEqual(["a"]);
    expect(filterRows(rows, "all", "travel").map((r) => r.id)).toEqual(["b"]);
  });

  it("does not match a private document by its hidden title", () => {
    expect(filterRows(rows, "all", "private")).toEqual([]);
  });
});
