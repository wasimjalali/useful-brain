import {
  CHECKING_NOTE,
  FIRST_SYNC_NOTE,
  OLD_DRAFT,
  statusLine,
  UNSYNCED,
  type ConnectorSummary,
} from "@/components/settings/connector-summary";
import type { DriveChange, DriveFolderStatus, DriveSyncStatus } from "@/lib/contracts/drive-connector";

export function isSyncing(folder: DriveFolderStatus): boolean {
  return folder.lastSync?.status === "queued" || folder.lastSync?.status === "running";
}

/** A sync or its draft's checks are on their way, so the panel reads again until they settle. */
export function isMoving(folder: DriveFolderStatus): boolean {
  return folder.state !== "disconnected" && (isSyncing(folder) || folder.lastChange?.outcome === "checking");
}

/** Why a folder that may publish by itself doesn't. */
export const HELD = "Publishing by itself is on hold since the rollback. Promote a draft to resume it.";

/** What an admin agrees to by promoting a draft that takes out documents whose files can't be read, or null. */
function removalNote(changes: DriveChange[]): string | null {
  const unreadable = changes.filter((change) => change.reason !== undefined);
  if (unreadable.length === 0) return null;
  return unreadable.length === 1
    ? `It waits for you: "${unreadable[0]!.name}" can't be read any more, so promoting takes it out of the library.`
    : `It waits for you: ${unreadable.length} files can't be read any more, so promoting takes them out of the library.`;
}

/**
 * Where one folder stands, as the one thing worth saying. An open draft of its own comes before a pause, a wait or a
 * failure, since it's what an admin acts on; a pause comes before a failure, since pausing ends a running sync as
 * failed, and so does a wait, since it's what Sync now just did. Last sync still says why the failed one failed.
 */
export function folderSummary(folder: DriveFolderStatus): ConnectorSummary {
  const { state, lastSync, lastChange, autoPublish, documents, waiting, unsynced } = folder;
  const say = (label: string, more: Partial<Omit<ConnectorSummary, "label">> = {}): ConnectorSummary => ({
    label,
    tone: "faint",
    detail: null,
    at: null,
    next: "sync",
    moving: isMoving(folder),
    ...more,
  });

  const draft = lastChange?.outcome;
  const removal = removalNote(lastChange?.changes ?? []);
  const byItself = autoPublish.on && !autoPublish.stopped && !autoPublish.held;

  if (state === "disconnected") {
    const detail =
      draft === "checking" || draft === "ready" || draft === "blocked"
        ? "Its last draft is still open in Sources. Promote or discard it."
        : documents === 0
          ? null
          : `${countOf(documents, "document")} still live, not updating.`;
    return say("Disconnected", { detail, next: "reconnect" });
  }
  // A paused folder's sync is only stopping, and Resume works meanwhile.
  if (isSyncing(folder) && state !== "paused") {
    const running = lastSync?.status === "running";
    return lastChange === null && documents === 0
      ? say(running ? "First sync running" : "First sync queued", { tone: "muted", detail: FIRST_SYNC_NOTE, next: "syncing" })
      : say(running ? "Syncing" : "Sync queued", { tone: "muted", next: "syncing" });
  }
  if (lastChange?.outdated && (draft === "checking" || draft === "ready")) {
    return say(OLD_DRAFT.label, { tone: "warning", detail: OLD_DRAFT.detail, next: "sources" });
  }
  if (draft === "checking") {
    const detail = removal ?? (byItself ? "It's published when every check passes, usually within 5 minutes." : CHECKING_NOTE);
    return say("Checking the draft", { tone: "muted", detail, next: null });
  }
  if (draft === "ready") {
    return say("A draft is ready to promote", {
      tone: "warning",
      detail: removal ?? (autoPublish.on && autoPublish.held ? HELD : null),
      next: "sources",
    });
  }
  if (draft === "blocked") {
    return say("The draft can't go live", { tone: "danger", detail: "Its checks failed or are paused. Sources says why.", next: "sources" });
  }
  if (state === "paused") {
    const detail = "Nothing syncs until you resume it.";
    return unsynced
      ? say("Paused, changes not synced yet", { tone: "warning", detail: `${detail} Files already live keep the old readers.`, next: "resume" })
      : say("Paused", { detail, next: "resume" });
  }
  if (waiting) {
    return say("Waiting for another draft", {
      tone: "warning",
      detail: "The sync starts once the open draft is promoted or discarded.",
      next: "sources",
    });
  }
  if (lastSync?.status === "failed") {
    return say("Sync failed", { tone: "danger", detail: lastSync.error, at: lastSync.finishedAt });
  }
  if (lastSync === null) {
    return say("Not synced yet");
  }
  if (draft === "failed" && lastSync.status === "succeeded") {
    return say("The draft failed", { tone: "danger", detail: "Its changes didn't go live. Sync again to retry." });
  }
  if (draft === "discarded" && lastSync.status === "succeeded") {
    return say("The draft was discarded", { detail: "Its changes didn't go live." });
  }
  if (unsynced) {
    return say(UNSYNCED, { tone: "warning", detail: "Files already live keep the old readers until the next sync is published." });
  }
  return say("Up to date", { tone: "success", at: lastSync.finishedAt });
}

