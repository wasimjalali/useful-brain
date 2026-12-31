"use client";

import type { ReactNode } from "react";

import { DriveLink } from "@/components/drive-link";
import { ConnectedAppsView } from "@/components/settings/connected-apps";
import { ConnectorHeader, FormEnd, NextButton, SummaryLine } from "@/components/settings/connector-parts";
import { ConnectorList, type ConnectorRow } from "@/components/settings/connectors-section";
import { driveOverview, folderSummary } from "@/components/settings/drive-status";
import { DriveConnectSteps, FolderList, FolderView, type DriveDraft, type FolderActions } from "@/components/settings/drive-views";
import { GithubConnectSteps, GithubView, newGithubDraft, type GithubDraft } from "@/components/settings/github-connector";
import { githubSummary } from "@/components/settings/github-status";
import type { SourceListing, SourceOption } from "@/components/settings/source-picker";
import { DRIVE_COPY, type DriveFolderStatus } from "@/lib/contracts/drive-connector";
import { GITHUB_COPY, type GithubConnectorStatus, type GithubRepositoryOption } from "@/lib/contracts/github-connector";
import type { SettingsConnector } from "@/lib/contracts/settings-view";
import { Button } from "@/ui/button";
import { DIALOG_PANEL } from "@/ui/dialog";

const noop = () => {};
const ADDRESS = "drive-sync@brightwell-synthetic.iam.gserviceaccount.com";
const AT = Date.UTC(2026, 11, 9, 9, 30);

const PUBLISHED: DriveFolderStatus = {
  id: "hr",
  name: "HR policies",
  url: "https://drive.google.com/drive/folders/hr",
  state: "connected",
  readers: { kind: "everyone" },
  autoPublish: { on: true, by: "Jordan Ellis", stopped: false, held: false },
  revision: 4,
  documents: 12,
  waiting: false,
  unsynced: false,
  failingSince: null,
  unpublishedSince: null,
  rereadsWaiting: 0,
  nextCheckAt: AT + 3_600_000,
  lastSync: { status: "succeeded", startedAt: AT, finishedAt: AT, error: null },
  lastChange: {
    at: AT,
    outcome: "published",
    outdated: false,
    autoPublished: true,
    changes: [
      { kind: "changed", name: "Leave policy" },
      { kind: "changed", name: "Expenses policy" },
      { kind: "added", name: "Parental leave FAQ" },
      { kind: "added", name: "Holiday calendar 2027.pdf" },
      { kind: "added", name: "Benefits overview.xlsx" },
      { kind: "removed", name: "Holiday calendar 2025.pdf" },
    ],
  },
  issues: [
    {
      name: "All hands recording.mp4",
      url: "https://drive.google.com/file/d/recording/view",
      reason: "This file type isn't synced. Use a Google Doc or Sheet, PDF, Word, Excel, CSV, text or an image.",
    },
  ],
};

const READY: DriveFolderStatus = {
  ...PUBLISHED,
  id: "eng",
  name: "Engineering runbooks",
  readers: { kind: "departments", names: ["engineering"] },
  autoPublish: { on: true, by: "Priya Shah", stopped: true, held: false },
  lastChange: { at: AT, outcome: "ready", outdated: false, autoPublished: false, changes: [] },
  issues: [],
};

const FAILED: DriveFolderStatus = {
  ...PUBLISHED,
  id: "sales",
  name: "Sales playbooks",
  readers: { kind: "departments", names: ["sales"] },
  autoPublish: { on: false, by: null, stopped: false, held: false },
  failingSince: AT,
  lastSync: {
    status: "failed",
    startedAt: AT,
    finishedAt: AT,
    error: "Useful Brain can't open this folder any more. Share it with the share address again. Nothing was removed.",
  },
  lastChange: null,
  issues: [],
};

const FOLDERS: DriveFolderStatus[] = [
  PUBLISHED,
  READY,
  FAILED,
  { ...PUBLISHED, id: "support", name: "Support macros", state: "paused", issues: [] },
  { ...PUBLISHED, id: "old", name: "Old onboarding", state: "disconnected", documents: 3 },
];

