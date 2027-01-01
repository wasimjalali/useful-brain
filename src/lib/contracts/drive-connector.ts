import type { UploadReaders } from "./sources";

/**
 * Google Drive sync between Brain and Settings (docs/decisions/0017-google-drive-sync.md).
 * Nothing here carries a credential: the service account key stays on Ingestion.
 */

export type DriveFolderState = "connected" | "paused" | "disconnected";
export type DriveSyncStatus = "queued" | "running" | "succeeded" | "no_changes" | "failed";

/** What became of the draft a sync opened. */
export type DriveDraftOutcome =
  /** Still being built or checked. */
  | "checking"
  /** Every check passed; it waits for an admin's Promote in Sources. */
  | "ready"
  /** Live, by an admin's click or by itself (`autoPublished`). */
  | "published"
  /** Its checks failed or paused, so it can't go live as it is. Still open in Sources. */
  | "blocked"
  /** It failed and closed by itself: nothing is left to act on in Sources. */
  | "failed"
  | "discarded";

export type DriveChange = { kind: "added" | "changed" | "removed"; name: string };

export type DriveFolderStatus = {
  id: string;
  name: string;
  /** The folder in Google Drive. */
  url: string;
  state: DriveFolderState;
  readers: UploadReaders;
  /**
   * `by` names the admin who turned it on. `stopped` is true when that person isn't an active admin any more, so drafts
   * wait for a click. `held` is true after a rollback, until an admin promotes a draft.
   */
  autoPublish: { on: boolean; by: string | null; stopped: boolean; held: boolean };
  /** Send it back with an edit; a stale one changes nothing. */
  revision: number;
  /** Documents from this folder that readers have now. */
  documents: number;
  /** Due for a check, but another draft is open in Sources. It starts once that's promoted or discarded. */
  waiting: boolean;
  /** Live files still have other readers than the ones above. */
  unsynced: boolean;
  /** When its syncs started failing. Null while they work, and for one that isn't connected. */
  failingSince: number | null;
  /** When Drive's oldest change that isn't live yet was found, whatever became of its draft. */
  unpublishedSince: number | null;
  /** Files that can't be read again until the day's check runs are back, at midnight UTC. */
  rereadsWaiting: number;
  nextCheckAt: number | null;
  lastSync: {
    status: DriveSyncStatus;
    startedAt: number;
    finishedAt: number | null;
    /** Why it failed, in plain words. */
    error: string | null;
  } | null;
  /** The newest sync that found changes; it can be older than `lastSync`. */
  lastChange: {
    at: number;
    changes: DriveChange[];
    outcome: DriveDraftOutcome;
    /** It was made with other readers than the ones above. */
    outdated: boolean;
    autoPublished: boolean;
  } | null;
  /** Files in the folder that aren't synced, and why in plain words. */
  issues: Array<{ name: string; url: string; reason: string }>;
};

/** `GET /admin/connectors/drive`. `shareAddress` is null until the operator adds the key. */
export type DriveConnectorResponse = { shareAddress: string | null; folders: DriveFolderStatus[] };

/** A folder an admin can connect. `sharedBy` is who shared it, when Drive says. */
export type DriveFolderOption = { name: string; url: string; sharedBy: string | null };
/**
 * `GET /admin/connectors/drive/shared`: the folders shared with the address that aren't connected, last shared first.
 * `more` is true when the list isn't complete.
 */
export type DriveSharedResponse = { folders: DriveFolderOption[]; more: boolean };
/** `POST /admin/connectors/drive/check`: the folder behind a pasted link. Nothing is stored. */
export type DriveCheckInput = { link: string };
export type DriveCheckResponse = { folder: DriveFolderOption };
/** `GET /admin/connectors/drive/nested`: each disconnected folder (by id) that sits inside a connected one, by name. */
export type DriveNestedResponse = { inside: Record<string, string> };

/** Every write. `stale` means someone changed the folder first and nothing was written. */
export type DriveFolderMutation = { outcome: "updated" | "stale"; folder: DriveFolderStatus };

/** `POST /admin/connectors/drive`: connects the folder and starts its first sync. */
export type DriveConnectInput = { link: string; readers: UploadReaders };
/** `POST /admin/connectors/drive/:id/readers` */
export type DriveReadersInput = { readers: UploadReaders; revision: number };
/** `POST /admin/connectors/drive/:id/auto-publish` */
export type DriveAutoPublishInput = { on: boolean; revision: number };
/** `POST /admin/connectors/drive/:id/sync`. One key per click, so a retried request returns the same sync. */
export type DriveSyncInput = { idempotencyKey: string };
/** `POST /admin/connectors/drive/:id/(pause|resume|disconnect)` take no body and are safe to repeat. */
export type DriveFolderAction = "pause" | "resume" | "disconnect";

