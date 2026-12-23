import { adminAuditStatement, AuditSql } from "./admin-audit";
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
 * Sets an existing connector's state, with its audit row in the same batch. Setting
 * the state it already has changes nothing and writes no row. Returns null for an
 * unknown connector: rows are seeded by migration, never created here.
 */
export async function setConnectorState(
  db: OperationsDatabase,
  input: { connectorId: string; status: ConnectorStatus; principalId: string; requestId: string; now: number },
): Promise<ConnectorState | null> {
  const revoked = input.status === "revoked";
  const audit = adminAuditStatement(
    db,
    {
      adminPrincipalId: input.principalId,
      action: revoked ? "connector.revoke" : "connector.restore",
      targetType: "connector",
      targetId: input.connectorId,
      before: new AuditSql(`SELECT json_object('status', status) FROM connector_states WHERE connector_id = ?`, [
        input.connectorId,
      ]),
      after: { status: input.status },
      requestId: input.requestId,
    },
    {
      sql: `EXISTS (SELECT 1 FROM connector_states WHERE connector_id = ? AND status <> ?)`,
      params: [input.connectorId, input.status],
    },
    input.now,
  );
  await db.batch([
    audit.statement,
    db
      .prepare(
        `UPDATE connector_states SET status = ?, revoked_at = ?, revoked_by = ?, updated_at = ?
         WHERE connector_id = ? AND ${audit.ifAudited.sql}`,
      )
      .bind(
        input.status,
        revoked ? input.now : null,
        revoked ? input.principalId : null,
        input.now,
        input.connectorId,
        ...audit.ifAudited.params,
      ),
  ]);
  const row = await db
    .prepare(`SELECT connector_id, status, revoked_at, updated_at FROM connector_states WHERE connector_id = ?`)
    .bind(input.connectorId)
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
