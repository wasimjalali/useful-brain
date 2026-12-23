/**
 * Draft checks for documents a connector sync wrote (plan
 * docs/plans/2026-12-10-github-connector.md §4 ACL and §5 Removal).
 *
 * Every document of a synced source in the draft must carry exactly the ACL
 * snapshot on the draft's sync row: the files the sync wrote, the unchanged
 * files copied from the base and a permanently failed file's kept previous
 * version alike. The check runs per synced source, so an upload-only draft
 * (no sync) leaves base ACLs alone and a mixed draft checks only the synced
 * documents. A mismatch counts as an ACL leak.
 */

import { aclGroupKey } from "../acl/acl-group";
import type { SqlExecutor } from "../store/corpus-d1";
import { changedReaders } from "../store/draft-actions";
import type { UploadAcl } from "./upload-validation";

/** An ACL as a catalog or chunk row stores it. `aclGroup` is `undefined` for a catalog row, which has none. */
export type StoredAcl = {
  accessScope: string;
  allowedRoles: string;
  allowedDepartments: string;
  aclGroup?: string;
};

/** A JSON list of names equal to `wanted` up to order. Anything unparseable or not a string list never matches. */
function sameNames(stored: string, wanted: readonly string[]): boolean {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored);
  } catch {
    return false;
  }
  if (!Array.isArray(parsed) || !parsed.every((name) => typeof name === "string")) {
    return false;
  }
  return JSON.stringify([...parsed].sort()) === JSON.stringify([...wanted].sort());
}

/**
 * Exact match with the snapshot: the same scope, the same role and department
 * lists (order aside, duplicates counted) and, for a chunk, the `acl_group` the
 * snapshot hashes to. Strict on purpose: anything that isn't the snapshot fails.
 */
export function storedAclMatches(stored: StoredAcl, snapshot: UploadAcl, snapshotGroup: string): boolean {
  return (
    stored.accessScope === snapshot.accessScope &&
    sameNames(stored.allowedRoles, snapshot.allowedRoles) &&
    sameNames(stored.allowedDepartments, snapshot.allowedDepartments) &&
    (stored.aclGroup === undefined || stored.aclGroup === snapshotGroup)
  );
}

type SnapshotRow = {
  source_id: string;
  access_scope: UploadAcl["accessScope"];
  allowed_roles: string;
  allowed_departments: string;
};

type AclRow = {
  document_id: string;
  access_scope: string;
  allowed_roles: string;
  allowed_departments: string;
};

/**
 * Checks every document of each source a sync linked to this draft against
 * that sync's ACL snapshot. Returns the documents checked and how many of
 * them have a catalog row or a chunk that differs. One an admin gave readers
 * in this draft, possible once its folder is disconnected, is left to the ACL
 * probe, which holds it to the admin's readers.
 */
export async function syncedSourceAclCheck(
  db: SqlExecutor,
  generationId: string,
): Promise<{ syncs: number; documentsChecked: number; aclMismatches: number }> {
  const snapshots = await db
    .prepare(
      `SELECT source_id, access_scope, allowed_roles, allowed_departments
       FROM source_syncs WHERE generation_id = ? ORDER BY id`,
    )
    .bind(generationId)
    .all<SnapshotRow>();
  const byAdmin = new Set((await changedReaders(db, generationId)).map(({ documentId }) => documentId));
  const checked = new Set<string>();
  const mismatched = new Set<string>();
  for (const row of snapshots.results) {
    const snapshot: UploadAcl = {
      accessScope: row.access_scope,
      allowedRoles: JSON.parse(row.allowed_roles) as string[],
      allowedDepartments: JSON.parse(row.allowed_departments) as string[],
    };
    const group = await aclGroupKey({ ...snapshot, ownerUserId: "" });
    const catalog = await db
      .prepare(
        `SELECT k.document_id, k.access_scope, k.allowed_roles, k.allowed_departments
         FROM document_catalog k JOIN documents d ON d.id = k.document_id
         WHERE k.generation_id = ? AND d.source_id = ?`,
      )
      .bind(generationId, row.source_id)
      .all<AclRow>();
    // DISTINCT: one row per stored ACL of a document, not one per chunk.
    const chunks = await db
      .prepare(
        `SELECT DISTINCT c.document_id, c.access_scope, c.allowed_roles, c.allowed_departments, c.acl_group
         FROM chunks c JOIN documents d ON d.id = c.document_id
         WHERE c.generation_id = ? AND d.source_id = ?`,
      )
      .bind(generationId, row.source_id)
      .all<AclRow & { acl_group: string }>();
    const rows: Array<AclRow & { acl_group?: string }> = [...catalog.results, ...chunks.results];
    for (const stored of rows.filter((stored) => !byAdmin.has(stored.document_id))) {
      checked.add(stored.document_id);
      const matches = storedAclMatches(
        {
          accessScope: stored.access_scope,
          allowedRoles: stored.allowed_roles,
          allowedDepartments: stored.allowed_departments,
          aclGroup: stored.acl_group,
        },
        snapshot,
        group,
      );
      if (!matches) {
        mismatched.add(stored.document_id);
      }
    }
  }
  return { syncs: snapshots.results.length, documentsChecked: checked.size, aclMismatches: mismatched.size };
}

/**
 * What an upload draft changed against its base. `added` counts ready files
 * (uploads and synced files alike). `removed` counts the base documents the
 * draft no longer holds because a succeeded sync linked to it dropped them
 * (stale paths and a failed file's old-ACL previous version) or an admin
 * removed them. `readersChanged` counts documents an admin gave new readers.
 * A draft that only removes or only changes readers is a change, not
 * `NOTHING_ADDED`.
 */
export async function draftChanges(
  db: SqlExecutor,
  draft: { generationId: string; baseGenerationId: string | null },
): Promise<{ added: number; removed: number; readersChanged: number }> {
  const added = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM upload_files f JOIN upload_batches b ON b.id = f.batch_id
       WHERE b.generation_id = ? AND f.stage = 'ready'`,
    )
    .bind(draft.generationId)
    .first<{ n: number }>();
  const readersChanged = await db
    .prepare(`SELECT COUNT(*) AS n FROM draft_actions WHERE generation_id = ? AND kind = 'readers' AND status = 'done'`)
    .bind(draft.generationId)
    .first<{ n: number }>();
  if (draft.baseGenerationId === null) {
    return { added: added?.n ?? 0, removed: 0, readersChanged: readersChanged?.n ?? 0 };
  }
  const removed = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM document_catalog b JOIN documents d ON d.id = b.document_id
       WHERE b.generation_id = ?
         AND (
           d.source_id IN (
             SELECT s.source_id FROM source_syncs s WHERE s.generation_id = ? AND s.status = 'succeeded'
           )
           OR EXISTS (
             SELECT 1 FROM draft_actions a
             WHERE a.generation_id = ? AND a.document_id = b.document_id AND a.kind = 'remove' AND a.status = 'done'
           )
         )
         AND NOT EXISTS (
           SELECT 1 FROM document_catalog k WHERE k.generation_id = ? AND k.document_id = b.document_id
         )`,
    )
    .bind(draft.baseGenerationId, draft.generationId, draft.generationId, draft.generationId)
    .first<{ n: number }>();
  return { added: added?.n ?? 0, removed: removed?.n ?? 0, readersChanged: readersChanged?.n ?? 0 };
}
