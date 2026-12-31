/**
 * The connector sync ledger (`connector_syncs`, corpus migration 0007) and the
 * guarded writes a sync makes into its own draft. Plan:
 * docs/plans/2026-12-10-github-connector.md §3 and §5.
 *
 * Every write that a discard, the reaper or a finalize could race carries its
 * guard in the same statement or the same `db.batch`: a sync links to a draft
 * only while the draft is still building, a file row lands only while the sync
 * is `running` on that draft, and a status moves only from the status the
 * caller expects. So a late or repeated step can never undo a finished sync.
 */

import { isGitSha } from "../connectors/github-client";
import type { CatalogEntry } from "../connectors/github-tree";
import { sha256Hex } from "../ingest/digests";
import type { UploadAcl } from "../ingest/upload-validation";
import type { UploadErrorCode } from "../contracts/sources";
import type { SqlExecutor } from "./corpus-d1";

export type SyncStatus = "queued" | "running" | "succeeded" | "no_changes" | "failed";

export type ConnectorSync = {
  id: string;
  connectorId: string;
  status: SyncStatus;
  owner: string;
  repo: string;
  branch: string;
  pathPrefix: string;
  acl: UploadAcl;
  generationId: string | null;
  requestedBy: string;
  deadlineAt: number;
  errorCode: string | null;
};

type SyncRow = {
  id: string;
  connector_id: string;
  status: SyncStatus;
  owner: string;
  repo: string;
  branch: string;
  path_prefix: string;
  access_scope: UploadAcl["accessScope"];
  allowed_roles: string;
  allowed_departments: string;
  generation_id: string | null;
  requested_by: string;
  deadline_at: number;
  error_code: string | null;
};

/** The draft is open and still being built: the guard `createUploadBatch` uses. */
const DRAFT_BUILDING = `EXISTS (
  SELECT 1 FROM drafts d JOIN corpus_generations g ON g.id = d.generation_id
  WHERE d.generation_id = ? AND d.closed_at IS NULL AND g.state IN ('draft', 'indexing')
)`;

/**
 * Where a kind of sync keeps its rows. GitHub's and Drive's tables share the
 * life cycle columns, so every guarded write below is one piece of SQL for both.
 */
export type SyncLedger = {
  syncs: "connector_syncs" | "drive_syncs";
  owners: "connectors" | "drive_folders";
  ownerId: "connector_id" | "drive_folder_id";
};
const GITHUB_LEDGER: SyncLedger = { syncs: "connector_syncs", owners: "connectors", ownerId: "connector_id" };
export const DRIVE_LEDGER: SyncLedger = { syncs: "drive_syncs", owners: "drive_folders", ownerId: "drive_folder_id" };

/** The sync is `running` on this draft. */
const syncRunningOn = (ledger: SyncLedger) => `EXISTS (
  SELECT 1 FROM ${ledger.syncs} s WHERE s.id = ? AND s.status = 'running' AND s.generation_id = ?
)`;

export async function getConnectorSync(db: SqlExecutor, id: string): Promise<ConnectorSync | null> {
  const row = await db
    .prepare(
      `SELECT id, connector_id, status, owner, repo, branch, path_prefix, access_scope, allowed_roles,
              allowed_departments, generation_id, requested_by, deadline_at, error_code
       FROM connector_syncs WHERE id = ?`,
    )
    .bind(id)
    .first<SyncRow>();
  if (!row) {
    return null;
  }
  return {
    id: row.id,
    connectorId: row.connector_id,
    status: row.status,
    owner: row.owner,
    repo: row.repo,
    branch: row.branch,
    pathPrefix: row.path_prefix,
    acl: {
      accessScope: row.access_scope,
      allowedRoles: JSON.parse(row.allowed_roles) as string[],
      allowedDepartments: JSON.parse(row.allowed_departments) as string[],
    },
    generationId: row.generation_id,
    requestedBy: row.requested_by,
    deadlineAt: row.deadline_at,
    errorCode: row.error_code,
  };
}

/** One sync batch per sync, so a re-run of the link finds its own batch. */
export function syncBatchId(syncId: string): string {
  return `${syncId}-batch`;
}

