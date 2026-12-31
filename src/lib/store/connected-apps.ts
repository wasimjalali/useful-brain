import type { DirectoryRecord } from "../auth/principal";
import { CONNECTED_APPS_ID, type ConnectedApp } from "../contracts/connected-apps";
import type { SqlCondition } from "./admin-audit";
import { newBoundedId, type OperationsDatabase } from "./conversations";
import type { PrincipalDirectoryRow } from "./principal-directory";

/** An app nobody used for this long has to be connected again. The sign-in store drops its tokens at the same age. */
export const IDLE_DAYS = 30;
const IDLE_MS = IDLE_DAYS * 24 * 60 * 60 * 1000;

export const LOOKUPS_PER_MINUTE = 60;
/** New self-registered apps an hour, across everyone. Beyond it a flood fills this, not the store. */
export const REGISTRATIONS_PER_HOUR = 30;

/** What the consent page approved. It travels encrypted with the authorization code until the app uses it. */
export type ApprovedConnection = {
  connectionId: string;
  principalId: string;
  clientId: string;
  clientName: string;
  redirectHost: string;
  approvedAt: number;
  /** A hosted app has one connection per person. A local one may run on several computers. */
  replacesEarlier: boolean;
};

/**
 * SQL condition: the workspace switch is on, and was already on at the bound time. Switching it off and on again
 * therefore ends every older connection. No row, or a switch that's off, compares with NULL and is never true.
 */
const ON_SINCE = `(SELECT updated_at FROM connector_states WHERE connector_id = '${CONNECTED_APPS_ID}' AND status = 'active')`;

/** SQL condition on a `connect` row aliased `c`: this connection still gives access. Every read and write goes through it. */
const LIVE = `c.action = 'connect' AND c.created_at >= ${ON_SINCE}
  AND NOT EXISTS (SELECT 1 FROM connected_app_events e WHERE e.connection_id = c.id AND e.action = 'disconnect')
  AND EXISTS (SELECT 1 FROM auth_users u WHERE u.id = c.principal_id AND u.disabled_at IS NULL)`;

function changed(result: { meta?: { changes?: number } }): boolean {
  const changes = result.meta?.changes;
  if (typeof changes !== "number") {
    throw new Error("D1 result has no change count for a connected app event");
  }
  return changes > 0;
}

export async function connectedAppsOn(db: OperationsDatabase): Promise<boolean> {
  const row = await db.prepare(`SELECT ${ON_SINCE} AS since`).first<{ since: number | null }>();
  return typeof row?.since === "number";
}

/** Counts one self-registration. False once this hour's are used up. */
export async function recordRegistration(db: OperationsDatabase, now: number): Promise<boolean> {
  return changed(
    await db
      .prepare(
        `INSERT INTO connected_app_events (id, action, created_at)
         SELECT ?, 'register', ?
         WHERE (SELECT COUNT(*) FROM connected_app_events WHERE action = 'register' AND created_at > ?) < ?`,
      )
      .bind(newBoundedId("ca"), now, now - 60 * 60 * 1000, REGISTRATIONS_PER_HOUR)
      .run(),
  );
}

/** Ends live connections matching `when` (on the `connect` row `c`). Ending one twice changes nothing. */
export function disconnectStatement(db: OperationsDatabase, when: SqlCondition, now: number) {
  return db
    .prepare(
      `INSERT INTO connected_app_events (id, action, connection_id, principal_id, created_at)
       SELECT c.id || '-end', 'disconnect', c.id, c.principal_id, ? FROM connected_app_events c
       WHERE ${LIVE} AND ${when.sql}
       ON CONFLICT (id) DO NOTHING`,
    )
    .bind(now, ...when.params);
}

/**
 * Starts a connection when the app first uses its approval, so one that was approved and never used isn't listed.
 * It counts from the approval: turned off since, or for a person removed or given a new password since, it never starts.
 * False then. An account's updated_at moves with its password, a removal and a re-enable, never with roles or access.
 */
