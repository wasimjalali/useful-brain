import type { DriveClientErrorCode, SharedDriveFolder } from "./drive-client";

/** Ingestion's answer about one pasted folder: its name, or a fixed code. */
export type DriveFolderCheck =
  | { ok: true; name: string }
  | { ok: false; code: "NOT_A_FOLDER" | "TRASHED" | "NOT_SHARED" | Exclude<DriveClientErrorCode, "NOT_FOUND"> };

type DriveFailure = { ok: false; code: DriveClientErrorCode };

/** The folders shared with the service account, or a fixed code. */
export type SharedFoldersAnswer = { ok: true; folders: SharedDriveFolder[]; more: boolean } | DriveFailure;

/** The outer folder each inner one sits inside, by Drive id. One that sits in none is left out. */
export type OuterFoldersAnswer = { ok: true; outer: Record<string, string> } | DriveFailure;

/** Brain's private binding to Ingestion (`DriveAccess` in workers/ingestion/src/index.ts), which alone holds the Drive key. */
export type DriveAccessPort = {
  /** The service account's address, or null while its key isn't set. */
  shareAddress(): Promise<string | null>;
  checkFolder(folderId: string): Promise<DriveFolderCheck>;
  sharedFolders(): Promise<SharedFoldersAnswer>;
  outerFolders(inner: string[], outer: string[]): Promise<OuterFoldersAnswer>;
};