/** A hash of the sync id and path: stable across re-runs and within the 100-character instance id pattern. */
export async function syncFileId(syncId: string, path: string): Promise<string> {
  return `sf-${(await sha256Hex(`${syncId}\n${path}`)).slice(0, 40)}`;
}

/** Derived from the source and the repository path (or Drive file id), so a resync replaces the same document. */
export async function syncDocumentId(sourceId: string, path: string, prefix: "gh" | "gd" = "gh"): Promise<string> {
  return `${prefix}-${(await sha256Hex(`${sourceId}\n${path}`)).slice(0, 32)}`;
}

/**
 * Content-addressed by GitHub's blob SHA or a Drive file's version hash (also
 * 64 hex characters), so a re-run writes the same key.
 */
export function syncedObjectKey(connectorId: string, blobSha: string): string {
  if (!isGitSha(blobSha)) {
    throw new Error("a synced object key needs a validated blob SHA");
  }
  return `connectors/${connectorId}/${blobSha}`;
}

/** The blob SHA or version hash a synced object was stored under, or `null` for any other key. */
export function blobShaOfSyncedObject(r2Key: string): string | null {
  const sha = /^connectors\/[^/]+\/([^/]+)$/.exec(r2Key)?.[1];
  return sha !== undefined && isGitSha(sha) ? sha : null;
}

/**
 * This source's documents in a generation's catalog, as `planSync` diffs them.
 * A connector document without its recorded repository path or blob SHA can't
 * be matched to the listing, so it fails the read instead of looking stale.
 */
export async function connectorCatalog(
  db: SqlExecutor,
  generationId: string,
  sourceId: string,
): Promise<CatalogEntry[]> {
  const rows = await db
    .prepare(
      `SELECT k.document_id, k.metadata, k.access_scope, k.allowed_roles, k.allowed_departments
       FROM document_catalog k JOIN documents d ON d.id = k.document_id
       WHERE k.generation_id = ? AND d.source_id = ? ORDER BY k.document_id`,
    )
    .bind(generationId, sourceId)
    .all<{ document_id: string; metadata: string; access_scope: string; allowed_roles: string; allowed_departments: string }>();
  return rows.results.map((row) => {
    const metadata = JSON.parse(row.metadata) as { source_path?: unknown; source_sha?: unknown };
    if (typeof metadata.source_path !== "string" || typeof metadata.source_sha !== "string") {
      throw new Error("a connector document has no recorded source path or SHA");
    }
    return {
      documentId: row.document_id,
      sourceId,
      path: metadata.source_path,
      sourceSha: metadata.source_sha,
      acl: {
        accessScope: row.access_scope as UploadAcl["accessScope"],
        allowedRoles: JSON.parse(row.allowed_roles) as string[],
        allowedDepartments: JSON.parse(row.allowed_departments) as string[],
      },
    };
  });
}

export async function recordSyncCommit(db: SqlExecutor, syncId: string, commitSha: string, now = Date.now()): Promise<void> {
  await db
    .prepare(`UPDATE connector_syncs SET commit_sha = ?, updated_at = ? WHERE id = ? AND status = 'queued'`)
    .bind(commitSha, now, syncId)
    .run();
}

/**
 * Links a queued sync to the draft it just opened, in one batch: the sync moves
 * to `running` on the draft and its upload batch (the snapshot ACL and the
 * connector's source, copied from the sync row) is inserted, each statement
 * guarded on the draft still building. `claimFinalize` is guarded the other
 * way, so exactly one of the two wins. True when the sync is running on this
 * draft with its batch, which also makes a re-run after a lost answer succeed.
 */
