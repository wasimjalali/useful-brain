/**
 * Connected Google Drive folders and their syncs (corpus migration 0010,
 * docs/decisions/0017-google-drive-sync.md).
 *
 * Every admin edit lands with its audit row in one batch. A reader or publish
 * edit is a compare-and-set on `revision`. The guarded draft writes a sync
 * makes are the GitHub connector's (connector-syncs.ts, `DRIVE_LEDGER`).
 */

import type { DriveChange, DriveFolderAction, DriveFolderState } from "../contracts/drive-connector";
import type { DriveDocument, DriveIssue, DriveIssueCode, PdfRead, PdfTry } from "../connectors/drive-listing";
import { PDF_READER } from "../ingest/pdf-reader";
import type { UploadAcl } from "../ingest/upload-validation";
import { adminAuditStatement, audited, type SqlCondition } from "./admin-audit";
import { DRIVE_LEDGER, failSync, SYNC_DEADLINE_MS, syncBatchId, type SyncStatus } from "./connector-syncs";
import { newBoundedId } from "./conversations";
import { promoteGeneration, type AdminChange, type SqlExecutor } from "./corpus-d1";
import { claimDiscard, draftRevisionSql } from "./drafts";
import { GenerationTransitionError } from "./generations";

export const MAX_DRIVE_FOLDERS = 20;
/** How often a folder is checked for changes. */
export const DRIVE_CHECK_EVERY_MS = 60 * 60 * 1000;
/** How long a Drive sync's draft waits for a person before it gives way, the first time. */
export const DRIVE_DRAFT_WAITS_MS = 24 * 60 * 60 * 1000;
/** Each further time it waits twice as long, at most this many times doubled. */
const MAX_DOUBLINGS = 5;

type Statement = ReturnType<SqlExecutor["prepare"]>;
type AclColumns = { access_scope: UploadAcl["accessScope"]; allowed_roles: string; allowed_departments: string };

export type DriveFolderRow = {
  id: string;
  sourceId: string;
  /** Drive's own id. */
  folderId: string;
  name: string;
  acl: UploadAcl;
  state: DriveFolderState;
  autoPublishBy: string | null;
  autoPublishStopped: boolean;
  nextSyncAt: number;
  revision: number;
};

function toAcl(row: AclColumns): UploadAcl {
  return {
    accessScope: row.access_scope,
    allowedRoles: JSON.parse(row.allowed_roles) as string[],
    allowedDepartments: JSON.parse(row.allowed_departments) as string[],
  };
}

async function selectFolders(db: SqlExecutor, where: string, ...params: string[]): Promise<DriveFolderRow[]> {
  const rows = await db
    .prepare(
      `SELECT id, source_id, folder_id, name, access_scope, allowed_roles, allowed_departments, state,
              auto_publish_by, auto_publish_stopped, next_sync_at, revision
       FROM drive_folders WHERE ${where} ORDER BY created_at, id`,
    )
    .bind(...params)
    .all<
      AclColumns & {
        id: string;
        source_id: string;
        folder_id: string;
        name: string;
        state: DriveFolderState;
        auto_publish_by: string | null;
        auto_publish_stopped: number;
        next_sync_at: number;
        revision: number;
      }
    >();
  return rows.results.map((row) => ({
    id: row.id,
    sourceId: row.source_id,
    folderId: row.folder_id,
    name: row.name,
    acl: toAcl(row),
    state: row.state,
    autoPublishBy: row.auto_publish_by,
    autoPublishStopped: row.auto_publish_stopped === 1,
    nextSyncAt: row.next_sync_at,
    revision: row.revision,
  }));
}

export function listDriveFolders(db: SqlExecutor): Promise<DriveFolderRow[]> {
  return selectFolders(db, "1 = 1");
}

export async function getDriveFolder(db: SqlExecutor, id: string): Promise<DriveFolderRow | null> {
  return (await selectFolders(db, "id = ?", id))[0] ?? null;
}

/** One admin change to a folder: the audit row, then the update, both only while `guard` holds. */
async function changeFolder(
  db: SqlExecutor,
  input: {
    id: string;
    by: AdminChange;
    action: string;
    after: Record<string, unknown>;
    guard: SqlCondition;
    set: string;
    params: Array<string | number | null>;
    now: number;
  },
): Promise<boolean> {
  const { id, by, now } = input;
  const folder = await getDriveFolder(db, id);
  const audit = adminAuditStatement(
    db,
    {
      adminPrincipalId: by.adminPrincipalId,
      action: input.action,
      targetType: "drive_folder",
      targetId: id,
      before: folder ? { readers: folder.acl } : null,
      after: { folder: folder?.name, ...input.after },
      requestId: by.requestId,
    },
    {
      sql: `EXISTS (SELECT 1 FROM drive_folders WHERE id = ? AND ${input.guard.sql})`,
      params: [id, ...input.guard.params],
    },
    now,
  );
  const results = await db.batch([
    audit.statement as unknown as Statement,
    db
      .prepare(
        `UPDATE drive_folders SET ${input.set}, revision = revision + 1, updated_by = ?, updated_at = ?
         WHERE id = ? AND ${audit.ifAudited.sql}`,
      )
      .bind(...input.params, by.adminPrincipalId, now, id, ...(audit.ifAudited.params as string[])),
  ]);
  return audited(results);
}

