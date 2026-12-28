/**
 * What one Drive sync has to do: the whole folder tree, listed and compared
 * with the documents readers have now (docs/decisions/0017-google-drive-sync.md).
 *
 * Drive has no commit to pin and its change feed misses files inside a moved
 * folder, so every sync lists the full tree. A listing counts only when it's
 * complete: a page Drive calls incomplete, or a folder the account can see but
 * not open (Drive lists it as empty), fails it. Nothing is ever removed on a
 * failed listing.
 */

import type { DriveFileIssueCode } from "../contracts/drive-connector";
import type { UploadErrorCode } from "../contracts/sources";
import { sha256Hex } from "../ingest/digests";
import { fileExtension, MAX_UPLOAD_BYTES, type UploadAcl, type UploadExtension } from "../ingest/upload-validation";
import { DriveClientError, FOLDER_MIME, SHORTCUT_MIME, type DriveClient, type DriveEntry } from "./drive-client";
import { isPermanentFileFailure, isRetracted, sameAcl } from "./github-tree";

export const DRIVE_LIMITS = { maxFiles: 500, maxFolders: 200 };
/** The longest path kept for a file. Drive allows deeper and longer names than a document needs. */
const MAX_NAME_CHARS = 400;

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Google's own formats come in as the Office file they export to, so they read like an upload of it. */
const EXPORTS: Record<string, { extension: UploadExtension; mimeType: string }> = {
  "application/vnd.google-apps.document": { extension: "docx", mimeType: DOCX_MIME },
  "application/vnd.google-apps.spreadsheet": { extension: "xlsx", mimeType: XLSX_MIME },
};

/** For a file whose name carries no extension, which Drive allows. */
const EXTENSION_OF_MIME: Record<string, UploadExtension> = {
  "application/pdf": "pdf",
  [DOCX_MIME]: "docx",
  [XLSX_MIME]: "xlsx",
  "text/csv": "csv",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "text/markdown": "md",
  "text/plain": "txt",
};

export type DriveIssueCode = UploadErrorCode | DriveFileIssueCode;

export type DriveFile = {
  fileId: string;
  /** Where it sits under the shared folder, with the extension it's read as: "Policies/Leave.docx". */
  name: string;
  /**
   * A hash of what the file is now: its bytes' checksum, or a Google Doc's last
   * edit and file id, and its type and name, so a rename or a move counts as a
   * change. The stored original and the document both carry it.
   */
  version: string;
  /**
   * A Google file's version from before the file id was part of it (#400), which
   * documents synced then still carry. `null` for a file with a checksum.
   */
  versionWithoutId: string | null;
  size: number;
  /** The format to export a Google file to; `null` downloads the file's own bytes. */
  exportAs: string | null;
  sha256: string | null;
  md5: string | null;
};

/** A file the sync leaves out, and why. */
export type DriveIssue = { fileId: string; name: string; version: string; code: DriveIssueCode };

/** One of this folder's documents in the live generation. */
export type DriveDocument = { documentId: string; fileId: string; version: string; name: string; acl: UploadAcl };

export type ListingFailure = {
  ok: false;
  code: "FOLDER_NOT_SHARED" | "FOLDER_TRASHED" | "SUBFOLDER_CLOSED" | "LISTING_INCOMPLETE" | "TOO_MANY_FILES";
  item: string | null;
};

export type DriveListing = { ok: true; name: string; digest: string; files: DriveFile[]; issues: DriveIssue[] };

/** Drive allows a slash in a name; here it separates folders. */
const segment = (name: string) => name.replaceAll("/", "-");

