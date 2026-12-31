import { describe, expect, it } from "vitest";

import type { DriveFolderStatus } from "@/lib/contracts/drive-connector";

import type { NextStep } from "./connector-summary";

import { changeCounts, disconnectNote, driveOverview, folderLine, folderSummary, HELD, isMoving } from "./drive-status";

const AT = Date.UTC(2026, 11, 9);
const sync = (status: "queued" | "running" | "succeeded" | "no_changes" | "failed", error: string | null = null) => ({
  status,
  startedAt: AT,
  finishedAt: null,
  error,
});
const change = (outcome: "checking" | "ready" | "published" | "blocked" | "failed" | "discarded") => ({
  at: AT,
  changes: [],
  outcome,
  outdated: false,
  autoPublished: false,
});
const folder = (over: Partial<DriveFolderStatus> = {}): DriveFolderStatus => ({
  id: "f1",
  name: "HR policies",
  url: "https://drive.google.com/drive/folders/f1",
  state: "connected",
  readers: { kind: "everyone" },
  autoPublish: { on: false, by: null, stopped: false, held: false },
  revision: 1,
  documents: 12,
  waiting: false,
  unsynced: false,
  failingSince: null,
  unpublishedSince: null,
  rereadsWaiting: 0,
  nextCheckAt: null,
  lastSync: sync("succeeded"),
  lastChange: change("published"),
  issues: [],
  ...over,
});

