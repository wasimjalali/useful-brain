import { describe, expect, it } from "vitest";

import type { GithubConnectorStatus } from "@/lib/contracts/github-connector";

import type { NextStep } from "./connector-summary";
import { githubSummary, isGithubMoving } from "./github-status";

const AT = Date.UTC(2026, 11, 9);
const sync = (status: string, errorCode: string | null = null) => ({ status, errorCode, finishedAt: AT });
const change = (outcome: NonNullable<GithubConnectorStatus["lastChange"]>["outcome"]) => ({ at: AT, changes: [], outcome, outdated: false });
const connector = (over: Partial<GithubConnectorStatus> = {}): GithubConnectorStatus => ({
  status: "connected",
  hasToken: true,
  repository: "brightwell-synthetic/handbook",
  branch: "main",
  pathPrefix: "",
  readers: { kind: "everyone" },
  revision: 1,
  lastSync: sync("succeeded"),
  lastChange: change("published"),
  draftOpen: false,
  unsynced: false,
  failingSince: null,
  ...over,
});

describe("githubSummary", () => {
  it.each<[string, Partial<GithubConnectorStatus>, NextStep]>([
    ["First sync queued", { lastSync: sync("queued"), lastChange: null }, "syncing"],
    ["Syncing", { lastSync: sync("running"), draftOpen: true }, "syncing"],
    ["Checking the draft", { lastChange: change("checking"), draftOpen: true }, null],
    ["A draft is ready to promote", { lastChange: change("ready"), draftOpen: true }, "sources"],
    ["The draft can't go live", { lastChange: change("blocked"), draftOpen: true }, "sources"],
    ["Needs a new token", { status: "needs_token", lastSync: sync("failed", "TOKEN_REJECTED") }, "token"],
    ["Sync failed", { lastSync: sync("failed", "GITHUB_UNAVAILABLE"), failingSince: 1 }, "sync"],
    ["Sync stopped", { lastSync: sync("failed", "DISCARDED") }, "sync"],
    ["The draft failed", { lastChange: change("failed") }, "sync"],
    ["The draft was discarded", { lastChange: change("discarded") }, "sync"],
    ["Up to date", { lastSync: sync("no_changes") }, "sync"],
    ["Not synced yet", { lastSync: null, lastChange: null }, "sync"],
    ["Disconnected", { status: "revoked" }, "reconnect"],
    // Brain refuses a sync while any draft is open, so that draft is the next step.
    ["Up to date", { draftOpen: true }, "sources"],
    ["Not synced yet", { lastSync: null, lastChange: null, draftOpen: true }, "sources"],
    // Saved settings aren't live until a sync with them is promoted.
    ["Changes not synced yet", { unsynced: true }, "sync"],
    ["Changes not synced yet", { unsynced: true, lastSync: sync("no_changes") }, "sync"],
    ["Changes not synced yet", { unsynced: true, draftOpen: true }, "sources"],
    ["The draft has the old settings", { lastChange: { ...change("ready"), outdated: true }, draftOpen: true }, "sources"],
    ["The draft has the old settings", { lastChange: { ...change("checking"), outdated: true }, draftOpen: true }, "sources"],
    // Once it's closed, what it was made with doesn't matter.
    ["The draft was discarded", { lastChange: { ...change("discarded"), outdated: true } }, "sync"],
    ["A draft is ready to promote", { unsynced: true, lastChange: change("ready"), draftOpen: true }, "sources"],
    ["Sync failed", { unsynced: true, lastSync: sync("failed", "GITHUB_UNAVAILABLE"), failingSince: 1 }, "sync"],
  ])("says %s", (label, over, next) => {
    expect(githubSummary(connector(over))).toMatchObject({ label, next });
  });

  it("says what to do when nothing starts by itself behind an open draft", () => {
    const first = githubSummary(connector({ lastSync: null, lastChange: null, draftOpen: true }));
    expect(first.detail).toBe("Promote or discard the open draft, then press Sync now.");
    const changed = githubSummary(connector({ unsynced: true, draftOpen: true }));
    expect(changed.detail).toBe("Files already live keep the old settings. Promote or discard the open draft, then press Sync now.");
  });

  it.each([
    ["TOKEN_UNREADABLE", "The stored token couldn't be read."],
    ["SOMETHING_NEW", "SOMETHING_NEW"],
  ])("says why a sync failed (%s)", (code, reason) => {
    expect(githubSummary(connector({ lastSync: sync("failed", code) })).detail).toBe(reason);
  });
});

it("reads again only while a sync or its draft's checks run", () => {
  expect(isGithubMoving(connector({ lastSync: sync("running") }))).toBe(true);
  expect(isGithubMoving(connector({ lastChange: change("checking") }))).toBe(true);
  expect(isGithubMoving(connector())).toBe(false);
  expect(isGithubMoving(connector({ status: "revoked", lastSync: sync("running") }))).toBe(false);
});
