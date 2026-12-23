import { describe, expect, it } from "vitest";

import type { DriveFolderStatus } from "@/lib/contracts/drive-connector";

import { changeCounts, disconnectBody, folderLine, folderSummary, isMoving } from "./drive-status";

const AT = Date.UTC(2026, 11, 9);
const sync = (status: "queued" | "running" | "succeeded" | "no_changes" | "failed", error: string | null = null) => ({
  status,
  startedAt: AT,
  finishedAt: null,
  error,
});
const change = (outcome: "checking" | "ready" | "published" | "blocked" | "discarded") => ({
  at: AT,
  changes: [],
  outcome,
  autoPublished: false,
});
const folder = (over: Partial<DriveFolderStatus> = {}): DriveFolderStatus => ({
  id: "f1",
  name: "HR policies",
  url: "https://drive.google.com/drive/folders/f1",
  state: "connected",
  readers: { kind: "everyone" },
  autoPublish: { on: false, by: null, stopped: false },
  revision: 1,
  documents: 12,
  waiting: false,
  nextCheckAt: null,
  lastSync: sync("succeeded"),
  lastChange: change("published"),
  issues: [],
  ...over,
});

describe("folderSummary", () => {
  it.each<[string, Partial<DriveFolderStatus>, boolean]>([
    ["First sync queued", { documents: 0, lastChange: null, lastSync: sync("queued") }, false],
    ["First sync running", { documents: 0, lastChange: null, lastSync: sync("running") }, false],
    ["Syncing", { lastSync: sync("running") }, false],
    ["Checking the draft", { lastChange: change("checking") }, false],
    ["A draft is ready to promote", { lastChange: change("ready") }, true],
    // Its own open draft isn't "another draft", and a pause doesn't hide it.
    ["A draft is ready to promote", { lastChange: change("ready"), waiting: true, state: "paused" }, true],
    ["The draft can't go live", { lastChange: change("blocked") }, true],
    ["The draft was discarded", { lastChange: change("discarded") }, false],
    ["Up to date", {}, false],
    ["Up to date", { lastSync: sync("no_changes"), lastChange: change("discarded") }, false],
    ["Sync failed", { lastSync: sync("failed", "Google Drive didn't answer.") }, false],
    ["Waiting for another draft", { waiting: true }, true],
    // Pausing ends a running sync as failed: that's not a failure to act on.
    ["Paused", { state: "paused", lastSync: sync("failed", "Stopped because the folder was paused.") }, false],
    ["Disconnected", { state: "disconnected", lastSync: sync("running") }, false],
    ["Not synced yet", { lastSync: null, lastChange: null }, false],
  ])("says %s", (label, over, inSources) => {
    expect(folderSummary(folder(over))).toMatchObject({ label, inSources });
  });

  it("gives a failed sync's reason", () => {
    expect(folderSummary(folder({ lastSync: sync("failed", "Google Drive didn't answer.") })).detail).toBe("Google Drive didn't answer.");
  });
});

it("reads again only while a sync or its draft's checks run", () => {
  expect(isMoving(folder({ lastSync: sync("queued") }))).toBe(true);
  expect(isMoving(folder({ lastChange: change("checking") }))).toBe(true);
  expect(isMoving(folder({ lastChange: change("ready") }))).toBe(false);
  expect(isMoving(folder({ state: "disconnected", lastSync: sync("running") }))).toBe(false);
});

it("counts changes and files in plain words", () => {
  const file = (kind: "added" | "changed" | "removed") => ({ kind, name: kind });
  expect(changeCounts([file("added"), file("removed"), file("added"), file("changed")])).toBe("2 added, 1 changed and 1 removed");
  expect(changeCounts([file("removed")])).toBe("1 removed");
  const issue = { name: "a", url: "https://drive.google.com/a", reason: "r" };
  expect(folderLine(folder({ issues: [issue] }))).toBe("Up to date · 1 file didn't sync");
  expect(folderLine(folder({ state: "paused" }))).toBe("12 documents");
});

it("says what a disconnect keeps, by how many documents are live", () => {
  expect(disconnectBody(12)).toBe(
    "Syncing stops. The 12 documents already synced stay live and stop updating. Delete them in Sources if they shouldn't be used.",
  );
  expect(disconnectBody(1)).toContain("The 1 document already synced stays live");
  expect(disconnectBody(0)).toBe("Syncing stops. No documents from this folder are live.");
});