describe("folderSummary", () => {
  it.each<[string, Partial<DriveFolderStatus>, NextStep]>([
    ["First sync queued", { documents: 0, lastChange: null, lastSync: sync("queued") }, "syncing"],
    ["First sync running", { documents: 0, lastChange: null, lastSync: sync("running") }, "syncing"],
    ["Syncing", { lastSync: sync("running") }, "syncing"],
    ["Checking the draft", { lastChange: change("checking") }, null],
    ["A draft is ready to promote", { lastChange: change("ready") }, "sources"],
    // Its own open draft isn't "another draft", and a pause doesn't hide it.
    ["A draft is ready to promote", { lastChange: change("ready"), waiting: true, state: "paused" }, "sources"],
    ["The draft can't go live", { lastChange: change("blocked") }, "sources"],
    // A draft that failed and closed leaves nothing in Sources to act on.
    ["The draft failed", { lastChange: change("failed") }, "sync"],
    ["The draft was discarded", { lastChange: change("discarded") }, "sync"],
    ["Up to date", {}, "sync"],
    ["Up to date", { lastSync: sync("no_changes"), lastChange: change("discarded") }, "sync"],
    ["Sync failed", { lastSync: sync("failed", "Google Drive didn't answer."), failingSince: AT }, "sync"],
    // Discarding its draft ends a running sync: the folder is fine.
    ["Sync stopped", { lastSync: sync("failed", "The draft was discarded.") }, "sync"],
    ["Waiting for another draft", { waiting: true }, "sources"],
    ["Waiting for another draft", { waiting: true, lastSync: sync("failed", "Google Drive didn't answer.") }, "sources"],
    // Pausing ends a running sync as failed: that's not a failure to act on.
    ["Paused", { state: "paused", lastSync: sync("failed", "Stopped because the folder was paused.") }, "resume"],
    ["Paused", { state: "paused", lastSync: sync("running") }, "resume"],
    ["The draft has the old settings", { lastChange: { ...change("ready"), outdated: true } }, "sources"],
    ["The draft has the old settings", { lastChange: { ...change("checking"), outdated: true } }, "sources"],
    ["Paused, changes not synced yet", { state: "paused", unsynced: true }, "resume"],
    // New readers aren't live until the next sync is published.
    ["Changes not synced yet", { unsynced: true }, "sync"],
    ["Waiting for another draft", { unsynced: true, waiting: true }, "sources"],
    ["Disconnected", { state: "disconnected", lastSync: sync("running") }, "reconnect"],
    ["Not synced yet", { lastSync: null, lastChange: null }, "sync"],
  ])("says %s", (label, over, next) => {
    expect(folderSummary(folder(over))).toMatchObject({ label, next });
  });

  it("says why a folder that may publish by itself waits after a rollback", () => {
    const autoPublish = { on: true, by: "Jordan Ellis", stopped: false, held: true };
    expect(folderSummary(folder({ autoPublish, lastChange: change("ready") })).detail).toBe(HELD);
    expect(folderSummary(folder({ autoPublish, lastChange: change("checking") })).detail).toMatch(/You can promote it/);
  });

  it.each([
    ["ready", /still open in Sources/],
    ["blocked", /still open in Sources/],
    ["failed", /^12 documents still live, not updating\.$/],
    ["published", /^12 documents still live, not updating\.$/],
  ] as const)("points a disconnected folder's admin to its last draft only while it's open (%s)", (outcome, detail) => {
    expect(folderSummary(folder({ state: "disconnected", lastChange: change(outcome) })).detail).toMatch(detail);
  });

  it("says a paused folder's live files keep the old readers", () => {
    expect(folderSummary(folder({ state: "paused", unsynced: true })).detail).toBe(
      "Nothing syncs until you resume it. Files already live keep the old readers.",
    );
  });

  it("isn't up to date while files in the folder didn't sync", () => {
    const issue = { name: "Recording.mp4", url: "https://drive.google.com/a", reason: "r" };
    const synced = { ...sync("succeeded"), finishedAt: AT };
    const summary = folderSummary(folder({ issues: [issue, issue], lastSync: synced }));
    expect(summary).toMatchObject({ label: "2 files didn't sync", tone: "muted", detail: "Everything else in the folder is up to date.", next: "sync" });
    // Beside a folder with nothing left out, it's the one named.
    const fine = folder({ id: "fine", name: "Fine", lastSync: synced });
    expect(driveOverview([fine, folder({ id: "left", name: "Left", issues: [issue], lastSync: synced })])).toMatchObject({ subject: "Left" });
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
  const synced = { ...sync("succeeded"), finishedAt: AT };
  expect(folderLine(folder({ issues: [issue], lastSync: synced }), AT + 2 * 3_600_000)).toBe("1 file didn't sync, 2 hours ago");
  expect(folderLine(folder({ issues: [issue], state: "paused" }), AT)).toBe("Paused · 1 file didn't sync");
  expect(folderLine(folder({ state: "paused" }), AT)).toBe("Paused");
});

it("says what a disconnect keeps, by how many documents are live", () => {
  expect(disconnectNote(12)).toBe("Stops syncing. The 12 documents already synced stay live until you delete them in Sources.");
  expect(disconnectNote(1)).toContain("The 1 document already synced stays live until you delete it in Sources.");
  expect(disconnectNote(0)).toBe("Stops syncing.");
});

describe("driveOverview", () => {
  const at = (hoursAgo: number) => ({ ...sync("succeeded"), finishedAt: AT - hoursAgo * 3_600_000 });
  const old = folder({ id: "old", name: "Old", lastSync: at(3) });
  const fresh = folder({ id: "fresh", name: "Fresh", lastSync: at(1) });
  const gone = folder({ id: "gone", name: "Gone", state: "disconnected" });

  it("is about the only connected folder, or nothing", () => {
    expect(driveOverview([gone])).toBeNull();
    expect(driveOverview([gone, fresh])).toMatchObject({ subject: "Fresh", ids: ["fresh"] });
  });

  it("speaks for all of them when none needs an admin, as fresh as the oldest check, and syncs every one", () => {
    const paused = folder({ id: "paused", name: "Paused", state: "paused" });
    const all = driveOverview([fresh, paused, old]);
    expect(all).toMatchObject({ subject: "3 folders", summary: { label: "Up to date", at: AT - 3 * 3_600_000, next: "sync" }, extra: "1 paused", ids: ["fresh", "old"] });
    expect(driveOverview([fresh, old])).toMatchObject({ extra: null });
    // Nothing but paused folders: the line itself says so.
    expect(driveOverview([paused, { ...paused, id: "too" }])).toMatchObject({ summary: { label: "Paused" }, extra: null });
  });

  it("names a paused folder whose live files keep the old readers, with Resume right there", () => {
    const paused = folder({ id: "paused", name: "Payroll", state: "paused", unsynced: true });
    expect(driveOverview([fresh, paused])).toMatchObject({
      subject: "Payroll",
      summary: { tone: "warning", detail: "Nothing syncs until you resume it. Files already live keep the old readers.", next: "resume" },
      extra: null,
      ids: ["paused"],
    });
    expect(folderLine(paused, AT)).toBe("Paused, changes not synced yet");
  });

  it("names the folder that needs an admin most", () => {
    const failed = folder({ id: "failed", name: "Failed", lastSync: sync("failed", "No."), failingSince: AT });
    const waiting = folder({ id: "waiting", name: "Waiting", waiting: true });
    const ready = folder({ id: "ready", name: "Ready", lastChange: change("ready") });
    expect(driveOverview([fresh, waiting, failed])).toMatchObject({ subject: "Failed", summary: { next: "sync" } });
    expect(driveOverview([fresh, waiting, failed, ready])).toMatchObject({ subject: "Ready", summary: { next: "sources" } });
  });
});