export async function startConnection(db: OperationsDatabase, approved: ApprovedConnection, now: number): Promise<boolean> {
  const { connectionId, principalId, clientId, clientName, redirectHost, approvedAt } = approved;
  await db.batch([
    db
      .prepare(
        `INSERT INTO connected_app_events
           (id, action, connection_id, principal_id, client_id, client_name, redirect_host, created_at)
         SELECT ?, 'connect', ?, ?, ?, ?, ?, ?
         WHERE ? >= ${ON_SINCE} AND EXISTS (SELECT 1 FROM auth_users WHERE id = ? AND disabled_at IS NULL AND updated_at < ?)
         ON CONFLICT (id) DO NOTHING`,
      )
      .bind(connectionId, connectionId, principalId, clientId, clientName, redirectHost, approvedAt, approvedAt, principalId, approvedAt),
    ...(approved.replacesEarlier
      ? [
          disconnectStatement(
            db,
            {
              sql: `c.principal_id = ? AND c.client_id = ? AND c.id <> ? AND c.created_at <= ?`,
              params: [principalId, clientId, connectionId, approvedAt],
            },
            now,
          ),
        ]
      : []),
  ]);
  return (await loadConnectedPerson(db, connectionId)) !== null;
}

/**
 * The person behind a connection, read fresh from the directory with today's roles and groups. Null once the
 * connection ended, the switch is off or the person was removed.
 */
export async function loadConnectedPerson(db: OperationsDatabase, connectionId: string): Promise<DirectoryRecord | null> {
  const row = await db
    .prepare(
      `SELECT p.id AS id, p.subject AS subject, p.kind AS kind,
              COALESCE((SELECT json_group_array(role) FROM roles WHERE principal_id = p.id), '[]') AS roles,
              COALESCE((SELECT json_group_array(department) FROM departments WHERE principal_id = p.id), '[]') AS departments
       FROM connected_app_events c JOIN principals p ON p.id = c.principal_id AND p.kind = 'user'
       WHERE c.id = ? AND ${LIVE}`,
    )
    .bind(connectionId)
    .first<PrincipalDirectoryRow & { roles: string; departments: string }>();
  return row
    ? {
        id: row.id,
        subject: row.subject,
        kind: row.kind,
        roles: JSON.parse(row.roles) as string[],
        departments: JSON.parse(row.departments) as string[],
      }
    : null;
}

/** Records that an app renewed its sign-in. False when the connection is over, so the renewal must be refused. */
export async function recordRefresh(db: OperationsDatabase, connectionId: string, now: number): Promise<boolean> {
  return changed(
    await db
      .prepare(
        `INSERT INTO connected_app_events (id, action, connection_id, principal_id, created_at)
         SELECT ?, 'refresh', c.id, c.principal_id, ? FROM connected_app_events c WHERE c.id = ? AND ${LIVE}`,
      )
      .bind(newBoundedId("ca"), now, connectionId)
      .run(),
  );
}

/**
 * The audit row for one lookup, written before its result is sent: no row, no result. `documentId` only when that
 * document's text is about to be sent. False when the person passed the limit or the connection just ended.
 */
export async function recordLookup(
  db: OperationsDatabase,
  input: { connectionId: string; action: "search" | "fetch"; documentId: string | null; now: number },
): Promise<boolean> {
  return changed(
    await db
      .prepare(
        `INSERT INTO connected_app_events (id, action, connection_id, principal_id, document_id, created_at)
         SELECT ?, ?, c.id, c.principal_id, ?, ? FROM connected_app_events c
         WHERE c.id = ? AND ${LIVE}
           AND (SELECT COUNT(*) FROM connected_app_events l
                WHERE l.principal_id = c.principal_id AND l.action IN ('search', 'fetch') AND l.created_at > ?) < ?`,
      )
      .bind(
        newBoundedId("ca"),
        input.action,
        input.documentId,
        input.now,
        input.connectionId,
        input.now - 60_000,
        LOOKUPS_PER_MINUTE,
      )
      .run(),
  );
}

/** A person's own connected apps, newest first. */
export async function listConnectedApps(db: OperationsDatabase, principalId: string, now: number): Promise<ConnectedApp[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM (
         SELECT c.id AS id, c.client_name AS name, c.redirect_host AS host, c.created_at AS connectedAt,
                (SELECT MAX(l.created_at) FROM connected_app_events l WHERE l.connection_id = c.id) AS lastUsedAt
         FROM connected_app_events c WHERE c.principal_id = ? AND ${LIVE}
       ) WHERE lastUsedAt > ? ORDER BY connectedAt DESC, id`,
    )
    .bind(principalId, now - IDLE_MS)
    .all<ConnectedApp>();
  return results;
}

/** Ends one of the person's own connections. Someone else's, an unknown one or one already over changes nothing. */
export async function disconnectApp(
  db: OperationsDatabase,
  input: { connectionId: string; principalId: string; now: number },
): Promise<void> {
  await disconnectStatement(db, { sql: `c.id = ? AND c.principal_id = ?`, params: [input.connectionId, input.principalId] }, input.now).run();
}