/**
 * Every message the Drive routes refuse with. Brain answers only with these and
 * the web actions pass on only these.
 */
export const DRIVE_COPY = {
  link: "Paste the link of a Google Drive folder.",
  readers: "Pick who can read these files.",
  revision: "Reload this folder and try again.",
  syncKey: "Reload this folder and try again.",
  notSetUp: "Google Drive isn't set up yet. The operator needs to add its key.",
  notShared: "Useful Brain can't open this folder. Share it with the address in step 1, then try again.",
  notAFolder: "That link opens a file. Paste the link of a folder.",
  trashed: "This folder is in the trash in Google Drive.",
  alreadyConnected: "This folder is already connected.",
  tooManyFolders: "You can connect up to 20 folders. Disconnect one first.",
  rateLimited: "Google Drive is busy. Try again in a minute.",
  unavailable: "Google Drive didn't answer. Try again.",
  syncRunning: "Wait for the running sync to finish.",
  stopping: "This folder's last sync is still stopping. Try again in a minute.",
  notConnected: "Connect this folder again to sync it.",
  paused: "Resume this folder to sync it.",
} as const;

/** Why a whole sync failed. `{item}` is the folder it's about. */
const SYNC_ERRORS: Record<string, string> = {
  KEY_UNAVAILABLE: "Google Drive isn't set up. The operator needs to check its key.",
  FOLDER_NOT_SHARED: "Useful Brain can't open this folder any more. Share it with the share address again. Nothing was removed.",
  FOLDER_TRASHED: "This folder is in the trash in Google Drive. Nothing was removed.",
  SUBFOLDER_CLOSED: 'Useful Brain can\'t open the folder "{item}" inside this one. Share it too, or move it out. Nothing was removed.',
  LISTING_INCOMPLETE: "Google Drive didn't list every file. Nothing was removed, and the next check tries again.",
  FOLDER_CHANGING: "Files kept changing while they were read. The next check tries again.",
  TOO_MANY_FILES: "This folder holds more than 500 files or 200 folders. Connect a smaller one.",
  RATE_LIMITED: "Google Drive is limiting requests. The next check tries again.",
  DRIVE_UNAVAILABLE: "Google Drive didn't answer. The next check tries again.",
  MODELS_UNAVAILABLE: "The AI service wasn't available. Overview says why. The next check tries again.",
  TIMED_OUT: "The sync took too long and was stopped. The next check tries again.",
  DRAFT_BUSY: "Another draft was opened first. The sync starts again once that's promoted or discarded.",
  BASE_CHANGED: "The live documents changed while files were read. The next check tries again.",
  DISCARDED: "The draft was discarded.",
  DRAFT_CLOSED: "The draft couldn't be finished. The next check tries again.",
  PAUSED: "Stopped because the folder was paused.",
  DISCONNECTED: "Stopped because the folder was disconnected.",
};

export function driveSyncErrorMessage(code: string, item: string | null): string {
  // A code with an item is about that one file, except when no model answered and for the message that names a folder.
  if (item !== null && code !== "MODELS_UNAVAILABLE" && !SYNC_ERRORS[code]?.includes("{item}")) {
    return `"${item}" couldn't be read this time. The next check tries again. If it keeps failing, move it out of the folder.`;
  }
  const message = SYNC_ERRORS[code] ?? "A file couldn't be read this time. The next check tries again.";
  return message.replace("{item}", item ?? "unknown");
}

/** Why one file isn't synced, for the codes only Drive has. Upload codes keep their own copy. */
export const DRIVE_FILE_ISSUES = {
  EXPORT_TOO_LARGE: "Google can't export a Doc or Sheet over 10 MB. Split it into smaller files.",
  DOWNLOAD_BLOCKED: "Its owner turned off downloads for viewers. Turn them on in Google Drive.",
  NOT_DELIVERED: "Google Drive didn't deliver this file. The next check tries again. If it keeps failing, move it out of the folder.",
  SHORTCUT: "This is a shortcut, and shortcuts aren't followed. Move the file itself into the folder.",
  TYPE_NOT_SYNCED: "This file type isn't synced. Use a Google Doc or Sheet, PDF, Word, Excel, CSV, text or an image.",
} as const;

export type DriveFileIssueCode = keyof typeof DRIVE_FILE_ISSUES;
