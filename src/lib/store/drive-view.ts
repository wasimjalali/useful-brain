import {
  DRIVE_FILE_ISSUES,
  driveSyncErrorMessage,
  type DriveChange,
  type DriveDraftOutcome,
  type DriveFileIssueCode,
  type DriveFolderStatus,
  type DriveSyncStatus,
} from "../contracts/drive-connector";
import { driveFileUrl, driveFolderUrl } from "../connectors/drive-client";
import { planDriveSync, type DriveIssue, type DriveIssueCode } from "../connectors/drive-listing";
import { sameAcl } from "../connectors/github-tree";
import type { RuntimeEnv } from "../auth/identity-mode";
import { hasRereadBudget } from "../ingest/draft-checks";
import { uploadErrorMessage } from "../ingest/error-codes";
import { aclToReaders, type UploadAcl } from "../ingest/upload-validation";
import { activeGenerationId, draftIsOpen, type SqlExecutor } from "./corpus-d1";
import { driveDocuments, driveFileIssues, driveFailingSince, drivePdfReads, heldByRollback, WAITING_DRIVE_SYNCS, type DriveFolderRow } from "./drive-folders";

const HOUR_MS = 60 * 60 * 1000;

/** The upload codes' copy asks to add the file again, which nobody does for a synced one. */
const NEXT_CHECK = "The next check tries again. If it keeps failing, move it out of the folder.";
const RETRIED: Partial<Record<DriveIssueCode, string>> = {
  TIMED_OUT: `Reading this file took too long. ${NEXT_CHECK}`,
  READ_FAILED: `We couldn't read this file. ${NEXT_CHECK}`,
  NOT_RECEIVED: `We couldn't read this file. ${NEXT_CHECK}`,
  INTERNAL: `Something went wrong with this file. ${NEXT_CHECK}`,
};

function issueReason(code: DriveIssueCode): string {
  return RETRIED[code] ?? (Object.hasOwn(DRIVE_FILE_ISSUES, code)
    ? DRIVE_FILE_ISSUES[code as DriveFileIssueCode]
    : uploadErrorMessage(code as string)!);
}

type SyncRow = {
  status: DriveSyncStatus;
  error_code: string | null;
  error_item: string | null;
  created_at: number;
  finished_at: number | null;
};

type ChangeRow = DraftRow & AclRow & {
  finished_at: number;
  changes_json: string;
  auto_published: number;
};

/** What a sync's draft is now. */
export type DraftRow = {
  state: string;
  generation_error: string | null;
  check_status: string | null;
  closed_at: number | null;
};

export function draftOutcome(row: DraftRow): DriveDraftOutcome {
  switch (row.state) {
    case "active":
    case "archived":
      return "published";
    case "failed":
      if (row.generation_error === "DISCARDED") return "discarded";
      // A failed draft stays open in Sources until an admin discards it, unless the failure closed it too.
      return row.closed_at === null ? "blocked" : "failed";
    case "ready":
      return "ready";
    default:
      return row.check_status === "failed" || row.check_status === "paused" ? "blocked" : "checking";
  }
}

/** The readers a sync or a live document was given. */
export type AclRow = { access_scope: UploadAcl["accessScope"]; allowed_roles: string; allowed_departments: string };

export function hasReaders(row: AclRow, acl: UploadAcl): boolean {
  return sameAcl(acl, {
    accessScope: row.access_scope,
    allowedRoles: JSON.parse(row.allowed_roles) as string[],
    allowedDepartments: JSON.parse(row.allowed_departments) as string[],
  });
}

/**
 * Whether live documents of this source have other readers than `acl`. A published sync leaves none: it gives every
 * document the readers it was asked with, also one whose file can't be read any more.
 */
export async function liveReadersDiffer(db: SqlExecutor, sourceId: string, acl: UploadAcl): Promise<boolean> {
  const { results } = await db
    .prepare(
      `SELECT DISTINCT k.access_scope, k.allowed_roles, k.allowed_departments
       FROM document_catalog k JOIN documents d ON d.id = k.document_id
       WHERE k.generation_id = (SELECT active_generation_id FROM corpus_state WHERE singleton = 1) AND d.source_id = ?`,
    )
    .bind(sourceId)
    .all<AclRow>();
  return results.some((row) => !hasReaders(row, acl));
}

/**
 * How many of the folder's files Sync now would read again but for the day's check runs, counted now, so it's 0 again
 * after midnight UTC. It's the sync's own plan over the live documents and what's recorded about them; Drive isn't
 * asked. A file with no document yet isn't counted: Sync now reads it whatever the budget.
 */