async function toFile(entry: DriveEntry, folderPath: string): Promise<DriveFile | DriveIssue> {
  const path = `${folderPath}${segment(entry.name)}`;
  const exported = EXPORTS[entry.mimeType];
  const added = exported?.extension ?? (fileExtension(entry.name) ? null : EXTENSION_OF_MIME[entry.mimeType]);
  const name = (added ? `${path.slice(0, MAX_NAME_CHARS)}.${added}` : path.slice(-MAX_NAME_CHARS)).trim();
  const checksum = entry.sha256 ?? entry.md5;
  const hashed = [checksum ?? entry.modifiedTime, entry.mimeType, name];
  // With no checksum only the file id tells two files of one name and time apart.
  const version = await sha256Hex(JSON.stringify(checksum === null ? [...hashed, entry.id] : hashed));
  const versionWithoutId = checksum === null ? await sha256Hex(JSON.stringify(hashed)) : null;
  const issue = (code: DriveIssueCode): DriveIssue => ({ fileId: entry.id, name, version, code });
  if (entry.mimeType === SHORTCUT_MIME) {
    return issue("SHORTCUT");
  }
  if (!exported && (entry.mimeType.startsWith("application/vnd.google-apps.") || !fileExtension(name))) {
    return issue("TYPE_NOT_SYNCED");
  }
  if (!entry.canDownload) {
    // Not the file's own version: once downloads are on it's fetched again, unlike one whose export Drive refused.
    return { ...issue("DOWNLOAD_BLOCKED"), version: await sha256Hex(JSON.stringify([version, "blocked"])) };
  }
  // A Google file's `size` is its storage, not its export's: Google itself stops a large export.
  if (!exported && (entry.size ?? 0) > MAX_UPLOAD_BYTES) {
    return issue("FILE_TOO_LARGE");
  }
  return {
    fileId: entry.id,
    name,
    version,
    versionWithoutId,
    size: exported ? 0 : (entry.size ?? 0),
    exportAs: exported?.mimeType ?? null,
    sha256: entry.sha256,
    md5: entry.md5,
  };
}

function byFileId(a: { fileId: string }, b: { fileId: string }): number {
  return a.fileId < b.fileId ? -1 : a.fileId > b.fileId ? 1 : 0;
}

/**
 * Lists the folder and everything under it. `skipFolders` are folders with a
 * connection of their own: their files belong to that one, with its readers.
 * A Drive failure throws (`DriveClientError`); an answer that can't be trusted
 * to be complete is returned as a failure.
 */
export async function listDriveFolder(
  client: Pick<DriveClient, "getFolder" | "listChildren">,
  folderId: string,
  skipFolders: ReadonlySet<string>,
  limits = DRIVE_LIMITS,
): Promise<DriveListing | ListingFailure> {
  const fail = (code: ListingFailure["code"], item: string | null = null): ListingFailure => ({ ok: false, code, item });
  let root;
  try {
    root = await client.getFolder(folderId);
  } catch (error) {
    if (error instanceof DriveClientError && error.code === "NOT_FOUND") {
      return fail("FOLDER_NOT_SHARED");
    }
    throw error;
  }
  if (root.trashed) {
    return fail("FOLDER_TRASHED");
  }
  if (!root.isFolder || !root.canListChildren) {
    return fail("FOLDER_NOT_SHARED");
  }
  const files: DriveFile[] = [];
  const issues: DriveIssue[] = [];
  const seenFiles = new Set<string>();
  const seenFolders = new Set([folderId]);
  const queue = [{ id: folderId, path: "" }];
  for (let next = queue.shift(); next; next = queue.shift()) {
    let pageToken: string | null = null;
    do {
      let page: Awaited<ReturnType<DriveClient["listChildren"]>>;
      try {
        page = await client.listChildren(next.id, pageToken);
      } catch (error) {
        // The folder went away between its parent's listing and its own.
        if (error instanceof DriveClientError && error.code === "NOT_FOUND") {
          return fail("LISTING_INCOMPLETE");
        }
        throw error;
      }
      if (page.incomplete) {
        return fail("LISTING_INCOMPLETE");
      }
      for (const entry of page.entries) {
        if (entry.mimeType === FOLDER_MIME) {
          if (skipFolders.has(entry.id) || seenFolders.has(entry.id)) {
            continue;
          }
          if (!entry.canListChildren) {
            return fail("SUBFOLDER_CLOSED", entry.name);
          }
          seenFolders.add(entry.id);
          queue.push({ id: entry.id, path: `${next.path}${segment(entry.name)}/` });
        } else if (!seenFiles.has(entry.id)) {
          seenFiles.add(entry.id);
          const file = await toFile(entry, next.path);
          if ("code" in file) {
            issues.push(file);
          } else {
            files.push(file);
          }
        }
        if (seenFiles.size > limits.maxFiles || seenFolders.size > limits.maxFolders) {
          return fail("TOO_MANY_FILES");
        }
      }
      pageToken = page.nextPageToken;
    } while (pageToken !== null);
  }
  files.sort(byFileId);
  issues.sort(byFileId);
  const digest = await sha256Hex(
    JSON.stringify([files.map((file) => [file.fileId, file.version]), issues.map((issue) => [issue.fileId, issue.version, issue.code])]),
  );
  return { ok: true, name: root.name, digest, files, issues };
}

