import type { DriveChange } from "../contracts/drive-connector";
import type { GithubConnectorStatus } from "../contracts/github-connector";
import { aclToReaders } from "../ingest/upload-validation";
import { syncBatchId } from "./connector-syncs";
import { latestConnectorSync, type ConnectorView } from "./connectors";
import { draftIsOpen, type SqlExecutor } from "./corpus-d1";
import { draftOutcome, hasReaders, liveReadersDiffer, type AclRow, type DraftRow } from "./drive-view";

/** What a sync read, as it was asked to. */
type PlaceRow = { owner: string; repo: string; branch: string; path_prefix: string };

type ChangeRow = DraftRow &
  PlaceRow &
  AclRow & { id: string; source_id: string; generation_id: string; base_generation_id: string | null; finished_at: number; emptied: number };

/**
 * What a sync put into its draft. The ledger records no file list for GitHub, so it's read back: the files its batch
 * brought in, and the source's documents the finished draft no longer has. A draft that didn't finish lists only the
 * first, and so does one that was emptied since, or whose base was. A sync holds at most 500 files.
 */
async function syncChanges(db: SqlExecutor, row: ChangeRow): Promise<DriveChange[]> {
  const whole = row.emptied === 0 && (row.state === "ready" || row.state === "active" || row.state === "archived");
  const { results } = await db
    .prepare(
      `SELECT f.file_name AS name,
              CASE WHEN COALESCE(f.in_base,
                  EXISTS (SELECT 1 FROM document_catalog k WHERE k.generation_id = ? AND k.document_id = f.document_id))
                THEN 'changed' ELSE 'added' END AS kind
       FROM upload_files f WHERE f.batch_id = ? AND f.stage <> 'failed'
       UNION ALL
       SELECT b.file_name, 'removed' FROM document_catalog b JOIN documents d ON d.id = b.document_id
       WHERE ? = 1 AND b.generation_id = ? AND d.source_id = ?
         AND NOT EXISTS (SELECT 1 FROM document_catalog k WHERE k.generation_id = ? AND k.document_id = b.document_id)
       ORDER BY name`,
    )
    .bind(
      row.base_generation_id ?? "",
      syncBatchId(row.id),
      whole ? 1 : 0,
      row.base_generation_id ?? "",
      row.source_id,
      row.generation_id,
    )
    .all<DriveChange>();
  return results.map(({ kind, name }) => ({ kind, name }));
}

function readsPlace(row: PlaceRow, view: ConnectorView): boolean {
  return row.owner === view.owner && row.repo === view.repo && row.branch === view.branch && row.path_prefix === view.pathPrefix;
}

/**
 * Whether the live documents were synced from another repository, branch or folder than the connector names now.
 * A sync speaks for the live version when its draft is that version or one it was built on (a rollback leaves the
 * newer ones out), or when it found nothing to change since the last rollback. The newest such sync counts. A
 * connector whose syncs are all outside the live version reads as elsewhere; one that never finished a sync doesn't.
 */
async function liveFromElsewhere(db: SqlExecutor, view: ConnectorView): Promise<boolean> {
  const sync = await db
    .prepare(
      `WITH RECURSIVE live(id) AS (
         SELECT active_generation_id FROM corpus_state WHERE singleton = 1
         UNION
         SELECT d.base_generation_id FROM drafts d JOIN live ON d.generation_id = live.id
       )
       SELECT owner, repo, branch, path_prefix,
              CASE status
                WHEN 'succeeded' THEN COALESCE(generation_id IN (SELECT id FROM live), 0)
                ELSE created_at > COALESCE((SELECT MAX(created_at) FROM admin_audit WHERE action = 'generation.rollback'), 0)
              END AS speaks
       FROM connector_syncs WHERE connector_id = ? AND status IN ('succeeded', 'no_changes')
       ORDER BY speaks DESC, created_at DESC, id DESC LIMIT 1`,
    )
    .bind(view.id)
    .first<PlaceRow & { speaks: number }>();
  return sync !== null && (sync.speaks !== 1 || !readsPlace(sync, view));
}

/** The connector as Settings shows it. */
export async function githubConnectorStatus(db: SqlExecutor, view: ConnectorView): Promise<GithubConnectorStatus> {
  const [failing, lastSync, change, draftOpen, elsewhere, otherReaders] = await Promise.all([
    db.prepare("SELECT sync_failing_since AS since FROM connectors WHERE id = ?").bind(view.id).first<{ since: number | null }>(),
    latestConnectorSync(db, view.id),
    db
      .prepare(
        `SELECT s.id, s.finished_at, s.generation_id, s.owner, s.repo, s.branch, s.path_prefix,
                s.access_scope, s.allowed_roles, s.allowed_departments, x.source_id, d.base_generation_id, d.closed_at,
                g.state, g.error_code AS generation_error, c.status AS check_status,
                EXISTS (
                  SELECT 1 FROM corpus_generations e
                  WHERE e.id IN (s.generation_id, d.base_generation_id) AND e.emptying_since IS NOT NULL
                ) AS emptied
         FROM connector_syncs s JOIN connectors x ON x.id = s.connector_id
         JOIN corpus_generations g ON g.id = s.generation_id
         LEFT JOIN drafts d ON d.generation_id = s.generation_id
         LEFT JOIN draft_checks c ON c.generation_id = s.generation_id
         WHERE s.connector_id = ? AND s.status = 'succeeded'
         ORDER BY s.created_at DESC, s.id DESC LIMIT 1`,
      )
      .bind(view.id)
      .first<ChangeRow>(),
    draftIsOpen(db),
    liveFromElsewhere(db, view),
    liveReadersDiffer(db, view.sourceId, view.acl),
  ]);
  return {
    status: view.status,
    hasToken: view.hasToken,
    repository: `${view.owner}/${view.repo}`,
    branch: view.branch,
    pathPrefix: view.pathPrefix,
    readers: aclToReaders(view.acl),
    revision: view.revision,
    lastSync,
    lastChange: change
      ? {
          at: change.finished_at,
          changes: await syncChanges(db, change),
          outcome: draftOutcome(change),
          outdated: !readsPlace(change, view) || !hasReaders(change, view.acl),
        }
      : null,
    draftOpen,
    unsynced: elsewhere || otherReaders,
    failingSince: failing?.since ?? null,
  };
}
