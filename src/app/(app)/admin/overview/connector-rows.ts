import { OLD_DRAFT, statusLine, UNSYNCED } from "@/components/settings/connector-summary";
import { countOf, driveOverview, isMoving, isSyncing } from "@/components/settings/drive-status";
import { githubSummary, isGithubMoving, isGithubSyncing } from "@/components/settings/github-status";
import type { SystemRowView } from "@/lib/contracts/admin-insights-view";
import type { DriveConnectorResponse, DriveFolderStatus } from "@/lib/contracts/drive-connector";
import type { GithubConnectorResponse, GithubConnectorStatus } from "@/lib/contracts/github-connector";
import { timeAgo } from "@/lib/format";

/** What every connector row's id starts with. */
export const CONNECTOR_ROW = "connector-";
const SETTINGS = { github: "/admin/overview?settings=github", drive: "/admin/overview?settings=google-drive" };
const SOURCES = "/admin/sources";
const DAY_MS = 86_400_000;

/** A connector's own state. `failed`: it couldn't be read. Null: this install has none to ask, as on the demo. */
export type ConnectorRead<T> = T | "failed" | null;

/** One thing wrong with one connection. Nothing here depends on what else is wrong, so no problem hides another. */
type Problem = { status: "error" | "warning" | "idle"; detail: string; href: string };

/** Live documents says what the open draft needs. */
const saysDraft = (row: SystemRowView) => row.id.startsWith("index-draft_") && row.status !== "ok";
const longAgo = (at: number, now: number) => now - at >= DAY_MS;

/** What can be wrong with a Drive folder and a GitHub repository alike. `draftSaid`: Live documents names the draft. */
function commonProblems(
  { failingSince, unsynced, lastSync, lastChange }: DriveFolderStatus | GithubConnectorStatus,
  { settings, syncing, draftSaid, now }: { settings: string; syncing: boolean; draftSaid: boolean; now: number },
): Problem[] {
  const draft = lastChange?.outcome;
  const open = draft === "checking" || draft === "ready" || draft === "blocked";
  const problems: Problem[] = [];
  if (failingSince !== null) {
    const detail = longAgo(failingSince, now)
      ? `Hasn't synced since it failed ${timeAgo(failingSince, now)}`
      : statusLine({ label: "Sync failed", at: failingSince }, now);
    problems.push({ status: "error", detail, href: settings });
  }
  if (lastChange?.outdated && (draft === "checking" || draft === "ready")) problems.push({ status: "warning", detail: OLD_DRAFT.label, href: SOURCES });
  if (draft === "ready" && !draftSaid) problems.push({ status: "warning", detail: "A draft is ready to promote", href: SOURCES });
  if (draft === "blocked" && !draftSaid) problems.push({ status: "error", detail: "The draft can't go live", href: SOURCES });
  if (draft === "failed" && !draftSaid && lastSync?.status !== "no_changes") problems.push({ status: "error", detail: "The draft failed", href: settings });
  if (unsynced && !open && !syncing) problems.push({ status: "warning", detail: UNSYNCED, href: settings });
  return problems;
}

function githubProblems(connector: GithubConnectorStatus, draftSaid: boolean, now: number): Problem[] {
  const settings = SETTINGS.github;
  // A refused token is why the syncs fail, so it's said once.
  const refused = connector.status === "needs_token";
  const problems = commonProblems(refused ? { ...connector, failingSince: null } : connector, {
    settings, syncing: isGithubSyncing(connector), draftSaid, now,
  });
  if (refused) problems.push({ status: "warning", detail: "Needs a new token", href: settings });
  // A draft was open when it was connected, and nothing starts the first sync later.
  if (connector.lastSync === null) problems.push({ status: "warning", detail: "Not synced yet", href: settings });
  return problems;
}

const hasWaitingDraft = ({ lastChange }: DriveFolderStatus) => lastChange?.outcome === "ready" || lastChange?.outcome === "blocked";

/** Live documents' row, with how long ago Drive's change in the waiting draft was first found once that's over a day. */
export function datedDraft(system: SystemRowView[], drive: ConnectorRead<DriveConnectorResponse>, now: number): SystemRowView[] {
  const since = drive && drive !== "failed" ? drive.folders.find(hasWaitingDraft)?.unpublishedSince : null;
  if (!since || !longAgo(since, now)) return system;
  return system.map((row) => (saysDraft(row) ? { ...row, detail: `${row.detail}, with changes found ${timeAgo(since, now)}` } : row));
}