/** The line under a folder's name in the list. */
export function folderLine(folder: DriveFolderStatus, now: number): string {
  const line = statusLine(folderSummary(folder), now);
  return folder.state !== "disconnected" && folder.issues.length > 0
    ? `${line} · ${countOf(folder.issues.length, "file")} didn't sync`
    : line;
}

/** Why a disconnected folder's files don't come back through the connected folder around it. */
export function insideNote(outer: string): string {
  return `It sits inside ${outer}, which leaves its files out. Connect it again to bring them back.`;
}

/** The lower, the sooner an admin should hear about it. */
function urgency(folder: DriveFolderStatus, { tone, moving }: ConnectorSummary): number {
  const draft = folder.lastChange?.outcome;
  if (draft === "ready" || draft === "blocked") return 0;
  if (moving) return 1;
  if (tone === "danger") return 2;
  if (tone === "warning") return 3;
  if (tone === "success") return 5;
  return folder.state === "paused" ? 6 : 4;
}

export type DriveOverview = {
  /** The folder the line is about, or how many there are when it's about them all. */
  subject: string;
  summary: ConnectorSummary;
  /** What the line would hide when it's about them all. */
  extra: string | null;
  /** The folders the next step is for. */
  ids: string[];
};

/**
 * All the connected folders as one line: the one that needs an admin most, or how long ago the last of them was
 * checked when none does. Null with nothing connected.
 */
export function driveOverview(folders: DriveFolderStatus[]): DriveOverview | null {
  const connected = folders
    .filter((folder) => folder.state !== "disconnected")
    .map((folder) => ({ folder, summary: folderSummary(folder) }));
  if (connected.length === 0) return null;
  const [first] = [...connected].sort(
    (a, b) => urgency(a.folder, a.summary) - urgency(b.folder, b.summary) || (a.summary.at ?? 0) - (b.summary.at ?? 0),
  );
  const { folder, summary } = first!;
  if (connected.length === 1) return { subject: folder.name, summary, extra: null, ids: [folder.id] };
  const about = urgency(folder, summary) < 5 ? "one" : "all";
  const subject = about === "one" ? folder.name : countOf(connected.length, "folder");
  const paused = connected.filter((item) => item.folder.state === "paused").length;
  const extra = about === "all" && folder.state !== "paused" && paused > 0 ? `${paused} paused` : null;
  if (about === "one" && summary.next === "resume") return { subject, summary, extra, ids: [folder.id] };
  // One click syncs every folder that can sync. Resuming them is picked one by one.
  const ids = connected.filter((item) => item.summary.next === "sync").map((item) => item.folder.id);
  return { subject, summary: summary.next === "resume" ? { ...summary, next: null } : summary, extra, ids };
}

export const SYNC_LABEL: Record<DriveSyncStatus, string> = {
  queued: "Queued",
  running: "Running",
  succeeded: "Synced",
  no_changes: "No changes",
  failed: "Failed",
};

export const CHANGE_LABEL: Record<DriveChange["kind"], string> = {
  added: "Added",
  changed: "Changed",
  removed: "Removed",
};

export function countOf(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** "2 added, 1 changed and 1 removed", leaving out what didn't happen. */
export function changeCounts(changes: DriveChange[]): string {
  const parts = (["added", "changed", "removed"] as const)
    .map((kind) => ({ kind, count: changes.filter((change) => change.kind === kind).length }))
    .filter(({ count }) => count > 0)
    .map(({ kind, count }) => `${count} ${kind}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : (parts[0] ?? "");
}

/** What Disconnect does, under its title: it runs at once, and Connect again undoes it. */
export function disconnectNote(documents: number): string {
  if (documents === 0) return "Stops syncing.";
  return `Stops syncing. ${
    documents === 1 ? "The 1 document already synced stays live until you delete it" : `The ${documents} documents already synced stay live until you delete them`
  } in Sources.`;
}
