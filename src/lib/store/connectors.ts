/**
 * Persisted connector state in corpus D1 (`connectors`, migration 0007).
 *
 * Every write that an admin's earlier read could race is a compare-and-set on
 * `revision`: it changes the row only when the caller saw the current revision,
 * and a stale replay changes nothing and gets the current state back. The
 * sealed token is written and removed only here. `ConnectorView` never carries
 * it; `readSealedToken` is the one read of the envelope, for Ingestion.
 */

import type { UploadAcl } from "../ingest/upload-validation";
import type { SealedToken } from "../connectors/token-envelope";
import type { SqlExecutor } from "./corpus-d1";

export type ConnectorStatus = "connected" | "needs_token" | "revoked";

export type ConnectorView = {
  id: string;
  kind: "github";
  sourceId: string;
  owner: string;
  repo: string;
  branch: string;
  pathPrefix: string;
  acl: UploadAcl;
  status: ConnectorStatus;
  hasToken: boolean;
  revision: number;
  revokedAt: number | null;
  updatedAt: number;
};

/** The outcome of a compare-and-set. `current` is the row after the attempt. */
export type CasResult =
  | { outcome: "updated"; current: ConnectorView }
  | { outcome: "stale"; current: ConnectorView }
  | { outcome: "sync_running"; current: ConnectorView };

export type GithubTarget = {
  owner: string;
  repo: string;
  branch: string;
  pathPrefix: string;
  acl: UploadAcl;
};

type ConnectorRow = {
  id: string;
  kind: "github";
  source_id: string;
  owner: string;
  repo: string;
  branch: string;
  path_prefix: string;
  access_scope: UploadAcl["accessScope"];
  allowed_roles: string;
  allowed_departments: string;
  status: ConnectorStatus;
  has_token: number;
  revision: number;
  revoked_at: number | null;
  updated_at: number;
};

export class ConnectorNotFoundError extends Error {
  constructor() {
    super("Connector not found.");
    this.name = "ConnectorNotFoundError";
  }
}

// Never selects the token columns, only whether they're set.
const VIEW_SQL = `SELECT id, kind, source_id, owner, repo, branch, path_prefix, access_scope,
  allowed_roles, allowed_departments, status, (token_ciphertext IS NOT NULL) AS has_token,
  revision, revoked_at, updated_at
  FROM connectors WHERE id = ?`;

const NO_LIVE_SYNC = `NOT EXISTS (
  SELECT 1 FROM connector_syncs s WHERE s.connector_id = connectors.id AND s.status IN ('queued', 'running')
)`;

function toView(row: ConnectorRow): ConnectorView {
  return {
    id: row.id,
    kind: row.kind,
    sourceId: row.source_id,
    owner: row.owner,
    repo: row.repo,
    branch: row.branch,
    pathPrefix: row.path_prefix,
    acl: {
      accessScope: row.access_scope,
      allowedRoles: JSON.parse(row.allowed_roles) as string[],
      allowedDepartments: JSON.parse(row.allowed_departments) as string[],
    },
    status: row.status,
    hasToken: row.has_token === 1,
    revision: row.revision,
    revokedAt: row.revoked_at,
    updatedAt: row.updated_at,
  };
}

export async function getConnector(db: SqlExecutor, id: string): Promise<ConnectorView | null> {
  const row = await db.prepare(VIEW_SQL).bind(id).first<ConnectorRow>();
  return row ? toView(row) : null;
}

async function requireConnector(db: SqlExecutor, id: string): Promise<ConnectorView> {
  const view = await getConnector(db, id);
  if (!view) {
    throw new ConnectorNotFoundError();
  }
  return view;
}

function changed(result: { meta?: { changes?: number } }): boolean {
  return (result.meta?.changes ?? 0) > 0;
}

/**
 * Records a newly connected GitHub repository: its `sources` row and its
 * connector row, sealed token included, in one batch. The partial unique index
 * allows one GitHub connector per deployment, so a second insert fails.
 */