export async function linkSyncToDraft(
  db: SqlExecutor,
  input: { syncId: string; generationId: string; now?: number },
  ledger: SyncLedger = GITHUB_LEDGER,
): Promise<boolean> {
  const now = input.now ?? Date.now();
  const { syncId, generationId } = input;
  const batchId = syncBatchId(syncId);
  await db.batch([
    db
      .prepare(
        `UPDATE ${ledger.syncs} SET generation_id = ?, status = 'running', updated_at = ?
         WHERE id = ? AND status = 'queued' AND ${DRAFT_BUILDING}`,
      )
      .bind(generationId, now, syncId, generationId),
    // job_enqueued_at is set at once: synced files arrive with their object, so
    // the batch needs no delivery-expiry job.
    db
      .prepare(
        `INSERT INTO upload_batches (
           id, generation_id, created_by, access_scope, allowed_roles, allowed_departments,
           idempotency_key, job_enqueued_at, created_at, source_id
         )
         SELECT ?, s.generation_id, s.requested_by, s.access_scope, s.allowed_roles, s.allowed_departments,
           ?, ?, ?, c.source_id
         FROM ${ledger.syncs} s JOIN ${ledger.owners} c ON c.id = s.${ledger.ownerId}
         WHERE s.id = ? AND s.status = 'running' AND s.generation_id = ? AND ${DRAFT_BUILDING}
         ON CONFLICT(id) DO NOTHING`,
      )
      .bind(batchId, batchId, now, now, syncId, generationId, generationId),
  ]);
  const linked = await db
    .prepare(`SELECT 1 AS linked FROM upload_batches WHERE id = ? AND generation_id = ? AND ${syncRunningOn(ledger)}`)
    .bind(batchId, generationId, syncId, generationId)
    .first<{ linked: number }>();
  return linked !== null;
}

export type SyncedFileInput = {
  syncId: string;
  generationId: string;
  fileId: string;
  /** What the next sync matches the document by: a repository path or a Drive file id. */
  path: string;
  /** The name people see and the format it's read as. Defaults to `path`. */
  fileName?: string;
  /** The page of the original, when it has one. */
  sourceUrl?: string;
  size: number;
  documentId: string;
  r2Key: string | null;
  /** A file listed but not fetched is inserted already failed. */
  failedCode: UploadErrorCode | null;
  now?: number;
};

/**
 * Inserts one synced file row, only while the sync is `running` on the draft
 * and the draft is still building, and never twice (`ON CONFLICT DO NOTHING`).
 * Returns the row's stage when it exists and those guards still hold, so the
 * caller starts its workflow instance; `null` means the sync or the draft
 * closed and nothing may be started.
 */
export async function insertSyncedFile(
  db: SqlExecutor,
  input: SyncedFileInput,
  ledger: SyncLedger = GITHUB_LEDGER,
): Promise<string | null> {
  const now = input.now ?? Date.now();
  const batchId = syncBatchId(input.syncId);
  await db
    .prepare(
      `INSERT INTO upload_files (
         id, batch_id, file_name, byte_size, document_id, r2_key, stage, error_code, source_path, source_url, created_at, updated_at
       )
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
       WHERE ${syncRunningOn(ledger)} AND ${DRAFT_BUILDING}
       ON CONFLICT(id) DO NOTHING`,
    )
    .bind(
      input.fileId,
      batchId,
      input.fileName ?? input.path,
      input.size,
      input.documentId,
      input.r2Key,
      input.failedCode ? "failed" : "parsing",
      input.failedCode,
      input.path,
      input.sourceUrl ?? null,
      now,
      now,
      input.syncId,
      input.generationId,
      input.generationId,
    )
    .run();
  return syncedFileStage(db, input.syncId, input.generationId, input.fileId, ledger);
}

/** The stage of a synced file while its sync is still running on a building draft, else `null`. */
export async function syncedFileStage(
  db: SqlExecutor,
  syncId: string,
  generationId: string,
  fileId: string,
  ledger: SyncLedger = GITHUB_LEDGER,
): Promise<string | null> {
  const row = await db
    .prepare(`SELECT stage FROM upload_files WHERE id = ? AND batch_id = ? AND ${syncRunningOn(ledger)} AND ${DRAFT_BUILDING}`)
    .bind(fileId, syncBatchId(syncId), syncId, generationId, generationId)
    .first<{ stage: string }>();
  return row?.stage ?? null;
}

