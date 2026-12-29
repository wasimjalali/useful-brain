"use client";

import { useEffect, useState } from "react";

import { CheckIcon, CopyIcon } from "@/components/icons";
import { DriveLink } from "@/components/drive-link";
import {
  EditableRow,
  Folded,
  NextButton,
  StatusLine,
  Step,
  StepLink,
  Steps,
  WhatChanged,
  When,
} from "@/components/settings/connector-parts";
import type { NextStep } from "@/components/settings/connector-summary";
import {
  countOf,
  disconnectNote,
  folderLine,
  folderSummary,
  HELD,
  insideNote,
  SYNC_LABEL,
} from "@/components/settings/drive-status";
import { READERS_TITLE, ReadersForm, readersLabel, ReadersPicker, type ReadersChoice } from "@/components/settings/readers-picker";
import { SettingsGroup, SettingsRow } from "@/components/settings/settings-rows";
import { SourcePicker, type SourceListing, type SourceOption } from "@/components/settings/source-picker";
import { Switch } from "@/components/ui/switch";
import { DRIVE_COPY, type DriveFolderStatus } from "@/lib/contracts/drive-connector";
import type { UploadReaders } from "@/lib/contracts/sources";
import { Button } from "@/ui/button";
import { InlineAlert } from "@/ui/inline-alert";

const DRIVE_HOME = "https://drive.google.com/drive/my-drive";
export const READERS_NOTE = "Only these people see the files here. Google Drive's own sharing isn't copied.";
const EDIT_NOTE = "Changes apply after the next sync is published.";

/** The names an element answers to when a view closes and its opener takes focus back (usePanelFocus). */
export const FOCUS = {
  add: "add",
  readers: "Edit readers",
  folder: (id: string) => `folder:${id}`,
} as const;

/** The address to share folders with. Copy says it worked only once the address reached the clipboard. */
export function ShareAddress({ address }: { address: string }) {
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (copy !== "copied") return;
    const timer = setTimeout(() => setCopy("idle"), 2000);
    return () => clearTimeout(timer);
  }, [copy]);

  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(address);
      setCopy("copied");
    } catch (error) {
      console.error("drive_address_copy_failed", error);
      setCopy("failed");
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <SettingsGroup>
        <SettingsRow description={address} title="Share address" wrap>
          <Button
            aria-label={copy === "copied" ? "Copied" : "Copy share address"}
            icon={copy === "copied" ? <CheckIcon className="size-4" /> : <CopyIcon className="size-4" />}
            onClick={() => void copyAddress()}
            size={32}
          >
            {copy === "copied" ? "Copied" : "Copy"}
          </Button>
        </SettingsRow>
      </SettingsGroup>
      <span className="sr-only" role="status">
        {copy === "copied" ? "Copied" : ""}
      </span>
      {copy === "failed" ? <InlineAlert>Couldn&apos;t copy the address. Select it and copy it yourself.</InlineAlert> : null}
    </div>
  );
}

/** What an admin does next about a folder from the list. */
export type FolderStep = Exclude<NextStep, "sources" | "syncing" | null>;

