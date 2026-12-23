"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  changeDriveFolderAction,
  connectDriveAction,
  loadDriveConnectorAction,
  setDriveAutoPublishAction,
  setDriveReadersAction,
  syncDriveAction,
} from "@/app/settings-actions";
import { ConfirmDialog } from "@/components/admin/sources/confirm-dialog";
import { DriveLink } from "@/components/drive-link";
import { ArrowLeftIcon } from "@/components/icons";
import { disconnectBody, driveStatus, isMoving } from "@/components/settings/drive-status";
import { FOCUS, FolderForm, FolderList, FolderView, NotSetUp, ShareAddress } from "@/components/settings/drive-views";
import { markPagesChanged } from "@/components/shell/page-freshness";
import type { DriveConnectorResponse, DriveFolderMutation, DriveFolderStatus } from "@/lib/contracts/drive-connector";
import type { SettingsConnector } from "@/lib/contracts/settings-view";
import { rejectedAction, type ActionResult } from "@/lib/rag/app-errors";
import { Button } from "@/ui/button";
import { InlineAlert } from "@/ui/inline-alert";

export const DRIVE_POLL_MS = 5000;

const SHARE_HINT = "Share a Drive folder with this address as a viewer, then paste its link.";
const READERS_NOTE = "Only these people see the files here. Google Drive's own sharing isn't copied.";
const EDIT_NOTE = "Changes apply after the next sync is published.";
const STALE = "Someone changed this folder first. Check it and try again.";

type View =
  | { name: "list" }
  | { name: "add" }
  | { name: "folder"; id: string }
  | { name: "reconnect"; id: string }
  /** `revision` is the one the form was opened on, so a change made meanwhile is never overwritten. */
  | { name: "readers"; id: string; revision: number };

/** The folder a view is about, or null for a view about none. Undefined when it's gone from the list. */
function folderOf(view: View, folders: DriveFolderStatus[]): DriveFolderStatus | null | undefined {
  return "id" in view ? folders.find((folder) => folder.id === view.id) : null;
}

async function load(): Promise<ActionResult<DriveConnectorResponse>> {
  try {
    return await loadDriveConnectorAction();
  } catch (error) {
    // The call itself failed (offline, a deploy).
    console.error("drive_load_rejected", error);
    return { ok: false, error: { code: "INTERNAL_ERROR", message: "Couldn't load Google Drive. Try again.", retryable: true } };
  }
}

/**
 * Settings, Connectors, Google Drive: the address to share with, the connected folders, adding one and managing one.
 * While a sync or its draft's checks run it reads the folders again every few seconds.
 */
