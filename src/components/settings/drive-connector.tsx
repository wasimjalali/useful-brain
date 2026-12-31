"use client";

import { useEffect, useState } from "react";

import {
  changeDriveFolderAction,
  connectDriveAction,
  loadDriveConnectorAction,
  loadNestedDriveFoldersAction,
  setDriveAutoPublishAction,
  setDriveReadersAction,
  syncDriveAction,
} from "@/app/settings-actions";
import { ProblemAlert } from "@/components/auth/problem-alert";
import { DriveLink } from "@/components/drive-link";
import { ConnectorHeader, ConnectorLoading, NextButton, NotSetUp, SourcesLink, SummaryLine, usePanelFocus } from "@/components/settings/connector-parts";
import { DriveConnectForm } from "@/components/settings/drive-connect-form";
import { countOf, folderSummary, isMoving } from "@/components/settings/drive-status";
import { disconnectedNote, FOCUS, FolderList, FolderView, type FolderStep } from "@/components/settings/drive-views";
import { useConnector, type LiveConnector } from "@/components/settings/use-connector";
import { DRIVE_COPY, type DriveConnectorResponse, type DriveFolderMutation, type DriveFolderStatus } from "@/lib/contracts/drive-connector";
import type { UploadReaders } from "@/lib/contracts/sources";
import { rejectedAction } from "@/lib/rag/app-errors";
import { Button } from "@/ui/button";

const STALE = "Someone changed this folder first. Check it and try again.";

export type DriveLive = LiveConnector<DriveConnectorResponse, DriveFolderMutation>;

const moving = ({ folders }: DriveConnectorResponse) => folders.some(isMoving);
const merge = (data: DriveConnectorResponse, { folder }: DriveFolderMutation): DriveConnectorResponse => ({
  ...data,
  folders: data.folders.some((item) => item.id === folder.id)
    ? data.folders.map((item) => (item.id === folder.id ? folder : item))
    : [...data.folders, folder],
});

export function useDrive(enabled: boolean): DriveLive {
  return useConnector({ enabled, load: loadDriveConnectorAction, moving, merge });
}

/** Syncs folders one after the other. Stops at the first refusal, which `live.problem` then says. */
export async function syncDriveFolders(live: DriveLive, ids: string[]): Promise<DriveFolderMutation | null> {
  let last: DriveFolderMutation | null = null;
  for (const id of ids) {
    last = await live.sync(id, (idempotencyKey) => syncDriveAction(id, { idempotencyKey }));
    if (!last) return null;
  }
  return last;
}

export function resumeDriveFolder(live: DriveLive, id: string) {
  return live.write(() => changeDriveFolderAction(id, "resume"));
}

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

/** The disconnected folders that sit inside a connected one, asked for only when there can be any. */
function useNested(folders: DriveFolderStatus[]): Record<string, string> {
  const [inside, setInside] = useState<Record<string, string>>({});
  const some = folders.some((folder) => folder.state === "disconnected") && folders.some((folder) => folder.state !== "disconnected");
  const key = some ? folders.map((folder) => `${folder.id}:${folder.state === "disconnected"}`).join() : null;
  useEffect(() => {
    if (key === null) return;
    let live = true;
    void loadNestedDriveFoldersAction()
      .catch((rejected: unknown) => rejectedAction("drive_nested", rejected))
      .then((result) => {
        if (!live) return;
        if (result.ok) setInside(result.data.inside);
        // A hint, not a state: without it the folder still says it's disconnected.
        else console.error("drive_nested_failed", result.error.code);
      });
    return () => {
      live = false;
    };
  }, [key]);
  return key === null ? {} : inside;
}

/**
 * Settings, Connectors, Google Drive: the connected folders with their next steps, one folder's settings in place, or
 * the steps to connect one. A single folder opens on its own view.
 */