/** The connection's syncs work again, once this one ended well. */
const syncIsGood = (db: SqlExecutor, syncId: string, status: "succeeded" | "no_changes", ledger: SyncLedger) =>
  db
    .prepare(
      `UPDATE ${ledger.owners} SET sync_failing_since = NULL
       WHERE sync_failing_since IS NOT NULL AND id = (SELECT ${ledger.ownerId} FROM ${ledger.syncs} WHERE id = ? AND status = ?)`,
    )
    .bind(syncId, status);

/** Ends a sync that is still in the expected status. False when it had already moved on. */
export async function finishSync(
  db: SqlExecutor,
  syncId: string,
  status: "succeeded" | "no_changes",
  now = Date.now(),
  ledger: SyncLedger = GITHUB_LEDGER,
): Promise<boolean> {
  const from = status === "succeeded" ? "running" : "queued";
  const [result] = await db.batch([
    db
      .prepare(`UPDATE ${ledger.syncs} SET status = ?, finished_at = ?, updated_at = ? WHERE id = ? AND status = ?`)
      .bind(status, now, now, syncId, from),
    syncIsGood(db, syncId, status, ledger),
  ]);
  return (result?.meta?.changes ?? 0) > 0;
}

/**
 * Ends a running sync whose files all failed permanently and that removes nothing,
 * as `no_changes`, and discards its draft, in one batch. Finalizing that draft would
 * only fail `NOTHING_ADDED` and hold `DRAFT_BUSY` until an admin discards it. Applies
 * only while the draft holds nothing but the sync's own batch: an upload or an admin's
 * change that joined the draft keeps it, and the caller finalizes as usual. True when this sync is now
 * `no_changes` on this draft, so a re-run after a lost answer also returns true.
 */
export async function endSyncNothingChanged(
  db: SqlExecutor,
  input: { syncId: string; generationId: string; now?: number },
  ledger: SyncLedger = GITHUB_LEDGER,
): Promise<boolean> {
  const now = input.now ?? Date.now();
  const { syncId, generationId } = input;
  const discarded = `EXISTS (SELECT 1 FROM corpus_generations WHERE id = ? AND state = 'failed' AND error_code = 'DISCARDED')`;
  await db.batch([
    db
      .prepare(
        `UPDATE corpus_generations SET state = 'failed', error_code = 'DISCARDED', updated_at = ?
         WHERE id = ? AND ${DRAFT_BUILDING} AND ${syncRunningOn(ledger)}
           AND NOT EXISTS (SELECT 1 FROM upload_batches WHERE generation_id = ? AND id <> ?)
           AND NOT EXISTS (SELECT 1 FROM draft_actions WHERE generation_id = ?)`,
      )
      .bind(now, generationId, generationId, syncId, generationId, generationId, syncBatchId(syncId), generationId),
    db
      .prepare(`UPDATE drafts SET closed_at = COALESCE(closed_at, ?) WHERE generation_id = ? AND ${discarded}`)
      .bind(now, generationId, generationId),
    db
      .prepare(
        `UPDATE ${ledger.syncs} SET status = 'no_changes', finished_at = ?, updated_at = ?
         WHERE id = ? AND status = 'running' AND generation_id = ? AND ${discarded}`,
      )
      .bind(now, now, syncId, generationId, generationId),
    syncIsGood(db, syncId, "no_changes", ledger),
  ]);
  const ended = await db
    .prepare(`SELECT 1 AS ended FROM ${ledger.syncs} WHERE id = ? AND status = 'no_changes' AND generation_id = ?`)
    .bind(syncId, generationId)
    .first<{ ended: number }>();
  return ended !== null;
}

/**
 * What ends a sync without saying anything about the connection: a draft or an admin got in its way. Any other failure
 * counts toward `sync_failing_since`, DRAFT_CLOSED too: that's a draft that failed under its sync. A discard ends the
 * sync as DISCARDED itself, before the sync can notice (claimDiscard).
 */
const NOT_THE_CONNECTION = new Set([
  "DRAFT_BUSY", "BASE_CHANGED", "DISCARDED", "SYNC_CLOSED", "PAUSED", "DISCONNECTED", "CONNECTOR_REVOKED",
]);

