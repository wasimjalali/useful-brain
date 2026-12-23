"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";

import { DriveLink } from "@/components/drive-link";
import { CheckIcon, CopyIcon } from "@/components/icons";
import { StateTag, StatusCard, Step, Steps } from "@/components/settings/connector-parts";
import {
  CHANGE_LABEL,
  changeCounts,
  countOf,
  disconnectNote,
  folderLine,
  folderSummary,
  HELD,
  isSyncing,
  SYNC_LABEL,
} from "@/components/settings/drive-status";
import { chosenReaders, READERS_TITLE, ReadersPicker, type ReadersChoice } from "@/components/settings/readers-picker";
import { SettingsGroup, SettingsRow } from "@/components/settings/settings-rows";
import { markPagesChanged } from "@/components/shell/page-freshness";
import { Switch } from "@/components/ui/switch";
import { groupsFor } from "@/lib/contracts/admin-manage-view";
import { DRIVE_COPY, type DriveFolderStatus } from "@/lib/contracts/drive-connector";
import type { UploadReaders } from "@/lib/contracts/sources";
import { Button, ButtonLink } from "@/ui/button";
import { RowInput } from "@/ui/field";
import { InlineAlert } from "@/ui/inline-alert";
import type { StatusTone } from "@/ui/status";

const SOURCES = "/admin/sources";
/** A longer list of files folds to this many. */
const FOLD = 5;

const STATE: Record<"connected" | "paused", { label: string; tone: StatusTone }> = {
  connected: { label: "Connected", tone: "success" },
  paused: { label: "Paused", tone: "faint" },
};

/** The names an element answers to when a view closes and its opener takes focus back (DriveConnector). */
export const FOCUS = {
  add: "add",
  readers: "readers",
  folder: (id: string) => `folder:${id}`,
} as const;

