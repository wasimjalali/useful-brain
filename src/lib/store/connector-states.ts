import type { OperationsDatabase } from "./conversations";

export type ConnectorStatus = "active" | "revoked";

export type ConnectorState = {
  connectorId: string;
  status: ConnectorStatus;
  revokedAt: number | null;
  updatedAt: number;
};

/** Redacted tool result and decision reason when a connector isn't active. */
export const CONNECTOR_REVOKED_RESULT = "connector revoked";

/**
 * SQL condition, true only while the connector bound to `?` is active. A
 * missing row is not active, so every guard built on it fails closed.
 */
export const CONNECTOR_ACTIVE = `EXISTS (
  SELECT 1 FROM connector_states WHERE connector_id = ? AND status = 'active'
)`;

/**
 * A connector's live state, as every guard built on `CONNECTOR_ACTIVE` reads it: a missing row is revoked.
 */
export async function connectorStatus(db: OperationsDatabase, connectorId: string): Promise<ConnectorStatus> {
  const row = await db
    .prepare(`SELECT status FROM connector_states WHERE connector_id = ?`)
    .bind(connectorId)
    .first<{ status: ConnectorStatus }>();
  return row?.status === "active" ? "active" : "revoked";
}

/**
 * Sets an existing connector's state. Returns null for an unknown connector:
 * rows are seeded by migration, never created here.
 */
export async function setConnectorState(
  db: OperationsDatabase,
  input: { connectorId: string; status: ConnectorStatus; principalId: string; now: number },
): Promise<ConnectorState | null> {
  const revoked = input.status === "revoked";
  const row = await db
    .prepare(
      `UPDATE connector_states SET
         status = ?,
         revoked_at = CASE WHEN ? = 'revoked' THEN COALESCE(revoked_at, ?) ELSE NULL END,
         revoked_by = CASE WHEN ? = 'revoked' THEN COALESCE(revoked_by, ?) ELSE NULL END,
         updated_at = ?
       WHERE connector_id = ?
       RETURNING connector_id, status, revoked_at, updated_at`,
    )
    .bind(
      input.status,
      input.status,
      revoked ? input.now : null,
      input.status,
      revoked ? input.principalId : null,
      input.now,
      input.connectorId,
    )
    .first<{ connector_id: string; status: ConnectorStatus; revoked_at: number | null; updated_at: number }>();
  if (!row) {
    return null;
  }
  return {
    connectorId: row.connector_id,
    status: row.status,
    revokedAt: row.revoked_at,
    updatedAt: row.updated_at,
  };
}