const NOW = AT + 2 * 3_600_000;

const ACTIONS: FolderActions = {
  onPause: noop,
  onDisconnect: noop,
  onEditing: noop,
  onReaders: noop,
  onAutoPublish: noop,
};

const REPOSITORY: GithubConnectorStatus = {
  status: "connected",
  hasToken: true,
  repository: "brightwell-synthetic/handbook",
  branch: "main",
  pathPrefix: "docs",
  readers: { kind: "departments", names: ["engineering"] },
  revision: 3,
  lastSync: { status: "no_changes", errorCode: null, finishedAt: AT },
  lastChange: {
    at: AT - 86_400_000,
    outcome: "published",
    outdated: false,
    changes: [
      { kind: "added", name: "docs/engineering/on-call.md" },
      { kind: "changed", name: "docs/engineering/deploys.md" },
      { kind: "removed", name: "docs/engineering/old-runbook.md" },
    ],
  },
  draftOpen: false,
  unsynced: false,
  failingSince: null,
};

const REPOSITORIES: GithubRepositoryOption[] = [
  { repository: "brightwell-synthetic/handbook", defaultBranch: "main", private: true },
  { repository: "brightwell-synthetic/runbooks", defaultBranch: "main", private: true },
  { repository: "brightwell-synthetic/public-docs", defaultBranch: "main", private: false },
];
const listed = (repositories: GithubRepositoryOption[]): SourceListing => ({
  status: "ready",
  options: repositories.map((item) => ({ value: item.repository, title: item.repository })),
  more: false,
});
// Shaped like a token and never one: the field only shows dots.
const TOKEN = `github_pat_${"x".repeat(24)}`;
const DRAFT: GithubDraft = { ...newGithubDraft(null), token: TOKEN };
const PICKED: GithubDraft = {
  ...DRAFT,
  picked: { value: REPOSITORIES[0]!.repository, title: REPOSITORIES[0]!.repository },
  branch: "main",
};

const SHARED: SourceOption[] = [
  { value: "https://drive.google.com/drive/folders/hr", title: "HR policies", note: "Shared by Jordan Ellis" },
  { value: "https://drive.google.com/drive/folders/eng", title: "Engineering runbooks", note: "Shared by Priya Shah" },
];

const APP_ACCESS = {
  url: "https://brain.brightwell.example/mcp",
  apps: [
    { id: "claude", name: "Claude", host: "claude.ai", connectedAt: NOW, lastUsedAt: NOW - 2 * 3_600_000 },
    { id: "chatgpt", name: "ChatGPT", host: "chatgpt.com", connectedAt: NOW, lastUsedAt: NOW - 26 * 3_600_000 },
    // Calls itself Claude from somewhere else, so it gets the plug.
    { id: "other", name: "Claude", host: "localhost", connectedAt: NOW, lastUsedAt: NOW - 72 * 3_600_000 },
  ],
};

/** A view at the width the Settings window gives it. */
function Panel({ name, phone = false, children }: { name: string; phone?: boolean; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs text-muted-foreground">{name}</span>
      <div className={`flex ${phone ? "w-86 px-4" : "w-138 px-6"} max-w-full flex-col gap-4 py-5 ${DIALOG_PANEL}`}>{children}</div>
    </div>
  );
}

const CONNECTORS: SettingsConnector[] = [
  { id: "uploads", name: "Uploads", description: "Add files in Sources · 65 documents", status: "active" },
  { id: "support-desk", name: "Support desk", description: "Creates tickets, each one needs your approval", status: "connected" },
  { id: "github", name: "GitHub", description: "Bring in files from a repository. They go live once you promote them in Sources.", status: "connected", connectable: true },
  {
    id: "google-drive",
    name: "Google Drive",
    description: "Keep documents from shared folders up to date",
    status: "connected",
    connectable: true,
  },
];