function When({ at }: { at: number }) {
  return (
    <time dateTime={new Date(at).toISOString()} suppressHydrationWarning>
      {new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
    </time>
  );
}

/** Goes to Sources with what's there now: a page already on screen behind Settings is read again too. */
function SourcesLink() {
  const router = useRouter();
  const pathname = usePathname();
  return (
    <ButtonLink
      href={SOURCES}
      onClick={() => {
        markPagesChanged();
        if (pathname === SOURCES) router.refresh();
      }}
      size={32}
    >
      Open Sources
    </ButtonLink>
  );
}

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

/** The connected folders, then the disconnected ones apart from them. */
export function FolderList({
  folders,
  canConnect,
  onAdd,
  onOpen,
  onReconnect,
}: {
  folders: DriveFolderStatus[];
  /** False until the operator adds the key: nothing can be connected. */
  canConnect: boolean;
  onAdd: () => void;
  onOpen: (id: string) => void;
  onReconnect: (id: string) => void;
}) {
  const disconnected = folders.filter((folder) => folder.state === "disconnected");
  return (
    <>
      {folders.length > disconnected.length ? (
        <SettingsGroup label="Folders">
          {folders.map((folder) =>
            folder.state === "disconnected" ? null : (
              <SettingsRow description={folderLine(folder)} key={folder.id} title={folder.name} wrap>
                <StateTag tone={STATE[folder.state].tone}>{STATE[folder.state].label}</StateTag>
                <Button
                  aria-label={`Manage ${folder.name}`}
                  data-focus-key={FOCUS.folder(folder.id)}
                  onClick={() => onOpen(folder.id)}
                  size={32}
                >
                  Manage
                </Button>
              </SettingsRow>
            ),
          )}
        </SettingsGroup>
      ) : null}
      {canConnect ? (
        <div>
          <Button data-focus-key={FOCUS.add} onClick={onAdd} variant="primary">
            Add a folder
          </Button>
        </div>
      ) : null}
      {disconnected.length > 0 ? (
        <SettingsGroup label="Disconnected">
          {disconnected.map((folder) => (
            <SettingsRow
              description={folderSummary(folder).detail ?? undefined}
              key={folder.id}
              title={<span className="text-muted-foreground">{folder.name}</span>}
              wrap
            >
              {canConnect ? (
                <Button
                  aria-label={`Connect again, ${folder.name}`}
                  data-focus-key={FOCUS.folder(folder.id)}
                  onClick={() => onReconnect(folder.id)}
                  size={32}
                >
                  Connect again
                </Button>
              ) : null}
            </SettingsRow>
          ))}
        </SettingsGroup>
      ) : null}
    </>
  );
}

/**
 * Who can read a folder. With an address to share it with, it's the steps of connecting one: share it, paste its link
 * (a new folder only) and pick its readers. A new folder starts with no readers picked, so its admin always chooses
 * them; a known one starts from its own.
 */
export function FolderForm({
  folder,
  shareAddress,
  note,
  submitLabel,
  busy,
  onSubmit,
}: {
  /** The folder being changed or connected again. Left out, the form asks for a link. */
  folder?: DriveFolderStatus;
  /** Set while connecting. Left out, the form only changes the readers. */
  shareAddress?: string;
  note: string;
  submitLabel: string;
  busy: boolean;
  onSubmit: (link: string, readers: UploadReaders) => void;
}) {
  const [link, setLink] = useState(folder?.url ?? "");
  const [choice, setChoice] = useState<ReadersChoice>(folder ? groupsFor(folder.readers) : { scope: null, groups: [] });
  const readers = chosenReaders(choice);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (readers && !busy) onSubmit(link, readers);
  }

  return (
    <form className="flex flex-col gap-5" onSubmit={submit}>
      {shareAddress ? (
        <Steps>
          <Step n={1} note="In Google Drive, share it with this address as a viewer." title="Share the folder">
            <ShareAddress address={shareAddress} />
          </Step>
          {folder ? null : (
            <Step n={2} title="Paste its link">
              <RowInput
                autoComplete="off"
                inputMode="url"
                label="Folder link"
                onChange={(event) => setLink(event.target.value)}
                placeholder="https://drive.google.com/drive/folders/"
                required
                spellCheck={false}
                value={link}
              />
            </Step>
          )}
          <Step n={folder ? 2 : 3} title={READERS_TITLE}>
            <ReadersPicker hideTitle note={note} onChange={setChoice} value={choice} />
          </Step>
        </Steps>
      ) : (
        <ReadersPicker note={note} onChange={setChoice} value={choice} />
      )}
      <div className="flex justify-end">
        <Button disabled={busy || !readers || link.trim() === ""} type="submit" variant="primary">
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

/** A list of files, the first few until it's opened. */
function Folded<T>({ items, children }: { items: T[]; children: (shown: T[]) => ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {children(open ? items : items.slice(0, FOLD))}
      {items.length > FOLD ? (
        <div>
          <Button aria-expanded={open} onClick={() => setOpen(!open)} size={32} variant="ghost">
            {open ? "Show fewer" : `Show all ${items.length} files`}
          </Button>
        </div>
      ) : null}
    </>
  );
}

function LastChange({ change }: { change: NonNullable<DriveFolderStatus["lastChange"]> }) {
  const outcome =
    change.outcome === "published"
      ? change.autoPublished
        ? "Published by itself"
        : "Published by an admin"
      : change.outcome === "discarded"
        ? "Discarded"
        : null;
  return (
    <section aria-label="What changed" className="flex flex-col gap-2">
      <h4 className="text-xs leading-4 font-medium text-muted-foreground">What changed</h4>
      <p className="text-[13px] leading-5">
        {changeCounts(change.changes)}
        <span className="text-muted-foreground">
          {" · "}
          <When at={change.at} />
          {outcome ? ` · ${outcome}` : null}
        </span>
      </p>
      <Folded items={change.changes}>
        {(shown) => (
          <ul className="flex flex-col gap-1">
            {shown.map((file, index) => (
              <li className="flex gap-3 text-[13px] leading-5" key={index}>
                <span className="w-16 shrink-0 text-muted-foreground">{CHANGE_LABEL[file.kind]}</span>
                <span className="min-w-0 wrap-anywhere">{file.name}</span>
              </li>
            ))}
          </ul>
        )}
      </Folded>
    </section>
  );
}

function stoppedNote(by: string | null): string {
  return `Publishing is paused because ${by ?? "the admin who turned it on"} isn't an admin any more. Turning it on again puts it under your name.`;
}

export type FolderActions = {
  onSync: () => void;
  onPause: () => void;
  onResume: () => void;
  onDisconnect: () => void;
  onReconnect: () => void;
  onEditReaders: () => void;
  onAutoPublish: (on: boolean) => void;
};

/** One folder: where it stands and what to do about it, its settings, then what the last syncs found. */
export function FolderView({
  folder,
  shareAddress,
  busy,
  actions,
}: {
  folder: DriveFolderStatus;
  shareAddress: string | null;
  busy: boolean;
  actions: FolderActions;
}) {
  const { autoPublish, lastSync, lastChange, issues } = folder;
  const summary = folderSummary(folder);
  const failed = lastSync?.status === "failed";
  const paused = folder.state === "paused";
  const { groups } = groupsFor(folder.readers);
  return (
    <>
      {/* A failure can ask to share the folder "with the address above". */}
      {failed && shareAddress && folder.state !== "disconnected" ? <ShareAddress address={shareAddress} /> : null}
      <StatusCard
        actions={
          folder.state !== "disconnected" ? (
            <>
              {paused ? null : (
                <Button disabled={busy || isSyncing(folder)} onClick={actions.onSync} variant="primary">
                  {isSyncing(folder) ? "Syncing" : "Sync now"}
                </Button>
              )}
              {/* One button that changes its label, so focus stays on it. */}
              <Button disabled={busy} onClick={paused ? actions.onResume : actions.onPause} variant={paused ? "primary" : "secondary"}>
                {paused ? "Resume" : "Pause"}
              </Button>
            </>
          ) : shareAddress ? (
            <Button onClick={actions.onReconnect} variant="primary">
              Connect again
            </Button>
          ) : null
        }
        aside={summary.inSources ? <SourcesLink /> : null}
        detail={summary.detail}
        label={summary.label}
        tone={summary.tone}
      />
      <SettingsGroup>
        <SettingsRow description={folder.readers.kind === "everyone" ? "Everyone" : groups.join(", ")} title="Readers" wrap>
          {folder.state === "disconnected" ? undefined : (
            <Button
              aria-label="Edit readers"
              data-focus-key={FOCUS.readers}
              disabled={busy}
              onClick={actions.onEditReaders}
              size={32}
            >
              Edit
            </Button>
          )}
        </SettingsRow>
        <SettingsRow
          // The status above already says why when the failure is what matters now.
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
        {folder.state === "disconnected" ? null : (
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
        )}
        {folder.state === "disconnected" ? null : (
          <SettingsRow description={disconnectNote(folder.documents)} title="Disconnect" wrap>
            <Button disabled={busy} onClick={actions.onDisconnect} size={32}>
              Disconnect
            </Button>
          </SettingsRow>
        )}
      </SettingsGroup>
      {autoPublish.on && autoPublish.stopped ? (
        <InlineAlert action={{ label: "Turn on again", onClick: () => actions.onAutoPublish(true), disabled: busy }}>
          {stoppedNote(autoPublish.by)}
        </InlineAlert>
      ) : null}
      {lastChange && lastChange.changes.length > 0 ? <LastChange change={lastChange} key={lastChange.at} /> : null}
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