/** The connected folders, each with where it stands and its next step, then the disconnected ones apart from them. */
export function FolderList({
  folders,
  inside,
  now,
  busy,
  canConnect,
  onOpen,
  onNext,
}: {
  folders: DriveFolderStatus[];
  /** The connected folder each disconnected one sits inside, by id. */
  inside: Record<string, string>;
  now: number;
  busy: boolean;
  /** False until the operator adds the key: nothing can be connected. */
  canConnect: boolean;
  onOpen: (id: string) => void;
  onNext: (id: string, next: FolderStep) => void;
}) {
  const disconnected = folders.filter((folder) => folder.state === "disconnected");
  return (
    <>
      {folders.length > disconnected.length ? (
        <SettingsGroup label="Folders">
          {folders.map((folder) => {
            if (folder.state === "disconnected") return null;
            const { tone, moving, next } = folderSummary(folder);
            return (
              <SettingsRow
                description={
                  <StatusLine moving={moving} tone={tone}>
                    {folderLine(folder, now)}
                  </StatusLine>
                }
                key={folder.id}
                title={folder.name}
                wrap
              >
                <NextButton busy={busy} next={next} onNext={(step) => onNext(folder.id, step)} subject={folder.name} />
                <Button
                  aria-label={`Manage ${folder.name}`}
                  data-focus-key={FOCUS.folder(folder.id)}
                  onClick={() => onOpen(folder.id)}
                  size={32}
                  variant="ghost"
                >
                  Manage
                </Button>
              </SettingsRow>
            );
          })}
        </SettingsGroup>
      ) : null}
      {disconnected.length > 0 ? (
        <SettingsGroup label="Disconnected">
          {disconnected.map((folder) => (
            <SettingsRow
              description={disconnectedNote(folder, inside[folder.id]) ?? undefined}
              key={folder.id}
              title={<span className="text-muted-foreground">{folder.name}</span>}
              wrap
            >
              {canConnect ? (
                <NextButton
                  busy={busy}
                  focusKey={FOCUS.folder(folder.id)}
                  next="reconnect"
                  onNext={(step) => onNext(folder.id, step)}
                  subject={folder.name}
                />
              ) : null}
            </SettingsRow>
          ))}
        </SettingsGroup>
      ) : null}
    </>
  );
}

/** What there is to know about a disconnected folder: what it left behind, and the connected folder around it. */
export function disconnectedNote(folder: DriveFolderStatus, outer: string | undefined): string | null {
  return [folderSummary(folder).detail, outer ? insideNote(outer) : null].filter(Boolean).join(" ") || null;
}

export type DriveDraft = {
  /** What's in the field: words to find a folder by, or a pasted link. */
  query: string;
  picked: SourceOption | null;
  /** Nothing at first: a new folder's admin always chooses its readers. */
  choice: ReadersChoice;
};

/** The steps of connecting a folder, still: the form around them asks Google and Brain. */
export function DriveConnectSteps({
  folder,
  shareAddress,
  draft,
  listing,
  shown,
  queryError,
  queryNote,
  onRetryQuery,
  onDraft,
  onRetry,
}: {
  /** The folder being connected again. Left out, the admin picks one. */
  folder?: DriveFolderStatus;
  shareAddress: string;
  draft: DriveDraft;
  listing: SourceListing;
  shown: SourceOption[];
  queryError?: string;
  queryNote?: string;
  onRetryQuery?: () => void;
  onDraft: (draft: DriveDraft) => void;
  onRetry: () => void;
}) {
  return (
    <Steps>
      <Step aside={<StepLink href={folder?.url ?? DRIVE_HOME}>Open Google Drive</StepLink>} n={1} title="Share the folder as a viewer">
        <ShareAddress address={shareAddress} />
      </Step>
      {folder ? null : (
        <Step n={2} title="Pick the folder">
          <SourcePicker
            emptyNote="Folders you share with the address show up here. A new one can take a minute."
            label="Folder"
            listing={listing}
            onPick={(picked) => onDraft({ ...draft, picked })}
            onQuery={(query) => onDraft({ ...draft, query })}
            onRetry={onRetry}
            onRetryQuery={onRetryQuery}
            placeholder="Find a folder or paste its link"
            query={draft.query}
            queryError={queryError}
            queryNote={queryNote}
            shown={shown}
            value={draft.picked?.value ?? null}
          />
        </Step>
      )}
      <Step n={folder ? 2 : 3} title={READERS_TITLE}>
        <ReadersPicker hideTitle note={READERS_NOTE} onChange={(choice) => onDraft({ ...draft, choice })} value={draft.choice} />
      </Step>
    </Steps>
  );
}

function stoppedNote(by: string | null): string {
  return `Publishing is paused because ${by ?? "the admin who turned it on"} isn't an admin any more. Turning it on again puts it under your name.`;
}

export type FolderActions = {
  onPause: () => void;
  onDisconnect: () => void;
  onEditing: (editing: boolean) => void;
  onReaders: (readers: UploadReaders) => void;
  onAutoPublish: (on: boolean) => void;
};