function folderProblems(folder: DriveFolderStatus, draftSaid: boolean, now: number): Problem[] {
  const settings = SETTINGS.drive;
  const problems = commonProblems(folder, { settings, syncing: isSyncing(folder), draftSaid, now });
  const { state, unpublishedSince } = folder;
  // Its own draft waiting for an admin is the same news, and already said (datedDraft).
  if (!hasWaitingDraft(folder) && unpublishedSince !== null && longAgo(unpublishedSince, now)) {
    problems.push({ status: "warning", detail: `Changes found ${timeAgo(unpublishedSince, now)} aren't live yet`, href: SOURCES });
  }
  if (state === "paused") problems.push({ status: "idle", detail: "Paused", href: settings });
  return problems;
}

/** Files Drive's folders hold that aren't synced, as one row: a video in a folder is no fault, but nobody should have to guess. */
function leftOutRow(folders: DriveFolderStatus[]): SystemRowView[] {
  const having = folders.filter((folder) => folder.issues.length > 0);
  if (having.length === 0) return [];
  const files = countOf(having.reduce((sum, folder) => sum + folder.issues.length, 0), "file");
  const one = having.length === 1;
  return [{
    id: `${CONNECTOR_ROW}drive-left-out`,
    name: one ? `Google Drive, ${having[0]!.name}` : "Google Drive",
    status: "idle",
    detail: one ? `${files} didn't sync` : `${files} in ${having.length} folders didn't sync`,
    href: SETTINGS.drive,
  }];
}

/**
 * The connected connectors as Overview's rows: one for each thing wrong, with its own source and link, or one that says
 * where the connector stands. `system`: the other rows, whose Live documents may already say what the open draft needs.
 */
export function connectorRows(
  { drive, github }: { drive: ConnectorRead<DriveConnectorResponse>; github: ConnectorRead<GithubConnectorResponse> },
  system: SystemRowView[],
  now: number,
): SystemRowView[] {
  const draftSaid = system.some(saysDraft);
  const unread = (id: string, name: string, href: string): SystemRowView => ({ id, name, status: "error", detail: "Couldn't load", href });
  const rowsOf = (id: string, name: string, problems: Problem[], moving: boolean) =>
    problems.map((problem, index): SystemRowView => ({ id: `${id}-${index}`, name, ...problem, ...(moving ? { moving } : {}) }));

  const rows: SystemRowView[] = [];
  const githubId = `${CONNECTOR_ROW}github`;
  if (github === "failed") rows.push(unread(githubId, "GitHub", SETTINGS.github));
  else if (github?.connector && github.connector.status !== "revoked") {
    const { connector } = github;
    const problems = githubProblems(connector, draftSaid, now);
    rows.push(
      ...(problems.length > 0
        ? rowsOf(githubId, `GitHub, ${connector.repository.split("/")[1]!}`, problems, isGithubMoving(connector))
        : [quietRow(githubId, "GitHub", githubSummary(connector), now)]),
    );
  }
  const driveId = `${CONNECTOR_ROW}drive`;
  if (drive === "failed") rows.push(unread(driveId, "Google Drive", SETTINGS.drive));
  else if (drive) {
    const folders = drive.folders.filter((folder) => folder.state !== "disconnected");
    const found = [
      ...folders.flatMap((folder) => rowsOf(`${driveId}-${folder.id}`, `Google Drive, ${folder.name}`, folderProblems(folder, draftSaid, now), isMoving(folder))),
      ...leftOutRow(folders),
    ];
    const overview = driveOverview(folders);
    rows.push(...(found.length > 0 || !overview ? found : [quietRow(driveId, "Google Drive", overview.summary, now)]));
  }
  return rows;
}

/** A connector with nothing wrong. Only what Settings shows green is green here: a sync on its way is grey. */
function quietRow(id: string, name: string, summary: ReturnType<typeof githubSummary>, now: number): SystemRowView {
  const { label, at, tone } = summary;
  const green = tone === "success";
  // GitHub is only checked when someone asks, so green says when that was.
  const detail = green && at !== null ? `${label}, checked ${timeAgo(at, now)}` : statusLine(summary, now);
  return { id, name, status: green ? "ok" : "idle", detail, ...(summary.moving ? { moving: true } : {}) };
}
