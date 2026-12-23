import type {
  DriveChange,
  DriveConnectorResponse,
  DriveFolderStatus,
  DriveSyncStatus,
} from "@/lib/contracts/drive-connector";
import type { SettingsConnector } from "@/lib/contracts/settings-view";
import type { StatusTone } from "@/ui/status";

/** What the Connectors list shows for Google Drive. */
export function driveStatus({ folders }: DriveConnectorResponse): SettingsConnector["status"] {
  return folders.some((folder) => folder.state !== "disconnected") ? "connected" : "not_connected";
}

export function isSyncing(folder: DriveFolderStatus): boolean {
  return folder.lastSync?.status === "queued" || folder.lastSync?.status === "running";
}

/** A sync or its draft's checks are on their way, so the panel reads again until they settle. */
export function isMoving(folder: DriveFolderStatus): boolean {
  return folder.state !== "disconnected" && (isSyncing(folder) || folder.lastChange?.outcome === "checking");
}

/** Why a folder that may publish by itself doesn't. */
export const HELD = "Publishing by itself is on hold since the rollback. Promote a draft to resume it.";

export type FolderSummary = {
  label: string;
  tone: StatusTone;
  detail: string | null;
  /** The next step is in Sources. */
  inSources: boolean;
};

/**
 * Where one folder stands, as the one thing worth saying. An open draft of its own comes before a pause, a wait or a
 * failure, since it's what an admin acts on; a pause comes before a failure, since pausing ends a running sync as
 * failed, and so does a wait, since it's what Sync now just did. Last sync still says why the failed one failed.
 */
export function folderSummary(folder: DriveFolderStatus): FolderSummary {
  const { state, lastSync, lastChange, autoPublish, documents, waiting } = folder;
  const say = (label: string, tone: StatusTone, detail: string | null = null, inSources = false): FolderSummary => ({
    label,
    tone,
    detail,
    inSources,
  });

  const draft = lastChange?.outcome;
  const byItself = autoPublish.on && !autoPublish.stopped && !autoPublish.held;

  if (state === "disconnected") {
    if (draft === "checking" || draft === "ready" || draft === "blocked") {
      return say("Disconnected", "faint", "Its last draft is still open in Sources. Promote or discard it.", true);
    }
    return documents === 0
      ? say("Disconnected", "faint")
      : say("Disconnected", "faint", `${countOf(documents, "document")} still live, not updating.`, true);
  }
  if (isSyncing(folder)) {
    const running = lastSync?.status === "running";
    return lastChange === null && documents === 0
      ? say(running ? "First sync running" : "First sync queued", "muted", "This can take a few minutes.")
      : say(running ? "Syncing" : "Sync queued", "muted");
  }
  if (draft === "checking") {
    return say(
      "Checking the draft",
      "muted",
      byItself
        ? "It's published when every check passes, usually within 5 minutes."
        : "You can promote it in Sources when every check passes, usually within 5 minutes.",
    );
  }
  if (draft === "ready") {
    return say("A draft is ready to promote", "warning", autoPublish.on && autoPublish.held ? HELD : null, true);
  }
  if (draft === "blocked") {
    return say("The draft can't go live", "danger", "Its checks failed or are paused. Sources says why.", true);
  }
  if (state === "paused") {
    return say("Paused", "faint", "Nothing syncs until you resume it.");
  }
  if (waiting) {
    return say("Waiting for another draft", "warning", "The sync starts once the open draft is promoted or discarded.", true);
  }
  if (lastSync?.status === "failed") {
    return say("Sync failed", "danger", lastSync.error);
  }
  if (lastSync === null) {
    return say("Not synced yet", "faint");
  }
  if (lastChange?.outcome === "discarded" && lastSync.status === "succeeded") {
    return say("The draft was discarded", "faint", "Its changes didn't go live.");
  }
  return say("Up to date", "success");
}

/** The short line under a folder's name in the list. Paused and disconnected already show beside it. */
export function folderLine(folder: DriveFolderStatus): string {
  const summary = folderSummary(folder);
  const parts = [folder.state === "paused" && summary.label === "Paused" ? countOf(folder.documents, "document") : summary.label];
  if (folder.state !== "disconnected" && folder.issues.length > 0) {
    parts.push(`${countOf(folder.issues.length, "file")} didn't sync`);
  }
  return parts.join(" · ");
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