/** One folder: its settings, each edited where it shows, then what the last syncs found. */
export function FolderView({
  folder,
  shareAddress,
  busy,
  problem,
  editing,
  actions,
}: {
  folder: DriveFolderStatus;
  shareAddress: string | null;
  busy: boolean;
  problem: string | null;
  /** The readers are being edited. */
  editing: boolean;
  actions: FolderActions;
}) {
  const { autoPublish, lastSync, lastChange, issues } = folder;
  const summary = folderSummary(folder);
  const failed = lastSync?.status === "failed";
  const connected = folder.state !== "disconnected";
  return (
    <>
      {/* A failure can ask to share the folder with the address again, so it's here to copy. */}
      {failed && shareAddress && connected ? <ShareAddress address={shareAddress} /> : null}
      {folder.rereadsWaiting > 0 ? (
        <p className="text-[13px] leading-5 text-foreground-3">
          {countOf(folder.rereadsWaiting, "file")} can&apos;t be read again until after midnight UTC.
        </p>
      ) : null}
      <SettingsGroup>
        <EditableRow
          disabled={busy}
          editLabel={FOCUS.readers}
          editing={editing}
          onEdit={connected ? () => actions.onEditing(true) : undefined}
          title="Readers"
          value={readersLabel(folder.readers)}
        >
          <ReadersForm
            busy={busy}
            note={EDIT_NOTE}
            onCancel={() => actions.onEditing(false)}
            onSave={actions.onReaders}
            problem={problem}
            readers={folder.readers}
          />
        </EditableRow>
        <SettingsRow
          // The line at the top already says why when the failure is what matters now.
          description={failed && summary.detail !== lastSync.error ? lastSync.error : undefined}
          title="Last sync"
          wrap
        >
          {lastSync ? (
            <span>
              {SYNC_LABEL[lastSync.status]}, <When at={lastSync.finishedAt ?? lastSync.startedAt} />
            </span>
          ) : (
            "Never"
          )}
        </SettingsRow>
        {connected ? (
          <SettingsRow
            description={
              <>
                Only for drafts this sync opens. Anything that fails a check waits for you in Sources.
                {autoPublish.on && !autoPublish.stopped && autoPublish.by ? ` Turned on by ${autoPublish.by}.` : null}
                {autoPublish.on && autoPublish.held && summary.detail !== HELD ? ` ${HELD}` : null}
              </>
            }
            title="Publish when checks pass"
            wrap
          >
            <Switch
              aria-label="Publish when checks pass"
              checked={autoPublish.on}
              disabled={busy}
              onCheckedChange={actions.onAutoPublish}
            />
          </SettingsRow>
        ) : null}
        {folder.state === "connected" ? (
          <SettingsRow description="It's checked for changes every hour." title="Pause syncing" wrap>
            <Button disabled={busy} onClick={actions.onPause} size={32}>
              Pause
            </Button>
          </SettingsRow>
        ) : null}
        {connected ? (
          <SettingsRow description={disconnectNote(folder.documents)} title="Disconnect" wrap>
            <Button disabled={busy} onClick={actions.onDisconnect} size={32}>
              Disconnect
            </Button>
          </SettingsRow>
        ) : null}
      </SettingsGroup>
      {autoPublish.on && autoPublish.stopped ? (
        <InlineAlert action={{ label: "Turn on again", onClick: () => actions.onAutoPublish(true), disabled: busy }}>
          {stoppedNote(autoPublish.by)}
        </InlineAlert>
      ) : null}
      {lastChange && lastChange.changes.length > 0 ? <WhatChanged {...lastChange} key={lastChange.at} /> : null}
      {issues.length > 0 ? (
        <Folded items={issues}>
          {(shown) => (
            <SettingsGroup label={`${countOf(issues.length, "file")} didn't sync`}>
              {shown.map((issue) => (
                <SettingsRow description={issue.reason} key={issue.url} title={issue.name} wrap>
                  <DriveLink name={issue.name} url={issue.url} />
                </SettingsRow>
              ))}
            </SettingsGroup>
          )}
        </Folded>
      ) : null}
    </>
  );
}

export function NotSetUp() {
  return <p className="text-[13px] leading-5 text-foreground-3">{DRIVE_COPY.notSetUp}</p>;
}