export async function createGithubConnector(
  db: SqlExecutor,
  input: { id: string; sourceId: string; target: GithubTarget; sealed: SealedToken; createdBy: string; now?: number },
): Promise<ConnectorView> {
  const now = input.now ?? Date.now();
  const { target, sealed } = input;
  await db.batch([
    db
      .prepare(`INSERT INTO sources (id, kind, display_name, config_json, created_at) VALUES (?, 'github', ?, '{}', ?)`)
      .bind(input.sourceId, `${target.owner}/${target.repo}`, now),
    db
      .prepare(
        `INSERT INTO connectors (id, kind, source_id, owner, repo, branch, path_prefix, access_scope,
           allowed_roles, allowed_departments, status, token_ciphertext, token_iv, token_wrapped_key,
           token_key_id, revision, created_by, updated_by, created_at, updated_at)
         VALUES (?, 'github', ?, ?, ?, ?, ?, ?, ?, ?, 'connected', ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
      )
      .bind(
        input.id,
        input.sourceId,
        target.owner,
        target.repo,
        target.branch,
        target.pathPrefix,
        target.acl.accessScope,
        JSON.stringify(target.acl.allowedRoles),
        JSON.stringify(target.acl.allowedDepartments),
        sealed.ciphertext,
        sealed.iv,
        sealed.wrappedKey,
        sealed.keyId,
        input.createdBy,
        input.createdBy,
        now,
        now,
      ),
  ]);
  return requireConnector(db, input.id);
}

/**
 * Replace token, and reconnect after a disconnect: writes a new envelope and
 * marks the row connected, only at the revision the caller saw. Always
 * allowed while a sync runs; the sync's next step reads whatever token the
 * row holds then.
 */
export async function replaceConnectorToken(
  db: SqlExecutor,
  input: { id: string; expectedRevision: number; sealed: SealedToken; updatedBy: string; now?: number },
): Promise<CasResult> {
  const now = input.now ?? Date.now();
  const { sealed } = input;
  const result = await db
    .prepare(
      `UPDATE connectors SET token_ciphertext = ?, token_iv = ?, token_wrapped_key = ?, token_key_id = ?,
         status = 'connected', revoked_at = NULL, revision = revision + 1, updated_by = ?, updated_at = ?
       WHERE id = ? AND revision = ?`,
    )
    .bind(sealed.ciphertext, sealed.iv, sealed.wrappedKey, sealed.keyId, input.updatedBy, now, input.id, input.expectedRevision)
    .run();
  const current = await requireConnector(db, input.id);
  return { outcome: changed(result) ? "updated" : "stale", current };
}

/**
 * Edits the repository, branch, prefix or readers at the revision the caller
 * saw, and only while no sync of the connector is queued or running (the
 * edit lock). The lock and the write are one statement.
 */
export async function updateConnectorTarget(
  db: SqlExecutor,
  input: { id: string; expectedRevision: number; target: GithubTarget; updatedBy: string; now?: number },
): Promise<CasResult> {
  const now = input.now ?? Date.now();
  const { target } = input;
  const [result] = await db.batch([
    db
      .prepare(
        `UPDATE connectors SET owner = ?, repo = ?, branch = ?, path_prefix = ?, access_scope = ?,
           allowed_roles = ?, allowed_departments = ?, revision = revision + 1, updated_by = ?, updated_at = ?
         WHERE id = ? AND revision = ? AND ${NO_LIVE_SYNC}`,
      )
      .bind(
        target.owner,
        target.repo,
        target.branch,
        target.pathPrefix,
        target.acl.accessScope,
        JSON.stringify(target.acl.allowedRoles),
        JSON.stringify(target.acl.allowedDepartments),
        input.updatedBy,
        now,
        input.id,
        input.expectedRevision,
      ),
    // The Sources view names the source after the repository, so it follows
    // whatever the connector row holds after the statement above.
    db
      .prepare(
        `UPDATE sources SET display_name = (SELECT owner || '/' || repo FROM connectors WHERE id = ?)
         WHERE id = (SELECT source_id FROM connectors WHERE id = ?)`,
      )
      .bind(input.id, input.id),
  ]);
  const current = await requireConnector(db, input.id);
  if (changed(result)) {
    return { outcome: "updated", current };
  }
  // Same revision, so the edit lock refused it.
  return { outcome: current.revision === input.expectedRevision ? "sync_running" : "stale", current };
}

/**
 * Disconnect: marks the row revoked and NULLs all four envelope columns in one
 * statement. Always allowed, with no revision, so it can't lose a race to an
 * edit. This removes the token from the live database only; Time Travel can
 * still restore it, so the operator must delete the token on GitHub too.
 * Repeating it changes nothing.
 */
export async function revokeConnector(
  db: SqlExecutor,
  input: { id: string; revokedBy: string; now?: number },
): Promise<ConnectorView> {
  const now = input.now ?? Date.now();
  await db
    .prepare(
      `UPDATE connectors SET status = 'revoked', revoked_at = ?, token_ciphertext = NULL, token_iv = NULL,
         token_wrapped_key = NULL, token_key_id = NULL, revision = revision + 1, updated_by = ?, updated_at = ?
       WHERE id = ? AND status <> 'revoked'`,
    )
    .bind(now, input.revokedBy, now, input.id)
    .run();
  return requireConnector(db, input.id);
}

/**
 * The sealed token and the row state, for Ingestion to decide whether it may
 * decrypt. A revoked row or one without a token returns `sealed: null`.
 */
export async function readSealedToken(
  db: SqlExecutor,
  id: string,
): Promise<{ status: ConnectorStatus; sealed: SealedToken | null } | null> {
  const row = await db
    .prepare(
      `SELECT status, token_ciphertext, token_iv, token_wrapped_key, token_key_id FROM connectors WHERE id = ?`,
    )
    .bind(id)
    .first<{
      status: ConnectorStatus;
      token_ciphertext: string | null;
      token_iv: string | null;
      token_wrapped_key: string | null;
      token_key_id: string | null;
    }>();
  if (!row) {
    return null;
  }
  const sealed =
    row.status !== "revoked" && row.token_ciphertext && row.token_iv && row.token_wrapped_key && row.token_key_id
      ? { ciphertext: row.token_ciphertext, iv: row.token_iv, wrappedKey: row.token_wrapped_key, keyId: row.token_key_id }
      : null;
  return { status: row.status, sealed };
}

/** The one GitHub connector of this deployment, or `null` before the first connect. */
export async function getGithubConnector(db: SqlExecutor): Promise<ConnectorView | null> {
  const row = await db.prepare(`SELECT id FROM connectors WHERE kind = 'github'`).first<{ id: string }>();
  return row ? getConnector(db, row.id) : null;
}

export type ConnectorSyncSummary = { status: string; errorCode: string | null; finishedAt: number | null };

/** The connector's most recent sync request, for the Settings status. */
export async function latestConnectorSync(db: SqlExecutor, connectorId: string): Promise<ConnectorSyncSummary | null> {
  const row = await db
    .prepare(
      `SELECT status, error_code, finished_at FROM connector_syncs WHERE connector_id = ?
       ORDER BY created_at DESC, id DESC LIMIT 1`,
    )
    .bind(connectorId)
    .first<{ status: string; error_code: string | null; finished_at: number | null }>();
  return row ? { status: row.status, errorCode: row.error_code, finishedAt: row.finished_at } : null;
}

/**
 * GitHub refused the token mid-sync (401, a repository 404 or a 403 that isn't
 * a rate limit). Settings then asks for a new token. Conditional on the row
 * still holding the envelope the sync opened, so a token replaced meanwhile
 * isn't flagged by a step that ran with the old one.
 */
export async function markConnectorNeedsToken(
  db: SqlExecutor,
  input: { id: string; ciphertext: string; now?: number },
): Promise<void> {
  const now = input.now ?? Date.now();
  await db
    .prepare(
      `UPDATE connectors SET status = 'needs_token', revision = revision + 1, updated_at = ?
       WHERE id = ? AND status = 'connected' AND token_ciphertext = ?`,
    )
    .bind(now, input.id, input.ciphertext)
    .run();
}
