import type { DriveClientErrorCode } from "./drive-client";

/** Ingestion's answer about one pasted folder: its name, or a fixed code. */
export type DriveFolderCheck =
  | { ok: true; name: string }
  | { ok: false; code: "NOT_A_FOLDER" | "TRASHED" | "NOT_SHARED" | Exclude<DriveClientErrorCode, "NOT_FOUND"> };

/** Brain's private binding to Ingestion (`DriveAccess` in workers/ingestion/src/index.ts), which alone holds the Drive key. */
export type DriveAccessPort = {
  /** The service account's address, or null while its key isn't set. */
  shareAddress(): Promise<string | null>;
  checkFolder(folderId: string): Promise<DriveFolderCheck>;
};
