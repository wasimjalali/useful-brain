"use client";

import type { ReactNode } from "react";

import { ConnectorHeader } from "@/components/settings/connector-parts";
import { FolderForm, FolderList, FolderView, type FolderActions } from "@/components/settings/drive-views";
import { TargetForm } from "@/components/settings/github-connector";
import type { DriveFolderStatus } from "@/lib/contracts/drive-connector";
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
  nextCheckAt: AT + 3_600_000,
  lastSync: { status: "succeeded", startedAt: AT, finishedAt: AT, error: null },
  lastChange: {
    at: AT,
    outcome: "published",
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
  lastChange: { at: AT, outcome: "ready", autoPublished: false, changes: [] },
  issues: [],
};

const FAILED: DriveFolderStatus = {
  ...PUBLISHED,
  id: "sales",
  name: "Sales playbooks",
  readers: { kind: "departments", names: ["sales"] },
  autoPublish: { on: false, by: null, stopped: false, held: false },
  lastSync: {
    status: "failed",
    startedAt: AT,
    finishedAt: AT,
    error: "Useful Brain can't open this folder any more. Share it with the address above again. Nothing was removed.",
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

const ACTIONS: FolderActions = {
  onSync: noop,
  onPause: noop,
  onResume: noop,
  onDisconnect: noop,
  onReconnect: noop,
  onEditReaders: noop,
  onAutoPublish: noop,
};

function Panel({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs text-muted-foreground">{name}</span>
      <div className={`flex max-w-lg flex-col gap-4 p-4 ${DIALOG_PANEL}`}>{children}</div>
    </div>
  );
}

/** The connector panels' views, still: the panels themselves load from Brain. */
export function ConnectorSamples() {
  return (
    <>
      <Panel name="Google Drive, folders">
        <ConnectorHeader backLabel="Connectors" id="google-drive" onBack={noop} title="Google Drive" />
        <FolderList canConnect folders={FOLDERS} onAdd={noop} onOpen={noop} onReconnect={noop} />
      </Panel>
      <Panel name="Google Drive, add a folder">
        <ConnectorHeader backLabel="Google Drive" id="google-drive" onBack={noop} title="Add a folder" />
        <FolderForm
          busy={false}
          note="Only these people see the files here. Google Drive's own sharing isn't copied."
          onSubmit={noop}
          shareAddress={ADDRESS}
          submitLabel="Connect and sync"
        />
      </Panel>
      <Panel name="GitHub, connect">
        <ConnectorHeader backLabel="Connectors" id="github" onBack={noop} title="GitHub" />
        <TargetForm busy={false} connector={null} mode="connect" onCancel={noop} onSubmit={async () => true} />
      </Panel>
      {[
        { name: "published by itself", folder: PUBLISHED },
        { name: "draft ready, publishing paused", folder: READY },
        { name: "failed", folder: FAILED },
      ].map(({ name, folder }) => (
        <Panel key={folder.id} name={`Google Drive, ${name}`}>
          <FolderView actions={ACTIONS} busy={false} folder={folder} shareAddress={ADDRESS} />
        </Panel>
      ))}
    </>
  );
}