/**
 * Fails a queued or running sync and, when it was running on a draft, fails
 * and closes that draft with the same code, all in one batch: the draft
 * statements run first and match only while the sync is still `running`, so
 * a sync and its draft always end together and a sync that already ended
 * changes nothing. `pastDeadlineAt` makes it the reaper's move: it applies
 * only to a sync whose `deadline_at` is before that time. True when this call
 * ended the sync.
 */
export async function failSync(
  db: SqlExecutor,
  syncId: string,
  errorCode: string,
  options: { now?: number; pastDeadlineAt?: number } = {},
  ledger: SyncLedger = GITHUB_LEDGER,
): Promise<boolean> {
  const now = options.now ?? Date.now();
  const deadline = options.pastDeadlineAt === undefined ? "" : " AND deadline_at < ?";
  const deadlineArgs = options.pastDeadlineAt === undefined ? [] : [options.pastDeadlineAt];
  const runningDraft = `(SELECT generation_id FROM ${ledger.syncs} WHERE id = ? AND status = 'running'${deadline})`;
  const results = await db.batch([
    db
      .prepare(
        `UPDATE corpus_generations SET state = 'failed', error_code = ?, updated_at = ?
         WHERE id = ${runningDraft} AND state IN ('draft', 'indexing', 'reconciling', 'ready')`,
      )
      .bind(errorCode, now, syncId, ...deadlineArgs),
    db
      .prepare(
        `UPDATE drafts SET closed_at = COALESCE(closed_at, ?)
         WHERE generation_id = ${runningDraft}
           AND EXISTS (SELECT 1 FROM corpus_generations g WHERE g.id = drafts.generation_id AND g.state = 'failed')`,
      )
      .bind(now, syncId, ...deadlineArgs),
    db
      .prepare(
        `UPDATE ${ledger.syncs} SET status = 'failed', error_code = ?, finished_at = ?, updated_at = ?
         WHERE id = ? AND status IN ('queued', 'running')${deadline}`,
      )
      .bind(errorCode, now, now, syncId, ...deadlineArgs),
    // Only for the failure this call wrote: a repeat after the connection was fixed changes nothing.
    ...(NOT_THE_CONNECTION.has(errorCode)
      ? []
      : [
          db
            .prepare(
              `UPDATE ${ledger.owners} SET sync_failing_since = ?
               WHERE sync_failing_since IS NULL
                 AND id = (SELECT ${ledger.ownerId} FROM ${ledger.syncs} WHERE id = ? AND status = 'failed' AND finished_at = ?)`,
            )
            .bind(now, syncId, now),
        ]),
  ]);
  return (results[2]?.meta?.changes ?? 0) > 0;
}

/**
 * The reaper (plan §5): fails every queued or running sync past its
 * `deadline_at` with `TIMED_OUT`, and its draft when it had linked one. An
 * instance that died without recording a status can then no longer hold the
 * connector's one-live-sync index or a draft's finalize. Returns the ids it
 * ended; a sync a late step ended first is skipped.
 */
export async function reapExpiredSyncs(
  db: SqlExecutor,
  now = Date.now(),
  limit = 20,
  ledger: SyncLedger = GITHUB_LEDGER,
): Promise<string[]> {
  const rows = await db
    .prepare(
      `SELECT id FROM ${ledger.syncs} WHERE status IN ('queued', 'running') AND deadline_at < ?
       ORDER BY deadline_at, id LIMIT ?`,
    )
    .bind(now, limit)
    .all<{ id: string }>();
  const reaped: string[] = [];
  for (const { id } of rows.results) {
    if (await failSync(db, id, "TIMED_OUT", { now, pastDeadlineAt: now }, ledger)) {
      reaped.push(id);
    }
  }
  return reaped;
}

/** Queued syncs whose job never reached the queue and can still finish before their deadline. */
export async function unpublishedSyncIds(
  db: SqlExecutor,
  now = Date.now(),
  limit = 20,
  ledger: SyncLedger = GITHUB_LEDGER,
): Promise<string[]> {
  const rows = await db
    .prepare(
      `SELECT id FROM ${ledger.syncs} WHERE status = 'queued' AND job_enqueued_at IS NULL AND deadline_at > ?
       ORDER BY created_at, id LIMIT ?`,
    )
    .bind(now, limit)
    .all<{ id: string }>();
  return rows.results.map((row) => row.id);
}

