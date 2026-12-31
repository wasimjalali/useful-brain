"use client";

import { useEffect, useState, type FormEvent } from "react";

import { checkDriveLinkAction, loadSharedDriveFoldersAction } from "@/app/settings-actions";
import { problemText } from "@/components/auth/sign-in-again";
import { FormEnd } from "@/components/settings/connector-parts";
import { DriveConnectSteps, type DriveDraft } from "@/components/settings/drive-views";
import { chosenReaders } from "@/components/settings/readers-picker";
import { matching, type SourceListing, type SourceOption } from "@/components/settings/source-picker";
import { groupsFor } from "@/lib/contracts/admin-manage-view";
import { DRIVE_COPY, type DriveFolderOption, type DriveFolderStatus } from "@/lib/contracts/drive-connector";
import type { UploadReaders } from "@/lib/contracts/sources";
import { rejectedAction } from "@/lib/rag/app-errors";

const isLink = (query: string) => /^https?:\/\//i.test(query.trim());

function toOption({ name, url, sharedBy }: DriveFolderOption): SourceOption {
  return { value: url, title: name, note: sharedBy ? `Shared by ${sharedBy}` : undefined };
}

/** Typing a link by hand settles before it's read; a paste is one change, so it's read right after. */
const LINK_SETTLE_MS = 250;

/** These say the link itself is wrong, so reading it again can't help. */
const WRONG_LINK: string[] = [DRIVE_COPY.link, DRIVE_COPY.notAFolder];

type LinkAnswer = { link: string; option: SourceOption | null; error?: string };

/** Runs `back` when the admin comes back from another tab or window, such as Google Drive. Returns how to stop. */
function onReturn(back: () => void): () => void {
  const visible = () => {
    if (document.visibilityState === "visible") back();
  };
  document.addEventListener("visibilitychange", visible);
  window.addEventListener("focus", visible);
  return () => {
    document.removeEventListener("visibilitychange", visible);
    window.removeEventListener("focus", visible);
  };
}

/**
 * Connecting a folder: the ones shared with the address are listed to pick from, and read again when the admin comes
 * back from sharing one in Google Drive. A pasted link is read as soon as it's there, and again then if it failed.
 */
export function DriveConnectForm({
  folder,
  shareAddress,
  busy,
  problem,
  onSubmit,
}: {
  /** The folder being connected again, with the readers it had. */
  folder?: DriveFolderStatus;
  shareAddress: string;
  busy: boolean;
  problem: string | null;
  onSubmit: (link: string, readers: UploadReaders) => void;
}) {
  const [draft, setDraft] = useState<DriveDraft>({
    query: "",
    picked: folder ? { value: folder.url, title: folder.name } : null,
    choice: folder ? groupsFor(folder.readers) : { scope: null, groups: [] },
  });
  const [listing, setListing] = useState<SourceListing>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<LinkAnswer | null>(null);
  const [linkAttempt, setLinkAttempt] = useState(0);
  const picking = folder === undefined;

  useEffect(() => {
    if (!picking) return;
    let live = true;
    let reading = false;
    const read = async () => {
      if (reading) return;
      reading = true;
      const result = await loadSharedDriveFoldersAction().catch((rejected: unknown) => rejectedAction("drive_shared", rejected));
      reading = false;
      if (!live) return;
      if (!result.ok) {
        const failed = { status: "failed", message: problemText(result.error), retry: result.error.retryable } as const;
        // A list already on screen stays: this was only the read on coming back.
        setListing((current) => (current.status === "ready" ? current : failed));
        return;
      }
      const options = result.data.folders.map(toOption);
      setListing({ status: "ready", options, more: result.data.more });
      setDraft((current) =>
        current.picked || current.query !== "" || result.data.more || options.length !== 1 ? current : { ...current, picked: options[0]! },
      );
    };
    void read();
    // What was just shared shows up by itself.
    const stop = onReturn(() => void read());
    return () => {
      live = false;
      stop();
    };
  }, [picking, attempt]);

  const link = isLink(draft.query) ? draft.query.trim() : null;
  useEffect(() => {
    if (link === null) return;
    let live = true;
    const timer = setTimeout(() => {
      void checkDriveLinkAction({ link })
        .catch((rejected: unknown) => rejectedAction("drive_link", rejected))
        .then((result) => {
          if (!live) return;
          if (!result.ok) {
            setAnswer({ link, option: null, error: problemText(result.error) });
            return;
          }
          const option = { ...toOption(result.data.folder), note: "From your link" };
          setAnswer({ link, option });
          setDraft((current) => ({ ...current, picked: option }));
        });
    }, LINK_SETTLE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [link, linkAttempt]);

  const read = answer?.link === link ? answer : null;
  const canReread = read?.error !== undefined && !WRONG_LINK.includes(read.error);
  useEffect(() => (canReread ? onReturn(() => setLinkAttempt((value) => value + 1)) : undefined), [canReread]);
  const options = listing.status === "ready" ? listing.options : [];
  // A link stands for one folder: until it's read, nothing else is picked for it.
  const picked = link === null ? draft.picked : (read?.option ?? null);
  const shown = link === null ? matching(options, draft.query, picked) : picked ? [picked] : [];
  const readers = chosenReaders(draft.choice);
  const ready = picked !== null && readers !== null;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (ready && !busy) onSubmit(picked.value, readers);
  }

  return (
    <form className="flex flex-col gap-5" onSubmit={submit}>
      <DriveConnectSteps
        draft={{ ...draft, picked }}
        folder={folder}
        listing={link !== null && listing.status === "loading" ? { status: "idle" } : listing}
        onDraft={(next) => setDraft({ ...next, picked: next.picked ?? draft.picked })}
        onRetry={() => {
          setListing({ status: "loading" });
          setAttempt((value) => value + 1);
        }}
        onRetryQuery={
          canReread
            ? () => {
                setAnswer(null);
                setLinkAttempt((value) => value + 1);
              }
            : undefined
        }
        queryError={read?.error}
        queryNote={link !== null && !read ? "Reading the folder" : link !== null ? "" : undefined}
        shareAddress={shareAddress}
        shown={shown}
      />
      <FormEnd disabled={busy || !ready} problem={problem} submitLabel={busy ? "Connecting" : "Connect and sync"} />
    </form>
  );
}
