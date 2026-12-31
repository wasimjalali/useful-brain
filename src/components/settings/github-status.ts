import { syncFailureMessage } from "@/components/admin/sources/sources-mappers";
import { CHECKING_NOTE, FIRST_SYNC_NOTE, OLD_DRAFT, UNSYNCED, type ConnectorSummary } from "@/components/settings/connector-summary";
import type { GithubConnectorStatus } from "@/lib/contracts/github-connector";

type LastSync = GithubConnectorStatus["lastSync"];

export function isGithubSyncing({ lastSync }: GithubConnectorStatus): boolean {
  return lastSync?.status === "queued" || lastSync?.status === "running";
}

/** A sync or its draft's checks are on their way, so the panel reads again until they settle. */
export function isGithubMoving(connector: GithubConnectorStatus): boolean {
  return connector.status !== "revoked" && (isGithubSyncing(connector) || connector.lastChange?.outcome === "checking");
}

/** Why the last sync failed, in the words Sources' sync history uses. A code with no copy shows as itself. */
export function githubSyncReason(sync: LastSync): string | null {
  return sync?.errorCode ? (syncFailureMessage(sync.errorCode) ?? sync.errorCode) : null;
}

/**
 * Where the repository stands, in the same order as a Drive folder (folderSummary). While any draft is open Brain
 * refuses a sync, so the next step is that draft.
 */
export function githubSummary(connector: GithubConnectorStatus): ConnectorSummary {
  const summary = ownSummary(connector);
  if (!connector.draftOpen || summary.next !== "sync") return summary;
  // Nothing starts by itself once that draft is gone, so what still has to be synced says how.
  if (connector.lastSync === null || summary.label === UNSYNCED) {
    const live = connector.lastSync === null ? "" : "Files already live keep the old settings. ";
    return { ...summary, tone: "warning", detail: `${live}Promote or discard the open draft, then press Sync now.`, next: "sources" };
  }
  return {
    ...summary,
    detail: [summary.detail, "You can sync again once the open draft is promoted or discarded."].filter(Boolean).join(" "),
    next: "sources",
  };
}

function ownSummary(connector: GithubConnectorStatus): ConnectorSummary {
  const { status, lastSync, lastChange } = connector;
  const say = (label: string, more: Partial<Omit<ConnectorSummary, "label">> = {}): ConnectorSummary => ({
    label,
    tone: "faint",
    detail: null,
    at: null,
    next: "sync",
    moving: isGithubMoving(connector),
    ...more,
  });
  const draft = lastChange?.outcome;

  if (status === "revoked") {
    return say("Disconnected", { detail: "Files already live stay until you delete them in Sources.", next: "reconnect" });
  }
  if (isGithubSyncing(connector)) {
    const running = lastSync?.status === "running";
    return lastChange === null
      ? say(running ? "First sync running" : "First sync queued", { tone: "muted", detail: FIRST_SYNC_NOTE, next: "syncing" })
      : say(running ? "Syncing" : "Sync queued", { tone: "muted", next: "syncing" });
  }
  if (lastChange?.outdated && (draft === "checking" || draft === "ready")) {
    return say(OLD_DRAFT.label, { tone: "warning", detail: OLD_DRAFT.detail, next: "sources" });
  }
  if (draft === "checking") {
    return say("Checking the draft", { tone: "muted", detail: CHECKING_NOTE, next: null });
  }
  if (draft === "ready") {
    return say("A draft is ready to promote", { tone: "warning", next: "sources" });
  }
  if (draft === "blocked") {
    return say("The draft can't go live", { tone: "danger", detail: "Its checks failed or are paused. Sources says why.", next: "sources" });
  }
  if (status === "needs_token") {
    return say("Needs a new token", { tone: "warning", detail: "GitHub refused the old one. Paste a new token to sync again.", next: "token" });
  }
  if (lastSync?.status === "failed") {
    // A discarded draft or a newer version ended it: the connection itself is fine.
    return connector.failingSince === null
      ? say("Sync stopped", { detail: githubSyncReason(lastSync), at: lastSync.finishedAt })
      : say("Sync failed", { tone: "danger", detail: githubSyncReason(lastSync), at: lastSync.finishedAt });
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
  if (connector.unsynced) {
    return say(UNSYNCED, { tone: "warning", detail: "Files already live keep the old settings until you sync and promote." });
  }
  return say("Up to date", { tone: "success", at: lastSync.finishedAt });
}