function List({ github, folders }: { github: GithubConnectorStatus | null; folders: DriveFolderStatus[] }) {
  const overview = driveOverview(folders);
  const row = (connection: Omit<NonNullable<ConnectorRow["connection"]>, "now"> | null): ConnectorRow => ({
    connection: connection && { ...connection, now: NOW },
    busy: false,
    onNext: noop,
  });
  return (
    <ConnectorList
      connectors={CONNECTORS}
      onOpen={noop}
      onSetSupportDesk={async () => null}
      returnTo={null}
      rows={{
        github: row(github && { subject: "handbook", summary: githubSummary(github) }),
        "google-drive": row(overview && { subject: overview.subject, summary: overview.summary, extra: overview.extra }),
      }}
    />
  );
}

function Github({ connector, editing = null }: { connector: GithubConnectorStatus; editing?: "readers" | null }) {
  const summary = githubSummary(connector);
  return (
    <>
      <ConnectorHeader
        action={<NextButton busy={false} next={summary.next} onNext={noop} variant="primary" />}
        backLabel="Connectors"
        detail={summary.detail}
        id="github"
        line={<SummaryLine now={NOW} summary={summary} />}
        onBack={noop}
        title="GitHub"
      />
      <GithubView
        busy={false}
        connector={connector}
        editing={editing}
        onDisconnect={noop}
        onEditing={noop}
        onTarget={noop}
        onToken={noop}
        problem={null}
      />
    </>
  );
}

function GithubConnect({ draft, listing, repositories = [] }: { draft: GithubDraft; listing: SourceListing; repositories?: GithubRepositoryOption[] }) {
  return (
    <>
      <ConnectorHeader backLabel="Connectors" id="github" onBack={noop} title="GitHub" />
      <GithubConnectSteps draft={draft} listing={listing} onDraft={noop} onRetry={noop} repositories={repositories} />
      <FormEnd disabled={draft.picked === null} submitLabel="Connect and sync" />
    </>
  );
}

function DriveConnect({ draft, options, linkError }: { draft: DriveDraft; options: SourceOption[]; linkError?: string }) {
  return (
    <>
      <ConnectorHeader backLabel="Connectors" id="google-drive" onBack={noop} title="Google Drive" />
      <DriveConnectSteps
        draft={draft}
        listing={{ status: "ready", options, more: false }}
        onDraft={noop}
        onRetry={noop}
        onRetryQuery={linkError ? noop : undefined}
        queryError={linkError}
        queryNote={linkError ? "" : undefined}
        shareAddress={ADDRESS}
        shown={options}
      />
      <FormEnd disabled submitLabel="Connect and sync" />
    </>
  );
}

/** The only folder: Add a folder sits beside its next step. */
function Folder({ folder }: { folder: DriveFolderStatus }) {
  const summary = folderSummary(folder);
  return (
    <>
      <ConnectorHeader
        action={
          <>
            <Button size={32}>Add a folder</Button>
            <NextButton busy={false} next={summary.next} onNext={noop} variant="primary" />
          </>
        }
        aside={<DriveLink name={folder.name} url={folder.url} />}
        backLabel="Google Drive"
        detail={summary.detail}
        id="google-drive"
        line={<SummaryLine now={NOW} summary={summary} />}
        onBack={noop}
        title={folder.name}
      />
      <FolderView actions={ACTIONS} busy={false} editing={false} folder={folder} problem={null} shareAddress={ADDRESS} />
    </>
  );
}

const NO_READERS = { scope: null, groups: [] };

