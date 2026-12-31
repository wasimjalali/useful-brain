import { describe, expect, it } from "vitest";

import type { SystemRowView } from "@/lib/contracts/admin-insights-view";
import type { DriveFolderStatus } from "@/lib/contracts/drive-connector";
import type { GithubConnectorStatus } from "@/lib/contracts/github-connector";

import { connectorRows } from "./connector-rows";

const NOW = Date.UTC(2026, 11, 21, 12);
const sync = (status: "succeeded" | "failed", error: string | null = null) => ({ status, startedAt: NOW, finishedAt: NOW - 5 * 60_000, error });
const folder = (over: Partial<DriveFolderStatus> = {}): DriveFolderStatus => ({
  id: "hr", name: "HR policies", url: "https://drive.google.com/drive/folders/hr", state: "connected", readers: { kind: "everyone" },
  autoPublish: { on: false, by: null, stopped: false, held: false }, revision: 1, documents: 12, waiting: false, unsynced: false,
  rereadsWaiting: 0, nextCheckAt: null, lastSync: sync("succeeded"), lastChange: null, issues: [], ...over,
});
const draft = (outcome: "ready" | "checking", outdated = false) =>
  ({ at: NOW, changes: [], outcome, outdated, autoPublished: false }) satisfies DriveFolderStatus["lastChange"];
const repository = (over: Partial<GithubConnectorStatus> = {}): GithubConnectorStatus => ({
  status: "connected", hasToken: true, repository: "brightwell-synthetic/handbook", branch: "main", pathPrefix: "docs",
  readers: { kind: "everyone" }, revision: 1, lastSync: { status: "succeeded", errorCode: null, finishedAt: NOW - 5 * 60_000 },
  lastChange: null, draftOpen: false, unsynced: false, ...over,
});
const driveRows = (folders: DriveFolderStatus[], system: SystemRowView[] = []) =>
  connectorRows({ drive: { shareAddress: null, folders }, github: null }, system, NOW);
const SETTINGS = "/admin/overview?settings=connectors";

describe("connectorRows", () => {
  it("names a failed Drive or GitHub sync and links to Settings, where it can be fixed", () => {
    const rows = connectorRows(
      {
        drive: { shareAddress: null, folders: [folder({ lastSync: sync("failed", "No.") })] },
        github: { keyReady: true, connector: repository({ status: "needs_token" }) },
      },
      [],
      NOW,
    );
    expect(rows).toEqual([
      { id: "connector-github", name: "GitHub, handbook", status: "warning", detail: "Needs a new token", href: SETTINGS },
      { id: "connector-drive", name: "Google Drive, HR policies", status: "error", detail: "Sync failed, 5 min ago", href: SETTINGS },
    ]);
  });

  it("is healthy only when Settings shows it green", () => {
    expect(driveRows([folder()])).toMatchObject([{ name: "Google Drive", status: "ok", detail: "Up to date, 5 min ago" }]);
    const issues = [{ name: "Recording.mp4", url: "https://drive.google.com/file/d/a", reason: "This file type isn't synced." }];
    for (const quiet of [folder({ state: "paused" }), folder({ issues }), folder({ lastSync: null }), folder({ lastChange: draft("checking") })]) {
      expect(driveRows([quiet])[0]!.status).toBe("idle");
    }
    expect(driveRows([folder({ issues })])[0]!.detail).toBe("1 file didn't sync, 5 min ago");
  });

  it("leaves a waiting draft to Live documents when that says it already, and says it otherwise", () => {
    const said: SystemRowView = { id: "index-draft_ready", name: "Live documents", status: "warning", detail: "A draft is ready to promote" };
    expect(driveRows([folder({ lastChange: draft("ready") })], [said])).toMatchObject([{ status: "idle", href: "/admin/sources" }]);
    const building: SystemRowView = { ...said, id: "index-draft_in_progress", status: "ok" };
    expect(driveRows([folder({ lastChange: draft("checking", true) })], [building])).toMatchObject([
      { status: "warning", detail: "The draft has the old settings", href: "/admin/sources" },
    ]);
  });

  it("says when a connector couldn't be read, and nothing when none is connected", () => {
    expect(connectorRows({ drive: "failed", github: "failed" }, [], NOW).map((row) => [row.name, row.status, row.detail])).toEqual([
      ["GitHub", "error", "Couldn't load"],
      ["Google Drive", "error", "Couldn't load"],
    ]);
    expect(connectorRows({ drive: null, github: null }, [], NOW)).toEqual([]);
    expect(driveRows([folder({ state: "disconnected" })])).toEqual([]);
    expect(connectorRows({ drive: null, github: { keyReady: true, connector: repository({ status: "revoked" }) } }, [], NOW)).toEqual([]);
  });
});