export function DriveConnector({
  onBack,
  onStatus,
}: {
  onBack: () => void;
  onStatus: (status: SettingsConnector["status"]) => void;
}) {
  const [data, setData] = useState<DriveConnectorResponse | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [view, setView] = useState<View>({ name: "list" });
  const [error, setError] = useState<{ message: string; retry: boolean } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const root = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  /** What takes focus once the next change is on screen: a FOCUS key, an element, or the heading. */
  const focusNext = useRef<string | HTMLElement | null>("heading");
  const writing = useRef(false);
  /** Moves with every write, so a read that started before one never puts the old folders back. */
  const writes = useRef(0);
  const reading = useRef(false);
  /** One key per folder, kept until its sync is accepted: a retry after a lost answer replays the same request. */
  const syncKeys = useRef(new Map<string, string>());

  const show = useCallback(
    (next: DriveConnectorResponse) => {
      setData(next);
      onStatus(driveStatus(next));
    },
    [onStatus],
  );

  useEffect(() => {
    let live = true;
    void load().then((result) => {
      if (!live) return;
      if (result.ok) show(result.data);
      else setError({ message: result.error.message, retry: result.error.retryable });
    });
    return () => {
      live = false;
    };
  }, [attempt, show]);

  const polling = data?.folders.some(isMoving) ?? false;
  useEffect(() => {
    if (!polling) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const read = async () => {
      if (!reading.current && !writing.current) {
        const before = writes.current;
        reading.current = true;
        const result = await load();
        reading.current = false;
        if (!live) return;
        if (result.ok && before === writes.current) {
          show(result.data);
          // Sources and Overview show the draft too.
          markPagesChanged();
        } else if (!result.ok && !result.error.retryable) {
          setError({ message: result.error.message, retry: false });
          return;
        }
      }
      timer = setTimeout(() => void read(), DRIVE_POLL_MS);
    };
    timer = setTimeout(() => void read(), DRIVE_POLL_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [polling, show]);

  // A button that ran a change is disabled meanwhile, which drops its focus, and a new view replaces the one that had it.
  useEffect(() => {
    const wanted = focusNext.current;
    if (busy || wanted === null) return;
    focusNext.current = null;
    const target =
      typeof wanted === "string"
        ? [...(root.current?.querySelectorAll<HTMLElement>("[data-focus-key]") ?? [])].find((el) => el.dataset.focusKey === wanted)
        : wanted;
    (target?.isConnected && !target.matches(":disabled") ? target : heading.current)?.focus();
  }, [view, busy]);

  function go(next: View, focus = "heading") {
    focusNext.current = focus;
    setError(null);
    setNotice(null);
    setView(next);
  }

  /** Runs one change and shows its folder. Resolves to the folder, or null when it was refused. */
  async function write(work: () => Promise<ActionResult<DriveFolderMutation>>): Promise<DriveFolderMutation | null> {
    if (writing.current) return null;
    writing.current = true;
    writes.current += 1;
    const active = document.activeElement;
    focusNext.current = active instanceof HTMLElement && root.current?.contains(active) ? active : null;
    setBusy(true);
    setError(null);
    setNotice(null);
    const result = await work().catch((rejected: unknown) => rejectedAction("drive_change", rejected));
    writing.current = false;
    setBusy(false);
    if (!result.ok) {
      setError({ message: result.error.message, retry: false });
      return null;
    }
    const { folder, outcome } = result.data;
    if (data) {
      const known = data.folders.some((item) => item.id === folder.id);
      show({
        ...data,
        folders: known ? data.folders.map((item) => (item.id === folder.id ? folder : item)) : [...data.folders, folder],
      });
    }
    markPagesChanged();
    if (outcome === "stale") setNotice(STALE);
    return result.data;
  }

  async function connect(link: string, readers: DriveFolderStatus["readers"]) {
    const done = await write(() => connectDriveAction({ link, readers }));
    if (done) go({ name: "folder", id: done.folder.id });
  }

  async function saveReaders(id: string, revision: number, readers: DriveFolderStatus["readers"]) {
    const done = await write(() => setDriveReadersAction(id, { readers, revision }));
    if (!done) return;
    go({ name: "folder", id }, FOCUS.readers);
    if (done.outcome === "stale") setNotice(STALE);
  }

  async function sync(id: string) {
    const idempotencyKey = syncKeys.current.get(id) ?? crypto.randomUUID();
    syncKeys.current.set(id, idempotencyKey);
    if (await write(() => syncDriveAction(id, { idempotencyKey }))) syncKeys.current.delete(id);
  }

  async function disconnect(id: string) {
    const done = await write(() => changeDriveFolderAction(id, "disconnect"));
    // Closed either way: a failure's message shows on the panel, which the confirm would cover.
    setConfirming(false);
    if (done) go({ name: "list" }, FOCUS.folder(id));
  }

  const folder = data ? folderOf(view, data.folders) : null;
  // A folder that's gone from the list leaves nothing to manage.
  const shown: View = folder === undefined ? { name: "list" } : view;
  const shareAddress = data?.shareAddress ?? null;

  function back() {
    if (shown.name === "list") onBack();
    else if (shown.name === "readers") go({ name: "folder", id: shown.id }, FOCUS.readers);
    else go({ name: "list" }, "id" in shown ? FOCUS.folder(shown.id) : FOCUS.add);
  }

  const title = { list: "Google Drive", add: "Add a folder", folder: folder?.name, reconnect: folder?.name, readers: "Edit readers" }[
    shown.name
  ];
  const backLabel = shown.name === "list" ? "Connectors" : shown.name === "readers" ? "Back" : "Google Drive";

  return (
    <section className="flex flex-col gap-4" ref={root}>
      <div className="flex items-center gap-2">
        <Button icon={<ArrowLeftIcon className="size-4" />} onClick={back} size={32} variant="ghost">
          {backLabel}
        </Button>
        <h3 className="min-w-0 text-base leading-5 font-semibold wrap-anywhere outline-none" ref={heading} tabIndex={-1}>
          {title}
        </h3>
        {shown.name === "folder" && folder ? <DriveLink name={folder.name} url={folder.url} /> : null}
      </div>
      {error ? (
        <InlineAlert
          action={
            error.retry
              ? {
                  label: "Retry",
                  onClick: () => {
                    heading.current?.focus();
                    setError(null);
                    setAttempt((value) => value + 1);
                  },
                }
              : undefined
          }
        >
          {error.message}
        </InlineAlert>
      ) : null}
      {notice ? (
        <p className="text-xs leading-4 text-muted-foreground" role="status">
          {notice}
        </p>
      ) : null}
      {data === null && !error ? (
        <p className="text-xs leading-4 text-muted-foreground" role="status">
          Loading
        </p>
      ) : null}
      {data && shown.name !== "folder" && shown.name !== "readers" ? (
        shareAddress ? (
          <ShareAddress address={shareAddress} hint={shown.name === "reconnect" ? undefined : SHARE_HINT} />
        ) : (
          <NotSetUp />
        )
      ) : null}
      {data && shown.name === "list" && data.folders.length > 0 ? (
        <FolderList
          canConnect={shareAddress !== null}
          folders={data.folders}
          onAdd={() => go({ name: "add" })}
          onOpen={(id) => go({ name: "folder", id })}
          onReconnect={(id) => go({ name: "reconnect", id })}
        />
      ) : null}
      {data && shareAddress && (shown.name === "add" || (shown.name === "list" && data.folders.length === 0)) ? (
        <FolderForm busy={busy} note={READERS_NOTE} onSubmit={(link, readers) => void connect(link, readers)} submitLabel="Connect and sync" />
      ) : null}
      {folder && shareAddress && shown.name === "reconnect" ? (
        <FolderForm
          busy={busy}
          folder={folder}
          key={folder.id}
          note={READERS_NOTE}
          onSubmit={(link, readers) => void connect(link, readers)}
          submitLabel="Connect and sync"
        />
      ) : null}
      {folder && shown.name === "readers" ? (
        <FolderForm
          busy={busy}
          folder={folder}
          key={folder.id}
          note={EDIT_NOTE}
          onSubmit={(_link, readers) => void saveReaders(folder.id, shown.revision, readers)}
          submitLabel="Save readers"
        />
      ) : null}
      {folder && shown.name === "folder" ? (
        <FolderView
          actions={{
            onSync: () => void sync(folder.id),
            onPause: () => void write(() => changeDriveFolderAction(folder.id, "pause")),
            onResume: () => void write(() => changeDriveFolderAction(folder.id, "resume")),
            onDisconnect: () => setConfirming(true),
            onReconnect: () => go({ name: "reconnect", id: folder.id }),
            onEditReaders: () => go({ name: "readers", id: folder.id, revision: folder.revision }),
            onAutoPublish: (on) =>
              void write(() => setDriveAutoPublishAction(folder.id, { on, revision: folder.revision })),
          }}
          busy={busy}
          folder={folder}
          shareAddress={shareAddress}
        />
      ) : null}
      {confirming && folder ? (
        <ConfirmDialog
          body={disconnectBody(folder.documents)}
          busy={busy}
          confirmLabel="Disconnect folder"
          onCancel={() => setConfirming(false)}
          onConfirm={() => void disconnect(folder.id)}
          title={`Disconnect ${folder.name}?`}
        />
      ) : null}
    </section>
  );
}