/** The connectors' views, still: the section itself loads from Brain. */
export function ConnectorSamples() {
  return (
    <>
      <Panel name="Account, Claude and ChatGPT">
        <ConnectedAppsView access={APP_ACCESS} now={NOW} onDisconnect={noop} />
      </Panel>
      <Panel name="Account, Claude and ChatGPT on a phone" phone>
        <ConnectedAppsView access={APP_ACCESS} now={NOW} onDisconnect={noop} />
      </Panel>
      <Panel name="Connectors, up to date and a draft to promote">
        <List folders={[PUBLISHED, READY]} github={REPOSITORY} />
      </Panel>
      <Panel name="Connectors, a refused token and a first sync">
        <List
          folders={[{ ...PUBLISHED, documents: 0, lastChange: null, lastSync: { status: "running", startedAt: AT, finishedAt: null, error: null } }]}
          github={{ ...REPOSITORY, status: "needs_token" }}
        />
      </Panel>
      <Panel name="Connectors, a failed sync and nothing connected">
        <List folders={[]} github={{ ...REPOSITORY, failingSince: AT, lastSync: { status: "failed", errorCode: "GITHUB_UNAVAILABLE", finishedAt: AT } }} />
      </Panel>
      <Panel name="Connectors, readers changed but not live, and a paused folder">
        <List
          folders={[PUBLISHED, { ...PUBLISHED, id: "support", name: "Support macros", state: "paused" }]}
          github={{ ...REPOSITORY, unsynced: true }}
        />
      </Panel>
      <Panel name="Connectors, a draft with the old settings, and a paused folder with new readers">
        <List
          folders={[PUBLISHED, { ...PUBLISHED, id: "support", name: "Support macros", state: "paused", unsynced: true }]}
          github={{ ...REPOSITORY, draftOpen: true, lastChange: { ...REPOSITORY.lastChange!, outcome: "ready", outdated: true } }}
        />
      </Panel>
      <Panel name="GitHub, connect: before the token">
        <GithubConnect draft={newGithubDraft(null)} listing={{ status: "idle" }} />
      </Panel>
      <Panel name="GitHub, connect: reading the repositories">
        <GithubConnect draft={DRAFT} listing={{ status: "loading" }} />
      </Panel>
      <Panel name="GitHub, connect: a repository picked, more options open">
        <GithubConnect draft={{ ...PICKED, more: true }} listing={listed(REPOSITORIES)} repositories={REPOSITORIES} />
      </Panel>
      <Panel name="GitHub, connect: the token was refused">
        <GithubConnect draft={DRAFT} listing={{ status: "failed", message: GITHUB_COPY.tokenRefused, retry: false }} />
      </Panel>
      <Panel name="GitHub, connected">
        <Github connector={REPOSITORY} />
      </Panel>
      <Panel name="GitHub, changes not synced yet behind an open draft">
        <Github connector={{ ...REPOSITORY, lastChange: null, draftOpen: true, unsynced: true }} />
      </Panel>
      <Panel name="GitHub, editing the readers in place">
        <Github connector={{ ...REPOSITORY, lastChange: null }} editing="readers" />
      </Panel>
      <Panel name="Google Drive, connect: folders shared with the address">
        <DriveConnect draft={{ query: "", picked: SHARED[0]!, choice: NO_READERS }} options={SHARED} />
      </Panel>
      <Panel name="Google Drive, connect: nothing shared yet">
        <DriveConnect draft={{ query: "", picked: null, choice: NO_READERS }} options={[]} />
      </Panel>
      <Panel name="Google Drive, connect: a pasted link that isn't shared">
        <DriveConnect draft={{ query: SHARED[0]!.value, picked: null, choice: NO_READERS }} linkError={DRIVE_COPY.notShared} options={[]} />
      </Panel>
      <Panel name="Google Drive, folders">
        <ConnectorHeader
          action={
            <Button onClick={noop} size={32}>
              Add a folder
            </Button>
          }
          backLabel="Connectors"
          id="google-drive"
          line={<span className="text-xs leading-4 text-foreground-3">4 folders</span>}
          onBack={noop}
          title="Google Drive"
        />
        <FolderList busy={false} canConnect folders={FOLDERS} inside={{ old: "HR policies" }} now={NOW} onNext={noop} onOpen={noop} />
      </Panel>
      {[
        { name: "published by itself", folder: PUBLISHED },
        { name: "draft ready, publishing paused", folder: READY },
        { name: "failed", folder: FAILED },
      ].map(({ name, folder }) => (
        <Panel key={folder.id} name={`Google Drive, ${name}`}>
          <Folder folder={folder} />
        </Panel>
      ))}
    </>
  );
}
