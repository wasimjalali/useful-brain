import { describe, expect, it } from "vitest";

import type { SystemRowView } from "@/lib/contracts/admin-insights-view";
import type { DriveFolderStatus } from "@/lib/contracts/drive-connector";
import type { GithubConnectorStatus } from "@/lib/contracts/github-connector";

import { connectorRows, datedDraft } from "./connector-rows";

const NOW = Date.UTC(2026, 11, 21, 12);
const sync = (status: "succeeded" | "failed", error: string | null = null) => ({ status, startedAt: NOW, finishedAt: NOW - 5 * 60_000, error });
const folder = (over: Partial<DriveFolderStatus> = {}): DriveFolderStatus => ({
  id: "hr", name: "HR policies", url: "https://drive.google.com/drive/folders/hr", state: "connected", readers: { kind: "everyone" },
  autoPublish: { on: false, by: null, stopped: false, held: false }, revision: 1, documents: 12, waiting: false, unsynced: false,
  failingSince: null, unpublishedSince: null, rereadsWaiting: 0, nextCheckAt: null, lastSync: sync("succeeded"), lastChange: null, issues: [], ...over,
});
const draft = (outcome: "ready" | "checking" | "blocked" | "failed", outdated = false) =>
  ({ at: NOW, changes: [], outcome, outdated, autoPublished: false }) satisfies DriveFolderStatus["lastChange"];
const repository = (over: Partial<GithubConnectorStatus> = {}): GithubConnectorStatus => ({
  status: "connected", hasToken: true, repository: "brightwell-synthetic/handbook", branch: "main", pathPrefix: "docs",
  readers: { kind: "everyone" }, revision: 1, lastSync: { status: "succeeded", errorCode: null, finishedAt: NOW - 5 * 60_000 },
  lastChange: null, draftOpen: false, unsynced: false, failingSince: null, ...over,
});
const driveRows = (folders: DriveFolderStatus[], system: SystemRowView[] = []) =>
  connectorRows({ drive: { shareAddress: null, folders }, github: null }, system, NOW);
const githubRows = (over: Partial<GithubConnectorStatus>, system: SystemRowView[] = []) =>
  connectorRows({ drive: null, github: { keyReady: true, connector: repository(over) } }, system, NOW);
const said = (rows: SystemRowView[]) => rows.map((row) => [row.name, row.status, row.detail]);
const SETTINGS = { github: "/admin/overview?settings=github", drive: "/admin/overview?settings=google-drive" };
const SOURCES = "/admin/sources";
const DAY = 86_400_000;

const FAILED = { lastSync: sync("failed", "No."), failingSince: NOW - 5 * 60_000 };
const FAILED_ROW = ["Google Drive, Sales", "error", "Sync failed, 5 min ago"];
const sales = (over: Partial<DriveFolderStatus>) => folder({ id: "sales", name: "Sales", ...over });
/** What Live documents says of an open draft that waits for an admin, whoever made it. */
const DRAFT_READY: SystemRowView = { id: "index-draft_ready", name: "Live documents", status: "warning", detail: "A draft is ready to promote", href: SOURCES };