export async function markSyncPublished(
  db: SqlExecutor,
  syncId: string,
  now = Date.now(),
  ledger: SyncLedger = GITHUB_LEDGER,
): Promise<void> {
  await db
    .prepare(`UPDATE ${ledger.syncs} SET job_enqueued_at = COALESCE(job_enqueued_at, ?) WHERE id = ?`)
    .bind(now, syncId)
    .run();
}

/** How long a sync may take from the moment Brain accepts it, rate-limit waits included. */
export const SYNC_DEADLINE_MS = 2 * 60 * 60 * 1000;

export type SyncRequestResult =
  /** A new queued row, or the row this idempotency key already made. `publish` is false once its job reached the queue or it can't run any more. */
  | { outcome: "accepted"; syncId: string; publish: boolean }
  | { outcome: "draft_busy" | "sync_running" | "needs_token" | "not_connected" };

type ReplayRow = { id: string; status: SyncStatus; job_enqueued_at: number | null; deadline_at: number };

async function replay(db: SqlExecutor, idempotencyKey: string, now: number): Promise<SyncRequestResult | null> {
  const row = await db
    .prepare(`SELECT id, status, job_enqueued_at, deadline_at FROM connector_syncs WHERE idempotency_key = ?`)
    .bind(idempotencyKey)
    .first<ReplayRow>();
  if (!row) {
    return null;
  }
  const publish = row.status === "queued" && row.job_enqueued_at === null && row.deadline_at > now;
  return { outcome: "accepted", syncId: row.id, publish };
}

/**
 * Brain's sync request (plan §3 step 1). A replay of the same idempotency key
 * returns the row it made. Otherwise one INSERT ... SELECT copies the
 * connector's repository, branch, prefix and readers onto a `queued` row, and
 * only while the connector is connected with a token and no draft is open.
 * The partial unique index allows one queued or running sync per connector.
 * The workflow checks all of this again, so this is the friendly refusal,
 * not the guard.
 */
export async function requestConnectorSync(
  db: SqlExecutor,
  input: { connectorId: string; idempotencyKey: string; requestedBy: string; now?: number },
): Promise<SyncRequestResult> {
  const now = input.now ?? Date.now();
  const replayed = await replay(db, input.idempotencyKey, now);
  if (replayed) {
    return replayed;
  }
  const id = `cs-${crypto.randomUUID()}`;
  let inserted: boolean;
  try {
    const result = await db
      .prepare(
        `INSERT INTO connector_syncs (id, connector_id, idempotency_key, status, owner, repo, branch, path_prefix,
           access_scope, allowed_roles, allowed_departments, requested_by, deadline_at, created_at, updated_at)
         SELECT ?, c.id, ?, 'queued', c.owner, c.repo, c.branch, c.path_prefix, c.access_scope, c.allowed_roles,
           c.allowed_departments, ?, ?, ?, ?
         FROM connectors c
         WHERE c.id = ? AND c.status = 'connected' AND c.token_ciphertext IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM drafts d WHERE d.closed_at IS NULL)`,
      )
      .bind(id, input.idempotencyKey, input.requestedBy, now + SYNC_DEADLINE_MS, now, now, input.connectorId)
      .run();
    inserted = (result.meta?.changes ?? 0) > 0;
  } catch (error) {
    if (!(error instanceof Error && error.message.includes("UNIQUE"))) {
      throw error;
    }
    // Either a concurrent replay of this key won, or another sync is live.
    return (await replay(db, input.idempotencyKey, now)) ?? { outcome: "sync_running" };
  }
  if (inserted) {
    return { outcome: "accepted", syncId: id, publish: true };
  }
  const connector = await db
    .prepare(`SELECT status, token_ciphertext IS NOT NULL AS has_token FROM connectors WHERE id = ?`)
    .bind(input.connectorId)
    .first<{ status: string; has_token: number }>();
  if (connector?.status === "needs_token") {
    return { outcome: "needs_token" };
  }
  if (connector?.status !== "connected" || !connector.has_token) {
    return { outcome: "not_connected" };
  }
  return { outcome: "draft_busy" };
}