export function DriveConnector({ live, onBack }: { live: DriveLive; onBack: () => void }) {
  const { data, at, busy, problem } = live;
  const folders = data?.folders ?? [];
  const only = folders.length === 1 && folders[0]!.state !== "disconnected" ? folders[0]! : null;
  const [view, setView] = useState<View>(only ? { name: "folder", id: only.id } : { name: "list" });
  const [notice, setNotice] = useState<string | null>(null);
  const inside = useNested(folders);
  const { root, heading, focusNext, keepFocus } = usePanelFocus(busy);

  const folder = folderOf(view, folders);
  // A folder that's gone from the list leaves nothing to manage.
  const shown: View = folder === undefined ? { name: "list" } : view;
  const shareAddress = data?.shareAddress ?? null;
  const summary = folder ? folderSummary(folder) : null;
  const message = problem?.message ?? null;
  const connecting =
    data !== null && shareAddress !== null && (shown.name === "add" || shown.name === "reconnect" || (shown.name === "list" && folders.length === 0));

  function go(next: View, focus = "heading") {
    focusNext(focus);
    live.clear();
    setNotice(null);
    setView(next);
  }

  /** Runs one change where it is. Focus stays on what ran it. */
  async function change(work: () => Promise<DriveFolderMutation | null>) {
    setNotice(null);
    keepFocus();
    const done = await work();
    if (done?.outcome === "stale") setNotice(STALE);
  }

  async function connect(link: string, readers: UploadReaders) {
    setNotice(null);
    keepFocus();
    const done = await live.write(() => connectDriveAction({ link, readers }));
    if (done) go({ name: "folder", id: done.folder.id });
  }

  async function saveReaders(id: string, revision: number, readers: UploadReaders) {
    setNotice(null);
    keepFocus();
    const done = await live.write(() => setDriveReadersAction(id, { readers, revision }));
    if (!done) return;
    go({ name: "folder", id }, FOCUS.readers);
    if (done.outcome === "stale") setNotice(STALE);
  }

  function next(id: string, step: FolderStep) {
    if (step === "sync") void change(() => syncDriveFolders(live, [id]));
    else if (step === "resume") void change(() => resumeDriveFolder(live, id));
    else if (step === "reconnect") go({ name: "reconnect", id });
  }

  function back() {
    if (shown.name === "list") onBack();
    else if (shown.name === "add" && only) go({ name: "folder", id: only.id }, FOCUS.add);
    else go({ name: "list" }, "id" in shown ? FOCUS.folder(shown.id) : FOCUS.add);
  }

  const addButton = shareAddress ? (
    <Button data-focus-key={FOCUS.add} onClick={() => go({ name: "add" })} size={32}>
      Add a folder
    </Button>
  ) : null;
  const connected = folders.filter((item) => item.state !== "disconnected").length;
  const header = folder
    ? {
        title: folder.name,
        aside: <DriveLink name={folder.name} url={folder.url} />,
        line: summary ? <SummaryLine now={at} summary={summary} /> : null,
        detail: shown.name === "reconnect" ? null : folder.state === "disconnected" ? disconnectedNote(folder, inside[folder.id]) : summary?.detail,
        action:
          shown.name === "reconnect" || (folder.state === "disconnected" && !shareAddress) ? null : (
            <>
              {/* The list has it too, but a single folder opens here. */}
              {only && shown.name === "folder" ? addButton : null}
              <NextButton busy={busy} next={summary?.next ?? null} onNext={(step) => next(folder.id, step)} variant="primary" />
            </>
          ),
      }
    : {
        title: shown.name === "add" ? "Add a folder" : "Google Drive",
        line: shown.name === "list" && connected > 0 ? <span className="text-xs leading-4 text-foreground-3">{countOf(connected, "folder")}</span> : null,
        action:
          shown.name === "list" && folders.length > 0 ? addButton : null,
      };

  return (
    <section className="flex flex-col gap-4" ref={root}>
      <ConnectorHeader backLabel={shown.name === "list" ? "Connectors" : shown.name === "add" && only ? only.name : "Google Drive"} headingRef={heading} id="google-drive" onBack={back} {...header} />
      {message && !connecting && shown.name !== "readers" ? (
        <ProblemAlert
          action={
            problem?.retry
              ? {
                  label: "Retry",
                  onClick: () => {
                    heading.current?.focus();
                    live.refresh();
                  },
                }
              : undefined
          }
        >
          {message}
        </ProblemAlert>
      ) : null}
      {notice ? (
        <p className="text-xs leading-4 text-muted-foreground" role="status">
          {notice}
        </p>
      ) : null}
      {data === null && !problem ? <ConnectorLoading /> : null}
      {data && !shareAddress && !folder ? <NotSetUp id="google-drive">{DRIVE_COPY.notSetUp}</NotSetUp> : null}
      {data && shown.name === "list" && folders.length > 0 ? (
        <FolderList
          busy={busy}
          canConnect={shareAddress !== null}
          folders={folders}
          inside={inside}
          now={at}
          onNext={next}
          onOpen={(id) => go({ name: "folder", id })}
        />
      ) : null}
      {connecting && shareAddress ? (
        <DriveConnectForm
          busy={busy}
          folder={shown.name === "reconnect" ? (folder ?? undefined) : undefined}
          key={shown.name === "reconnect" ? shown.id : "new"}
          onSubmit={(link, readers) => void connect(link, readers)}
          problem={message}
          shareAddress={shareAddress}
        />
      ) : null}
      {folder && (shown.name === "folder" || shown.name === "readers") ? (
        <>
          <FolderView
            actions={{
              onPause: () => void change(() => live.write(() => changeDriveFolderAction(folder.id, "pause"))),
              onDisconnect: () => void change(() => live.write(() => changeDriveFolderAction(folder.id, "disconnect"))),
              onEditing: (editing) => {
                if (editing) {
                  live.clear();
                  setNotice(null);
                  setView({ name: "readers", id: folder.id, revision: folder.revision });
                } else go({ name: "folder", id: folder.id }, FOCUS.readers);
              },
              onReaders: (readers) => {
                if (shown.name === "readers") void saveReaders(folder.id, shown.revision, readers);
              },
              onAutoPublish: (on) =>
                void change(() => live.write(() => setDriveAutoPublishAction(folder.id, { on, revision: folder.revision }))),
            }}
            busy={busy}
            editing={shown.name === "readers"}
            folder={folder}
            problem={message}
            shareAddress={shareAddress}
          />
          {folder.state === "disconnected" && folder.documents > 0 ? (
            <div>
              <SourcesLink />
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