async function waitingRereads(
  db: SqlExecutor,
  folder: DriveFolderRow,
  issues: DriveIssue[],
  runtimeEnv: RuntimeEnv,
  now: number,
): Promise<number> {
  if (await hasRereadBudget(db, runtimeEnv, now)) return 0;
  const base = await activeGenerationId(db);
  if (!base) return 0;
  const documents = await driveDocuments(db, base, folder.sourceId);
  // A file that failed may have changed since its document was read: the recorded version is the newer one.
  const failed = new Map(issues.map((issue) => [issue.fileId, issue.version]));
  // One replaced by hand in Sources records no version, and Sync now fetches it whatever the budget.
  const synced = documents.filter(({ version }) => version !== "");
  const files = synced.map(({ fileId, name, version }) => ({
    fileId,
    name,
    version: failed.get(fileId) ?? version,
    versionWithoutId: null,
    size: 0,
    exportAs: null,
    sha256: null,
    md5: null,
  }));
  return planDriveSync({
    listing: { ok: true, name: folder.name, digest: "", files, issues: [] },
    acl: folder.acl,
    documents,
    known: issues,
    read: await drivePdfReads(db, folder.id),
    retry: true,
    maxRereads: Infinity,
  }).reread.length;
}

/** One folder as Settings shows it. `names` resolves the admin who turned publishing on. */
export async function driveFolderStatus(
  db: SqlExecutor,
  folder: DriveFolderRow,
  names: ReadonlyMap<string, string>,
  runtimeEnv: RuntimeEnv,
  now = Date.now(),
): Promise<DriveFolderStatus> {
  const [since, documents, last, change, issues, draftOpen, held, unsynced] = await Promise.all([
    db
      .prepare(
        `SELECT ${driveFailingSince("?2", "?3")} AS failing,
                (SELECT MIN(finished_at) FROM (${WAITING_DRIVE_SYNCS}) WHERE drive_folder_id = f.id) AS waiting
         FROM drive_folders f WHERE f.id = ?1 AND f.state = 'connected'`,
      )
      .bind(folder.id, now - 24 * HOUR_MS, now - 3 * HOUR_MS)
      .first<{ failing: number | null; waiting: number | null }>(),
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM document_catalog k JOIN documents d ON d.id = k.document_id
         WHERE k.generation_id = (SELECT active_generation_id FROM corpus_state WHERE singleton = 1) AND d.source_id = ?`,
      )
      .bind(folder.sourceId)
      .first<{ n: number }>(),
    db
      .prepare(
        `SELECT status, error_code, error_item, created_at, finished_at FROM drive_syncs
         WHERE drive_folder_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      )
      .bind(folder.id)
      .first<SyncRow>(),
    db
      .prepare(
        `SELECT s.finished_at, s.changes_json, s.access_scope, s.allowed_roles, s.allowed_departments,
                g.state, g.error_code AS generation_error, c.status AS check_status, d.closed_at,
                EXISTS (
                  SELECT 1 FROM admin_audit a WHERE a.action = 'generation.auto_promote' AND a.target_id = s.generation_id
                ) AS auto_published
         FROM drive_syncs s JOIN corpus_generations g ON g.id = s.generation_id
         LEFT JOIN drafts d ON d.generation_id = s.generation_id
         LEFT JOIN draft_checks c ON c.generation_id = s.generation_id
         WHERE s.drive_folder_id = ? AND s.status = 'succeeded'
         ORDER BY s.created_at DESC, s.rowid DESC LIMIT 1`,
      )
      .bind(folder.id)
      .first<ChangeRow>(),
    driveFileIssues(db, folder.id),
    draftIsOpen(db),
    heldByRollback(db),
    liveReadersDiffer(db, folder.sourceId, folder.acl),
  ]);
  const syncing = last?.status === "queued" || last?.status === "running";
  const connected = folder.state === "connected";
  const rereadsWaiting = connected && !syncing && !draftOpen ? await waitingRereads(db, folder, issues, runtimeEnv, now) : 0;
  return {
    id: folder.id,
    name: folder.name,
    url: driveFolderUrl(folder.folderId),
    state: folder.state,
    readers: aclToReaders(folder.acl),
    autoPublish: {
      on: folder.autoPublishBy !== null,
      by: folder.autoPublishBy === null ? null : (names.get(folder.autoPublishBy) ?? null),
      stopped: folder.autoPublishStopped,
      held: folder.autoPublishBy !== null && held,
    },
    revision: folder.revision,
    documents: documents?.n ?? 0,
    waiting: connected && !syncing && draftOpen && folder.nextSyncAt <= now,
    unsynced,
    failingSince: since?.failing ?? null,
    unpublishedSince: since?.waiting ?? null,
    rereadsWaiting,
    nextCheckAt: connected && !syncing ? folder.nextSyncAt : null,
    lastSync: last
      ? {
          status: last.status,
          startedAt: last.created_at,
          finishedAt: last.finished_at,
          error: last.error_code === null ? null : driveSyncErrorMessage(last.error_code, last.error_item),
        }
      : null,
    lastChange: change
      ? {
          at: change.finished_at,
          changes: (JSON.parse(change.changes_json) as DriveChange[]).map(({ kind, name }) => ({ kind, name })),
          outcome: draftOutcome(change),
          outdated: !hasReaders(change, folder.acl),
          autoPublished: change.auto_published === 1,
        }
      : null,
    issues: issues.map((issue) => ({ name: issue.name, url: driveFileUrl(issue.fileId), reason: issueReason(issue.code) })),
  };
}