describe("connectorRows", () => {
  it("names what's wrong with each connection and links to where it's fixed", () => {
    const rows = connectorRows(
      { drive: { shareAddress: null, folders: [sales(FAILED)] }, github: { keyReady: true, connector: repository({ status: "needs_token", failingSince: NOW }) } },
      [],
      NOW,
    );
    expect(rows).toEqual([
      { id: "connector-github-0", name: "GitHub, handbook", status: "warning", detail: "Needs a new token", href: SETTINGS.github },
      { id: "connector-drive-sales-0", name: "Google Drive, Sales", status: "error", detail: "Sync failed, 5 min ago", href: SETTINGS.drive },
    ]);
  });

  it.each<[string, Partial<DriveFolderStatus>, SystemRowView[]]>([
    ["is syncing", { lastSync: { status: "running", startedAt: NOW, finishedAt: null, error: null } }, []],
    ["has its draft checked", { lastChange: draft("checking") }, []],
    ["has a draft ready", { lastChange: draft("ready") }, [DRAFT_READY]],
    ["has a draft that can't go live", { lastChange: draft("blocked") }, [{ ...DRAFT_READY, id: "index-draft_checks_failed" }]],
  ])("still names a folder that fails while another one %s", (_, other, system) => {
    expect(said(driveRows([folder(other), sales(FAILED)], system))).toEqual([FAILED_ROW]);
  });

  it("names every folder that fails, and everything wrong with one", () => {
    expect(said(driveRows([folder(FAILED), sales(FAILED)]))).toEqual([["Google Drive, HR policies", "error", "Sync failed, 5 min ago"], FAILED_ROW]);
    expect(said(driveRows([sales({ ...FAILED, unsynced: true })]))).toEqual([FAILED_ROW, ["Google Drive, Sales", "warning", "Changes not synced yet"]]);
  });

  it.each<[string, Partial<GithubConnectorStatus>, unknown[]]>([
    ["a failed sync", { failingSince: NOW - 5 * 60_000 }, ["GitHub, handbook", "error", "Sync failed, 5 min ago"]],
    ["a refused token", { status: "needs_token", failingSince: NOW }, ["GitHub, handbook", "warning", "Needs a new token"]],
    ["changes that aren't synced", { unsynced: true }, ["GitHub, handbook", "warning", "Changes not synced yet"]],
    ["a first sync nobody started", { lastSync: null }, ["GitHub, handbook", "warning", "Not synced yet"]],
  ])("still names GitHub's %s while an upload draft waits", (_, over, row) => {
    expect(said(githubRows({ ...over, draftOpen: true }, [DRAFT_READY]))).toEqual([row]);
  });

  it("keeps a failure while the next sync runs, and says how long it's been", () => {
    const retrying = { failingSince: NOW - 3 * DAY, lastSync: { status: "running" as const, startedAt: NOW, finishedAt: null, error: null } };
    expect(said(driveRows([sales(retrying)]))).toEqual([["Google Drive, Sales", "error", "Hasn't synced since it failed 3 days ago"]]);
    expect(driveRows([sales(retrying)])[0]!.moving).toBe(true);
  });

  it("doesn't call a sync failed when discarding its draft ended it", () => {
    const rows = [
      ...driveRows([folder({ lastSync: sync("failed", "The draft was discarded.") })]),
      ...githubRows({ lastSync: { status: "failed", errorCode: "DISCARDED", finishedAt: NOW - 5 * 60_000 } }),
    ];
    expect(said(rows)).toEqual([["Google Drive", "idle", "Sync stopped, 5 min ago"], ["GitHub", "idle", "Sync stopped, 5 min ago"]]);
  });

  it("counts the files that didn't sync over all folders, in one quiet row that leads to them", () => {
    const files = (count: number) => ({ issues: Array.from({ length: count }, (_, index) => ({ name: `${index}.mp4`, url: "https://drive.google.com/file/d/a", reason: "This file type isn't synced." })) });
    expect(driveRows([folder(files(1)), sales(files(3))])).toEqual([
      { id: "connector-drive-left-out", name: "Google Drive", status: "idle", detail: "4 files in 2 folders didn't sync", href: SETTINGS.drive },
    ]);
    expect(said(driveRows([folder(), sales(files(1))]))).toEqual([["Google Drive, Sales", "idle", "1 file didn't sync"]]);
    expect(said(driveRows([folder(files(2)), sales(FAILED)]))).toEqual([FAILED_ROW, ["Google Drive, HR policies", "idle", "2 files didn't sync"]]);
  });

  it("says when what Drive changed has waited a day, also between two drafts", () => {
    expect(said(driveRows([sales({ unpublishedSince: NOW - DAY + 1 })]))).toEqual([["Google Drive", "ok", "Up to date, checked 5 min ago"]]);
    const waiting = driveRows([sales({ unpublishedSince: NOW - 2 * DAY, lastChange: { ...draft("ready"), outcome: "discarded" } })]);
    expect(waiting).toMatchObject([{ name: "Google Drive, Sales", status: "warning", detail: "Changes found 2 days ago aren't live yet", href: SOURCES }]);
  });

  it("counts a ready draft once however long it waits, and says how old its changes are", () => {
    const ready = sales({ unpublishedSince: NOW - 2 * DAY, lastChange: draft("ready") });
    const rows = (folders: DriveFolderStatus[]) => {
      const drive = { shareAddress: null, folders };
      return said([...datedDraft([DRAFT_READY], drive, NOW), ...connectorRows({ drive, github: null }, [DRAFT_READY], NOW)].filter((row) => row.status !== "idle"));
    };
    expect(rows([ready])).toEqual([["Live documents", "warning", "A draft is ready to promote, with changes found 2 days ago"]]);
    // Someone else's draft: the folder's change isn't in it.
    expect(rows([sales({ unpublishedSince: NOW - 2 * DAY })])).toEqual([
      ["Live documents", "warning", "A draft is ready to promote"],
      ["Google Drive, Sales", "warning", "Changes found 2 days ago aren't live yet"],
    ]);
  });

  it("leaves a waiting draft to Live documents when that says it already, and says it otherwise", () => {
    expect(said(driveRows([sales({ lastChange: draft("ready") })], [DRAFT_READY]))).toEqual([["Google Drive", "idle", "A draft is ready to promote"]]);
    expect(driveRows([sales({ lastChange: draft("ready") })])).toMatchObject([{ status: "warning", detail: "A draft is ready to promote", href: SOURCES }]);
    // Live documents doesn't know this one.
    expect(driveRows([sales({ lastChange: draft("ready", true) })], [DRAFT_READY])).toMatchObject([
      { status: "warning", detail: "The draft has the old settings", href: SOURCES },
    ]);
  });

  it("names a draft that failed until a later check finds nothing to change", () => {
    const failed = { lastChange: draft("failed") };
    expect(driveRows([sales(failed)])).toMatchObject([{ status: "error", detail: "The draft failed", href: SETTINGS.drive }]);
    const settled = { ...failed, lastSync: { status: "no_changes" as const, startedAt: NOW, finishedAt: NOW - 5 * 60_000, error: null } };
    expect(said(driveRows([sales(settled)]))).toEqual([["Google Drive", "ok", "Up to date, checked 5 min ago"]]);
  });

  it("names a draft that can't go live, unless Live documents does: while that only says it's building, it doesn't", () => {
    const row = [{ status: "error", detail: "The draft can't go live", href: SOURCES }];
    const building: SystemRowView = { ...DRAFT_READY, id: "index-draft_in_progress", status: "ok", detail: "Building a draft" };
    expect(driveRows([sales({ lastChange: draft("blocked") })])).toMatchObject(row);
    expect(driveRows([sales({ lastChange: draft("blocked") })], [building])).toMatchObject(row);
  });

  it("doesn't count changes as unsynced while a sync or an open draft is bringing them", () => {
    const problems = (over: Partial<DriveFolderStatus>) => driveRows([sales({ unsynced: true, ...over })], [DRAFT_READY]).filter((row) => row.status !== "idle");
    expect(problems({})).toHaveLength(1);
    expect(problems({ lastSync: { status: "running", startedAt: NOW, finishedAt: null, error: null } })).toEqual([]);
    for (const outcome of ["checking", "ready", "blocked"] as const) expect(problems({ lastChange: draft(outcome) })).toEqual([]);
  });

  it("says where a connector with nothing wrong stands: green when it's up to date, grey while something is on its way", () => {
    expect(driveRows([folder()])).toEqual([{ id: "connector-drive", name: "Google Drive", status: "ok", detail: "Up to date, checked 5 min ago" }]);
    expect(driveRows([folder({ lastChange: draft("checking") })])).toEqual([
      { id: "connector-drive", name: "Google Drive", status: "idle", detail: "Checking the draft", moving: true },
    ]);
    expect(driveRows([folder(), sales({ state: "paused" })])).toMatchObject([{ name: "Google Drive, Sales", status: "idle", detail: "Paused", href: SETTINGS.drive }]);
  });

  it("says when a connector couldn't be read, and nothing when none is connected", () => {
    expect(said(connectorRows({ drive: "failed", github: "failed" }, [], NOW))).toEqual([
      ["GitHub", "error", "Couldn't load"],
      ["Google Drive", "error", "Couldn't load"],
    ]);
    expect(connectorRows({ drive: null, github: null }, [], NOW)).toEqual([]);
    expect(driveRows([folder({ state: "disconnected" })])).toEqual([]);
    expect(githubRows({ status: "revoked" })).toEqual([]);
  });
});