/** An added or changed file. `previous` is the document it replaces. */
export type PlannedFile = { file: DriveFile; previous: { documentId: string; aclMatches: boolean } | null };

/** A planned file that can't come in, with what it would have replaced. */
type LeftOut = { code: DriveIssueCode; previous: PlannedFile["previous"] };

export type DrivePlan = {
  /** To read and index. */
  fetch: PlannedFile[];
  /** Documents that leave the draft. */
  remove: Array<{ documentId: string; name: string }>;
  /** Every file left out, for Settings. */
  issues: DriveIssue[];
};

/**
 * Whether a file left out also takes its old document with it: that document
 * has readers the folder no longer has, or the file was emptied and its old
 * text would live on. Otherwise the last version that worked stays.
 */
export function dropsOldVersion({ code, previous }: LeftOut): boolean {
  return previous !== null && (!previous.aclMatches || isRetracted(code));
}

/**
 * Compares a listing with the folder's live documents. A file is unchanged only
 * when its version and its readers both match. A version from before file ids
 * counts too, so shipping them re-reads nothing, unless two listed files or two
 * documents had it: one of those may hold the other's text. `known` holds the files that
 * failed before: one with the same version would fail the same way, so it's
 * left out without being fetched again. An admin's own sync passes none.
 */
export function planDriveSync(input: {
  listing: DriveListing;
  acl: UploadAcl;
  documents: readonly DriveDocument[];
  known: readonly DriveIssue[];
}): DrivePlan {
  const { listing, acl } = input;
  const documents = new Map(input.documents.map((document) => [document.fileId, document]));
  const known = new Map(input.known.map((issue) => [issue.fileId, issue]));
  const plan: DrivePlan = { fetch: [], remove: [], issues: [] };
  const previousOf = (fileId: string): PlannedFile["previous"] => {
    const document = documents.get(fileId);
    return document ? { documentId: document.documentId, aclMatches: sameAcl(document.acl, acl) } : null;
  };
  const leaveOut = (issue: DriveIssue) => {
    plan.issues.push(issue);
    if (dropsOldVersion({ code: issue.code, previous: previousOf(issue.fileId) })) {
      const document = documents.get(issue.fileId)!;
      plan.remove.push({ documentId: document.documentId, name: document.name });
    }
  };
  listing.issues.forEach(leaveOut);
  const withoutId = new Set<string>();
  const shared = new Set<string>();
  for (const { versionWithoutId } of listing.files) {
    if (versionWithoutId !== null) {
      (withoutId.has(versionWithoutId) ? shared : withoutId).add(versionWithoutId);
    }
  }
  const stored = new Set<string>();
  for (const { version } of input.documents) {
    (stored.has(version) ? shared : stored).add(version);
  }
  const isVersionOf = (file: DriveFile, stored: string) =>
    stored === file.version || (stored === file.versionWithoutId && !shared.has(stored));
  for (const file of listing.files) {
    const previous = previousOf(file.fileId);
    if (previous?.aclMatches && isVersionOf(file, documents.get(file.fileId)!.version)) {
      continue;
    }
    const failed = known.get(file.fileId);
    if (failed && isVersionOf(file, failed.version) && isPermanentIssue(failed.code)) {
      leaveOut({ ...failed, name: file.name });
    } else {
      plan.fetch.push({ file, previous });
    }
  }
  const listed = new Set([...listing.files, ...listing.issues].map((item) => item.fileId));
  for (const document of input.documents) {
    if (!listed.has(document.fileId)) {
      plan.remove.push({ documentId: document.documentId, name: document.name });
    }
  }
  return plan;
}

const DRIVE_ISSUE_KIND: Record<DriveFileIssueCode, "permanent" | "transient"> = {
  EXPORT_TOO_LARGE: "permanent",
  DOWNLOAD_BLOCKED: "permanent",
  SHORTCUT: "permanent",
  TYPE_NOT_SYNCED: "permanent",
  NOT_DELIVERED: "transient",
};

/** Codes a retry can't fix: the same version of the file fails the same way. */
export function isPermanentIssue(code: DriveIssueCode): boolean {
  return Object.hasOwn(DRIVE_ISSUE_KIND, code)
    ? DRIVE_ISSUE_KIND[code as DriveFileIssueCode] === "permanent"
    : isPermanentFileFailure(code as UploadErrorCode);
}