const NO_LIVE_SYNC = `NOT EXISTS (
  SELECT 1 FROM drive_syncs s WHERE s.drive_folder_id = drive_folders.id AND s.status IN ('queued', 'running')
)`;

/**
 * Connects a folder, or a disconnected one again: its row is reused, so its
 * documents keep their ids. Not while a sync from before the disconnect is
 * still stopping: it would go on with the readers it started with.
 */
export async function connectDriveFolder(
  db: SqlExecutor,
  input: { folderId: string; name: string; acl: UploadAcl; by: AdminChange; now?: number },
): Promise<{ outcome: "connected"; id: string } | { outcome: "already_connected" | "sync_running" | "too_many" }> {
  const now = input.now ?? Date.now();
  const { folderId, name, acl, by } = input;
  const [existing] = await selectFolders(db, "folder_id = ?", folderId);
  if (existing && existing.state !== "disconnected") {
    return { outcome: "already_connected" };
  }
  const id = existing?.id ?? newBoundedId("df");
  const sourceId = existing?.sourceId ?? `source-${id}`;
  const readers = [acl.accessScope, JSON.stringify(acl.allowedRoles), JSON.stringify(acl.allowedDepartments)] as const;
  const audit = adminAuditStatement(
    db,
    {
      adminPrincipalId: by.adminPrincipalId,
      action: "drive.connect",
      targetType: "drive_folder",
      targetId: id,
      before: null,
      after: { folder: name, readers: acl },
      requestId: by.requestId,
    },
    {
      sql: `NOT EXISTS (SELECT 1 FROM drive_folders WHERE folder_id = ? AND (state <> 'disconnected' OR NOT ${NO_LIVE_SYNC}))
            AND (SELECT COUNT(*) FROM drive_folders WHERE state <> 'disconnected') < ?`,
      params: [folderId, MAX_DRIVE_FOLDERS],
    },
    now,
  );
  const ok = audit.ifAudited.params as string[];
  let results;
  try {
    results = await db.batch([
      audit.statement as unknown as Statement,
      db
        .prepare(
          `INSERT INTO sources (id, kind, display_name, config_json, created_at)
           SELECT ?, 'http', ?, '{"provider":"google-drive"}', ? WHERE ${audit.ifAudited.sql}
           ON CONFLICT(id) DO UPDATE SET display_name = excluded.display_name`,
        )
        .bind(sourceId, name, now, ...ok),
      db
        .prepare(
          `INSERT INTO drive_folders (id, source_id, folder_id, name, access_scope, allowed_roles, allowed_departments,
             state, next_sync_at, created_by, updated_by, created_at, updated_at)
           SELECT ?, ?, ?, ?, ?, ?, ?, 'connected', ?, ?, ?, ?, ? WHERE ${audit.ifAudited.sql}
           ON CONFLICT(id) DO UPDATE SET name = excluded.name, access_scope = excluded.access_scope,
             allowed_roles = excluded.allowed_roles, allowed_departments = excluded.allowed_departments,
             state = 'connected', next_sync_at = excluded.next_sync_at, revision = drive_folders.revision + 1,
             updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
        )
        .bind(id, sourceId, folderId, name, ...readers, now, by.adminPrincipalId, by.adminPrincipalId, now, now, ...ok),
      // One of these may hold this folder's files under its own readers: it's checked next, and leaves them out.
      db
        .prepare(
          `UPDATE drive_folders SET next_sync_at = MIN(next_sync_at, ?)
           WHERE id <> ? AND state = 'connected' AND ${audit.ifAudited.sql}`,
        )
        .bind(now, id, ...ok),
    ]);
  } catch (error) {
    // Two first connects of one folder: the other's row won the unique index.
    if (error instanceof Error && error.message.includes("UNIQUE")) {
      return { outcome: "already_connected" };
    }
    throw error;
  }
  if (audited(results)) {
    return { outcome: "connected", id };
  }
  const [current] = await selectFolders(db, "folder_id = ?", folderId);
  if (current && current.state !== "disconnected") {
    return { outcome: "already_connected" };
  }
  const [stopping] = await selectFolders(db, `folder_id = ? AND NOT ${NO_LIVE_SYNC}`, folderId);
  return { outcome: stopping ? "sync_running" : "too_many" };
}

export type FolderEditOutcome = "updated" | "stale" | "sync_running";

/** New readers for the folder. They reach its documents with the next sync, which is due at once. */
export async function setDriveReaders(
  db: SqlExecutor,
  input: { id: string; expectedRevision: number; acl: UploadAcl; by: AdminChange; now?: number },
): Promise<FolderEditOutcome> {
  const now = input.now ?? Date.now();
  const { acl } = input;
  const changed = await changeFolder(db, {
    id: input.id,
    by: input.by,
    action: "drive.readers",
    after: { readers: acl },
    guard: { sql: `revision = ? AND state <> 'disconnected' AND ${NO_LIVE_SYNC}`, params: [input.expectedRevision] },
    set: `access_scope = ?, allowed_roles = ?, allowed_departments = ?, next_sync_at = ?`,
    params: [acl.accessScope, JSON.stringify(acl.allowedRoles), JSON.stringify(acl.allowedDepartments), now],
    now,
  });
  if (changed) {
    return "updated";
  }
  const current = await getDriveFolder(db, input.id);
  return current?.revision === input.expectedRevision && current.state !== "disconnected" ? "sync_running" : "stale";
}

/** Turns "Publish when checks pass" on, under this admin's name, or off. */
export async function setDriveAutoPublish(
  db: SqlExecutor,
  input: { id: string; expectedRevision: number; on: boolean; by: AdminChange; now?: number },
): Promise<FolderEditOutcome> {
  const changed = await changeFolder(db, {
    id: input.id,
    by: input.by,
    action: input.on ? "drive.auto_publish_on" : "drive.auto_publish_off",
    after: {},
    guard: { sql: `revision = ? AND state <> 'disconnected'`, params: [input.expectedRevision] },
    set: `auto_publish_by = ?, auto_publish_stopped = 0`,
    params: [input.on ? input.by.adminPrincipalId : null],
    now: input.now ?? Date.now(),
  });
  return changed ? "updated" : "stale";
}

/** Always allowed and safe to repeat: a repeat changes and records nothing. A running sync stops at its next step. */
export async function setDriveFolderState(
  db: SqlExecutor,
  input: { id: string; action: DriveFolderAction; by: AdminChange; now?: number },
): Promise<void> {
  const now = input.now ?? Date.now();
  const change = {
    pause: { from: `state = 'connected'`, set: `state = 'paused'`, params: [] },
    resume: { from: `state = 'paused'`, set: `state = 'connected', sync_failing_since = NULL, next_sync_at = ?`, params: [now] },
    disconnect: {
      from: `state <> 'disconnected'`,
      set: `state = 'disconnected', sync_failing_since = NULL, auto_publish_by = NULL, auto_publish_stopped = 0`,
      params: [],
    },
  }[input.action];
  await changeFolder(db, {
    id: input.id,
    by: input.by,
    action: `drive.${input.action}`,
    after: {},
    guard: { sql: change.from, params: [] },
    set: change.set,
    params: change.params,
    now,
  });
}

/** Who turned publishing on for a connected folder, to be checked against the active admins. */
export async function autoPublishers(db: SqlExecutor): Promise<string[]> {
  const rows = await db
    .prepare(`SELECT DISTINCT auto_publish_by AS id FROM drive_folders WHERE auto_publish_by IS NOT NULL`)
    .all<{ id: string }>();
  return rows.results.map((row) => row.id);
}

/** Publishing by itself stops while the admin behind it isn't one, and goes on when they are again. */
export async function markAutoPublisher(db: SqlExecutor, principalId: string, active: boolean): Promise<void> {
  await db
    .prepare(`UPDATE drive_folders SET auto_publish_stopped = ? WHERE auto_publish_by = ? AND auto_publish_stopped <> ?`)
    .bind(active ? 0 : 1, principalId, active ? 0 : 1)
    .run();
}

// ---- syncs ---------------------------------------------------------------

export type DriveSyncRequest =
  /** A new queued sync, or the one this key already made. `publish` is false once its job reached the queue. */
  | { outcome: "accepted"; syncId: string; publish: boolean }
  /** A draft is open. The folder is due as soon as it closes. */
  | { outcome: "waiting" }
  | { outcome: "sync_running" | "paused" | "not_connected" };

async function replayed(db: SqlExecutor, key: string, now: number): Promise<DriveSyncRequest | null> {
  const row = await db
    .prepare(`SELECT id, status, job_enqueued_at, deadline_at FROM drive_syncs WHERE idempotency_key = ?`)
    .bind(key)
    .first<{ id: string; status: SyncStatus; job_enqueued_at: number | null; deadline_at: number }>();
  return row
    ? { outcome: "accepted", syncId: row.id, publish: row.status === "queued" && row.job_enqueued_at === null && row.deadline_at > now }
    : null;
}

/**
 * Queues a sync with a copy of the folder's readers, only while the folder is
 * connected and no draft is open, and moves its next check an hour on. The
 * workflow checks both again.
 */
export async function requestDriveSync(
  db: SqlExecutor,
  input: { id: string; idempotencyKey: string; trigger: "manual" | "schedule"; requestedBy: string; now?: number },
): Promise<DriveSyncRequest> {
  const now = input.now ?? Date.now();
  const replay = await replayed(db, input.idempotencyKey, now);
  if (replay) {
    return replay;
  }
  const syncId = `ds-${crypto.randomUUID()}`;
  try {
    const [inserted] = await db.batch([
      db
        .prepare(
          `INSERT INTO drive_syncs (id, drive_folder_id, idempotency_key, trigger_kind, status, access_scope,
             allowed_roles, allowed_departments, requested_by, deadline_at, created_at, updated_at)
           SELECT ?, f.id, ?, ?, 'queued', f.access_scope, f.allowed_roles, f.allowed_departments, ?, ?, ?, ?
           FROM drive_folders f
           WHERE f.id = ? AND f.state = 'connected' AND NOT EXISTS (SELECT 1 FROM drafts d WHERE d.closed_at IS NULL)`,
        )
        .bind(syncId, input.idempotencyKey, input.trigger, input.requestedBy, now + SYNC_DEADLINE_MS, now, now, input.id),
      db
        .prepare(`UPDATE drive_folders SET next_sync_at = ? WHERE id = ? AND EXISTS (SELECT 1 FROM drive_syncs WHERE id = ?)`)
        .bind(now + DRIVE_CHECK_EVERY_MS, input.id, syncId),
    ]);
    if ((inserted?.meta?.changes ?? 0) > 0) {
      return { outcome: "accepted", syncId, publish: true };
    }
  } catch (error) {
    if (!(error instanceof Error && error.message.includes("UNIQUE"))) {
      throw error;
    }
    // A concurrent replay of this key won, or the folder already has a live sync.
    return (await replayed(db, input.idempotencyKey, now)) ?? { outcome: "sync_running" };
  }
  const folder = await getDriveFolder(db, input.id);
  if (folder?.state !== "connected") {
    return { outcome: folder?.state === "paused" ? "paused" : "not_connected" };
  }
  await makeDriveFolderDue(db, input.id, now);
  return { outcome: "waiting" };
}

async function makeDriveFolderDue(db: SqlExecutor, id: string, now: number): Promise<void> {
  await db.prepare(`UPDATE drive_folders SET next_sync_at = MIN(next_sync_at, ?) WHERE id = ?`).bind(now, id).run();
}

/** Connected folders whose hourly check is due and that aren't syncing. None while a draft is open: they wait. */
export async function dueDriveFolders(db: SqlExecutor, now = Date.now()): Promise<Array<{ id: string; dueAt: number; by: string }>> {
  const rows = await db
    .prepare(
      `SELECT id, next_sync_at, updated_by FROM drive_folders
       WHERE state = 'connected' AND next_sync_at <= ? AND ${NO_LIVE_SYNC}
         AND NOT EXISTS (SELECT 1 FROM drafts d WHERE d.closed_at IS NULL)
       ORDER BY next_sync_at, id`,
    )
    .bind(now)
    .all<{ id: string; next_sync_at: number; updated_by: string }>();
  return rows.results.map((row) => ({ id: row.id, dueAt: row.next_sync_at, by: row.updated_by }));
}

export type DriveSync = {
  id: string;
  trigger: "manual" | "schedule";
  status: SyncStatus;
  acl: UploadAcl;
  generationId: string | null;
  requestedBy: string;
  deadlineAt: number;
  folder: DriveFolderRow;
};

export async function getDriveSync(db: SqlExecutor, id: string): Promise<DriveSync | null> {
  const row = await db
    .prepare(
      `SELECT id, drive_folder_id, trigger_kind, status, access_scope, allowed_roles, allowed_departments,
              generation_id, requested_by, deadline_at
       FROM drive_syncs WHERE id = ?`,
    )
    .bind(id)
    .first<
      AclColumns & {
        id: string;
        drive_folder_id: string;
        trigger_kind: DriveSync["trigger"];
        status: SyncStatus;
        generation_id: string | null;
        requested_by: string;
        deadline_at: number;
      }
    >();
  const folder = row ? await getDriveFolder(db, row.drive_folder_id) : null;
  if (!row || !folder) {
    return null;
  }
  return {
    id: row.id,
    trigger: row.trigger_kind,
    status: row.status,
    acl: toAcl(row),
    generationId: row.generation_id,
    requestedBy: row.requested_by,
    deadlineAt: row.deadline_at,
    folder,
  };
}

/**
 * Every other folder an admin ever connected, so a sync leaves out one that sits inside its own. A disconnected one
 * stays out too: its readers were picked for it, and the outer folder's could be wider.
 */
export async function otherFolderIds(db: SqlExecutor, id: string): Promise<Set<string>> {
  const folders = await selectFolders(db, "id <> ?", id);
  return new Set(folders.map((folder) => folder.folderId));
}

/** The folder's documents in a generation, as a sync compares them. One without its Drive id or version fails the read instead of looking removed. */
export async function driveDocuments(db: SqlExecutor, generationId: string, sourceId: string): Promise<DriveDocument[]> {
  const rows = await db
    .prepare(
      `SELECT k.document_id, k.file_name, k.metadata, k.access_scope, k.allowed_roles, k.allowed_departments
       FROM document_catalog k JOIN documents d ON d.id = k.document_id
       WHERE k.generation_id = ? AND d.source_id = ? ORDER BY k.document_id`,
    )
    .bind(generationId, sourceId)
    .all<AclColumns & { document_id: string; file_name: string; metadata: string }>();
  return rows.results.map((row) => {
    const metadata = JSON.parse(row.metadata) as { source_path?: unknown; source_sha?: unknown; pdf_reader?: unknown };
    if (typeof metadata.source_path !== "string" || typeof metadata.source_sha !== "string") {
      throw new Error("a Drive document has no recorded file id or version");
    }
    return {
      documentId: row.document_id,
      fileId: metadata.source_path,
      version: metadata.source_sha,
      name: row.file_name,
      acl: toAcl(row),
      pdfReader: typeof metadata.pdf_reader === "number" ? metadata.pdf_reader : null,
    };
  });
}

export async function driveFileIssues(db: SqlExecutor, id: string): Promise<DriveIssue[]> {
  const rows = await db
    .prepare(`SELECT file_id, version, name, error_code FROM drive_file_issues WHERE drive_folder_id = ? ORDER BY name, file_id`)
    .bind(id)
    .all<{ file_id: string; version: string; name: string; error_code: string }>();
  return rows.results.map((row) => ({
    fileId: row.file_id,
    version: row.version,
    name: row.name,
    code: row.error_code as DriveIssueCode,
  }));
}

/** The folder's PDFs that were tried without changing a document, and the reader's version that did. */
export async function drivePdfReads(db: SqlExecutor, id: string): Promise<PdfTry[]> {
  const rows = await db
    .prepare(`SELECT file_id, version, reader, failed_tries, tried_at FROM drive_pdf_reads WHERE drive_folder_id = ?`)
    .bind(id)
    .all<{ file_id: string; version: string; reader: number; failed_tries: number; tried_at: number }>();
  return rows.results.map((row) => ({ fileId: row.file_id, version: row.version, reader: row.reader, failedTries: row.failed_tries, triedAt: row.tried_at }));
}

/** Counts a sync's try of a PDF that failed for a reason that may pass, at once: the sync itself may still fail. */
export async function recordFailedPdfTry(
  db: SqlExecutor,
  input: { syncId: string; folderId: string; file: PdfRead; now?: number },
): Promise<void> {
  const isSame = "version = excluded.version AND reader = excluded.reader";
  await db
    .prepare(
      `INSERT INTO drive_pdf_reads (drive_folder_id, file_id, version, reader, failed_tries, tried_at, sync_id) VALUES (?, ?, ?, ?, 1, ?, ?)
       ON CONFLICT (drive_folder_id, file_id) DO UPDATE SET
         failed_tries = CASE WHEN ${isSame} THEN failed_tries + (sync_id <> excluded.sync_id) ELSE 1 END,
         version = excluded.version, reader = excluded.reader, tried_at = excluded.tried_at, sync_id = excluded.sync_id
       WHERE NOT (${isSame} AND failed_tries = 0)`,
    )
    .bind(input.folderId, input.file.fileId, input.file.version, PDF_READER, input.now ?? Date.now(), input.syncId)
    .run();
}

/** The text of a live document. */
export async function liveBody(db: SqlExecutor, generationId: string, documentId: string): Promise<string | null> {
  const row = await db
    .prepare(`SELECT body FROM document_bodies WHERE generation_id = ? AND document_id = ?`)
    .bind(generationId, documentId)
    .first<{ body: string }>();
  return row?.body ?? null;
}

/** A renamed folder, in Settings and beside its documents in Sources. */
export async function renameDriveFolder(db: SqlExecutor, folder: DriveFolderRow, name: string, now = Date.now()): Promise<void> {
  await db.batch([
    db.prepare(`UPDATE drive_folders SET name = ?, updated_at = ? WHERE id = ?`).bind(name, now, folder.id),
    db.prepare(`UPDATE sources SET display_name = ? WHERE id = ?`).bind(name, folder.sourceId),
  ]);
}

export type RecordedChange = DriveChange & { documentId: string };

/**
 * What a sync that's about to end did: its changes, and the files it left out
 * in place of the last sync's, and the PDFs it needn't read again. Only while it's still live, and safe to repeat.
 */
export async function recordDriveResult(
  db: SqlExecutor,
  input: { syncId: string; folderId: string; changes: RecordedChange[]; issues: DriveIssue[]; read: PdfRead[]; now?: number },
): Promise<void> {
  const now = input.now ?? Date.now();
  const live = `EXISTS (SELECT 1 FROM drive_syncs WHERE id = ? AND status IN ('queued', 'running'))`;
  await db.batch([
    db
      .prepare(`UPDATE drive_syncs SET changes_json = ?, updated_at = ? WHERE id = ? AND status IN ('queued', 'running')`)
      .bind(JSON.stringify(input.changes), now, input.syncId),
    db.prepare(`DELETE FROM drive_file_issues WHERE drive_folder_id = ? AND ${live}`).bind(input.folderId, input.syncId),
    db
      .prepare(
        `INSERT INTO drive_file_issues (drive_folder_id, file_id, version, name, error_code, updated_at)
         SELECT ?, value ->> 'fileId', value ->> 'version', value ->> 'name', value ->> 'code', ?
         FROM json_each(?) WHERE ${live}`,
      )
      .bind(input.folderId, now, JSON.stringify(input.issues), input.syncId),
    db
      .prepare(
        `INSERT INTO drive_pdf_reads (drive_folder_id, file_id, version, reader, failed_tries, tried_at, sync_id)
         SELECT ?, value ->> 'fileId', value ->> 'version', ?, 0, ?, ? FROM json_each(?) WHERE ${live}
         ON CONFLICT (drive_folder_id, file_id) DO UPDATE SET version = excluded.version, reader = excluded.reader,
           failed_tries = 0, tried_at = excluded.tried_at, sync_id = excluded.sync_id`,
      )
      .bind(input.folderId, PDF_READER, now, input.syncId, JSON.stringify(input.read), input.syncId),
  ]);
}

/** These ended because of what else was going on in Sources, so the folder is due again at once instead of in an hour. */
const TRY_SOON = new Set(["DRAFT_BUSY", "BASE_CHANGED"]);

export async function failDriveSync(
  db: SqlExecutor,
  sync: { id: string; folderId: string },
  code: string,
  item: string | null,
  now = Date.now(),
): Promise<void> {
  await db
    .prepare(`UPDATE drive_syncs SET error_item = ? WHERE id = ? AND status IN ('queued', 'running')`)
    .bind(item, sync.id)
    .run();
  if ((await failSync(db, sync.id, code, { now }, DRIVE_LEDGER)) && TRY_SOON.has(code)) {
    await makeDriveFolderDue(db, sync.folderId, now);
  }
}

/**
 * Hourly checks that found nothing or failed leave one row, the last, instead of 24 a day. The newest that found nothing
 * stays too: it says that what an older sync found is settled (WAITING_DRIVE_SYNCS).
 */
export async function tidyDriveSyncs(db: SqlExecutor, sync: { id: string; folderId: string }): Promise<void> {
  await db
    .prepare(
      `DELETE FROM drive_syncs WHERE drive_folder_id = ? AND id <> ? AND trigger_kind = 'schedule'
         AND generation_id IS NULL AND status IN ('no_changes', 'failed')
         AND id IS NOT (
           SELECT id FROM drive_syncs WHERE drive_folder_id = ? AND status = 'no_changes' ORDER BY created_at DESC, rowid DESC LIMIT 1
         )`,
    )
    .bind(sync.folderId, sync.id, sync.folderId)
    .run();
}

// ---- a draft nobody added to ----------------------------------------------

/** Nothing in the draft but what this sync put there. The folder's readers on a document whose file can't be read are its own. */
const holdsOnlySync = (generationId: string, syncId: string): SqlCondition => ({
  sql: `NOT EXISTS (SELECT 1 FROM upload_batches WHERE generation_id = ? AND id <> ?)
      AND NOT EXISTS (
        SELECT 1 FROM draft_actions a JOIN drive_syncs s ON s.id = ?
        WHERE a.generation_id = ? AND a.kind <> 'recheck' AND NOT (
          a.kind = 'readers' AND a.status = 'done' AND a.sets_dates = 0 AND a.access_scope = s.access_scope
          AND a.allowed_roles = s.allowed_roles AND a.allowed_departments = s.allowed_departments
          AND EXISTS (SELECT 1 FROM json_each(s.changes_json) WHERE value ->> 'documentId' = a.document_id)
        )
      )`,
  params: [generationId, syncBatchId(syncId), syncId, generationId],
});

const PUBLISHED = `(g.promoted_at IS NOT NULL OR g.state IN ('active', 'archived'))`;

/**
 * What connected folders' syncs found and nobody has published: every result since the folder was connected, last went
 * live or last matched what's live. One that gave way and was made again keeps its first row here, so how long a change
 * has waited never starts over. `takes_away`: it removes documents or gives them other readers than the folder's live
 * ones, which the owner hears about sooner.
 */
export const WAITING_DRIVE_SYNCS = `
  SELECT s.drive_folder_id, s.finished_at,
    EXISTS (SELECT 1 FROM json_each(s.changes_json) WHERE value ->> 'kind' = 'removed') OR EXISTS (
      SELECT 1 FROM (
        SELECT p.access_scope, p.allowed_roles, p.allowed_departments
        FROM drive_syncs p JOIN corpus_generations g ON g.id = p.generation_id
        WHERE p.drive_folder_id = s.drive_folder_id AND p.status = 'succeeded' AND ${PUBLISHED}
        ORDER BY p.created_at DESC LIMIT 1
      ) live
      WHERE live.access_scope <> s.access_scope OR live.allowed_roles <> s.allowed_roles
        OR live.allowed_departments <> s.allowed_departments
    ) AS takes_away
  FROM drive_syncs s JOIN drive_folders f ON f.id = s.drive_folder_id AND f.state = 'connected'
  WHERE s.status = 'succeeded'
    AND NOT EXISTS (
      SELECT 1 FROM drive_syncs p LEFT JOIN corpus_generations g ON g.id = p.generation_id
      WHERE p.drive_folder_id = s.drive_folder_id AND p.created_at >= s.created_at
        AND (p.status = 'no_changes' OR (p.status = 'succeeded' AND ${PUBLISHED}))
    )
    AND NOT EXISTS (
      SELECT 1 FROM admin_audit a
      WHERE a.action = 'drive.connect' AND a.target_id = s.drive_folder_id AND a.created_at > s.created_at
    )`;

/**
 * When a connected folder `f`'s syncs started failing, or when it was due if nothing has checked it since `dayAgo` with
 * no draft in the way since `recently`. NULL while they work.
 */
export const driveFailingSince = (dayAgo: string, recently: string) => `COALESCE(f.sync_failing_since, CASE
  WHEN f.next_sync_at < ${dayAgo} AND NOT EXISTS (SELECT 1 FROM drafts WHERE closed_at IS NULL OR closed_at > ${recently})
  THEN f.next_sync_at END)`;

/**
 * Discards the open draft when a Drive sync made it, nobody added to it and it has waited a day for a person: its checks
 * failed, or they passed and another folder waits behind it. Nothing is lost, since its folder syncs again by itself, an
 * hour later so that the ones that waited go first. That reads and embeds the same files again, so each time it waits
 * twice as long, until something of the folder goes live. A folder that isn't connected makes no other draft, so its one
 * stays. So does an admin's draft and a GitHub sync's: an admin starts those, and nothing would start them again. True
 * when it gave way.
 */
export async function letDriveDraftGiveWay(db: SqlExecutor, now = Date.now()): Promise<boolean> {
  const draft = await db
    .prepare(
      `SELECT d.generation_id, s.id AS sync_id, s.drive_folder_id, ${draftRevisionSql("d.generation_id")} AS revision
       FROM drafts d JOIN draft_checks c ON c.generation_id = d.generation_id
       JOIN drive_syncs s ON s.generation_id = d.generation_id AND s.status = 'succeeded'
       JOIN drive_folders own ON own.id = s.drive_folder_id AND own.state = 'connected'
       WHERE d.closed_at IS NULL AND c.finished_at <= ? - ? * (1 << MIN(MAX((
         SELECT COUNT(*) FROM (${WAITING_DRIVE_SYNCS}) w WHERE w.drive_folder_id = own.id
       ) - 1, 0), ${MAX_DOUBLINGS})) AND (c.status = 'failed' OR (c.status = 'passed' AND EXISTS (
         SELECT 1 FROM drive_folders f WHERE f.id <> s.drive_folder_id AND f.state = 'connected' AND f.next_sync_at <= ?
       )))`,
    )
    .bind(now, DRIVE_DRAFT_WAITS_MS, now)
    .first<{ generation_id: string; sync_id: string; drive_folder_id: string; revision: number }>();
  if (!draft) {
    return false;
  }
  const untouched = holdsOnlySync(draft.generation_id, draft.sync_id);
  if (!(await db.prepare(`SELECT 1 AS ok WHERE ${untouched.sql}`).bind(...(untouched.params as string[])).first())) {
    return false;
  }
  // The revision was read first: what someone adds from here on keeps the draft.
  if (!(await claimDiscard(db, draft.generation_id, now, null, draft.revision))) {
    return false;
  }
  await db
    .prepare(`UPDATE drive_folders SET next_sync_at = ? WHERE id = ?`)
    .bind(now + DRIVE_CHECK_EVERY_MS, draft.drive_folder_id)
    .run();
  return true;
}

// ---- publishing without a click -------------------------------------------

/** The newest change of the live documents was a rollback, so nothing publishes by itself until an admin promotes. */
const ROLLED_BACK = `COALESCE((
        SELECT action FROM admin_audit
        WHERE action IN ('generation.promote', 'generation.rollback', 'generation.auto_promote')
        ORDER BY created_at DESC, rowid DESC LIMIT 1
      ), '') = 'generation.rollback'`;

export async function heldByRollback(db: SqlExecutor): Promise<boolean> {
  return (await db.prepare(`SELECT ${ROLLED_BACK} AS held`).first<{ held: number }>())?.held === 1;
}

/**
 * Makes a draft live by itself when an admin allowed it for the folder it came
 * from. Everything is read in the promotion's own batch: the folder still
 * connected with publishing on, under an active admin, with the readers this
 * draft carries; the draft opened by that folder's sync and holding nothing
 * else (`holdsOnlySync`); every check passed with 0 leaks; the live generation still the one the
 * draft was built on. After a rollback nothing publishes by itself until an
 * admin promotes something, or the next sync would undo it. False when it
 * isn't allowed, which is the normal case for any other draft.
 */
export async function autoPromoteDraft(db: SqlExecutor, generationId: string, now = Date.now()): Promise<boolean> {
  const sync = await db
    .prepare(
      `SELECT s.id, f.id AS folder_id, f.name, f.auto_publish_by
       FROM drive_syncs s JOIN drive_folders f ON f.id = s.drive_folder_id
       WHERE s.generation_id = ? AND s.status = 'succeeded' AND f.auto_publish_by IS NOT NULL`,
    )
    .bind(generationId)
    .first<{ id: string; folder_id: string; name: string; auto_publish_by: string }>();
  if (!sync) {
    return false;
  }
  const holdsOnly = holdsOnlySync(generationId, sync.id);
  const guard: SqlCondition = {
    sql: `EXISTS (
        SELECT 1 FROM drive_syncs s JOIN drive_folders f ON f.id = s.drive_folder_id
        WHERE s.id = ? AND s.generation_id = ? AND s.status = 'succeeded' AND f.state = 'connected'
          AND f.auto_publish_by = ? AND f.auto_publish_stopped = 0
          AND f.access_scope = s.access_scope AND f.allowed_roles = s.allowed_roles
          AND f.allowed_departments = s.allowed_departments
      )
      AND EXISTS (
        SELECT 1 FROM drafts d JOIN draft_checks c ON c.generation_id = d.generation_id
        WHERE d.generation_id = ? AND d.closed_at IS NULL
          AND d.base_generation_id IS (SELECT active_generation_id FROM corpus_state WHERE singleton = 1)
          AND c.status = 'passed' AND c.reconciled = 1 AND c.acl_leaks = 0
      )
      AND ${holdsOnly.sql}
      AND NOT (${ROLLED_BACK})`,
    params: [
      sync.id,
      generationId,
      sync.auto_publish_by,
      generationId,
      ...holdsOnly.params,
    ],
  };
  try {
    await promoteGeneration(
      db,
      generationId,
      now,
      { adminPrincipalId: sync.auto_publish_by, requestId: sync.id },
      { guard, action: "generation.auto_promote", after: { folder: sync.name, driveFolderId: sync.folder_id, syncId: sync.id } },
    );
  } catch (error) {
    // Already live (a retried step), or discarded meanwhile.
    if (!(error instanceof GenerationTransitionError)) {
      throw error;
    }
  }
  const live = await db
    .prepare(`SELECT 1 AS live FROM admin_audit WHERE action = 'generation.auto_promote' AND target_id = ?`)
    .bind(generationId)
    .first<{ live: number }>();
  return live !== null;
}
