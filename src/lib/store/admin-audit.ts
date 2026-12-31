import { newBoundedId, type OperationsDatabase } from "./conversations";

type Statement = ReturnType<OperationsDatabase["prepare"]>;

/** A SQL fragment and its bound values. */
export type SqlCondition = { sql: string; params: unknown[] };

/** A before or after value read by SQL inside the batch, so it is never stale. */
export class AuditSql {
  constructor(
    readonly sql: string,
    readonly params: unknown[],
  ) {}
}

export type AdminAuditEntry = {
  adminPrincipalId: string;
  /** Dotted verb, e.g. "person.role" or "invite.revoke". */
  action: string;
  /** What changed, e.g. "person" or "invite". */
  targetType: string;
  targetId: string;
  /** JSON-serialisable value, or an AuditSql expression that yields JSON text. */
  before: unknown;
  after: unknown;
  requestId: string;
};

/** The email an invite's audit row names: a new invite has it after, a revoked one before. */
export const INVITE_EMAIL = `COALESCE(json_extract(after_json, '$.email'), json_extract(before_json, '$.email'))`;

function valueSql(value: unknown): SqlCondition {
  if (value instanceof AuditSql) {
    return { sql: `(${value.sql})`, params: value.params };
  }
  return { sql: "?", params: [JSON.stringify(value ?? null)] };
}

/**
 * The audit row for one admin change, as the first statement of that change's D1 batch.
 *
 * `when` is the change's guard in SQL (who may do it and what must be true). The row is
 * written only if the guard holds, and it is the claim for the rest of the batch: put
 * `ifAudited` in the WHERE of every later statement, so the change and its audit row
 * land together or not at all. A D1 batch is one transaction, so guards never race.
 * After the batch, `audited(results)` says whether the change happened.
 */
export function adminAuditStatement(
  db: OperationsDatabase,
  entry: AdminAuditEntry,
  when: SqlCondition = { sql: "1", params: [] },
  now = Date.now(),
): { id: string; statement: Statement; ifAudited: SqlCondition } {
  const id = newBoundedId("aa");
  const before = valueSql(entry.before);
  const after = valueSql(entry.after);
  const statement = db
    .prepare(
      `INSERT INTO admin_audit (
         id, admin_principal_id, action, target_type, target_id,
         before_json, after_json, request_id, created_at
       )
       SELECT ?, ?, ?, ?, ?, ${before.sql}, ${after.sql}, ?, ?
       WHERE ${when.sql}`,
    )
    .bind(
      id,
      entry.adminPrincipalId,
      entry.action,
      entry.targetType,
      entry.targetId,
      ...before.params,
      ...after.params,
      entry.requestId,
      now,
      ...when.params,
    );
  return {
    id,
    statement,
    ifAudited: { sql: `EXISTS (SELECT 1 FROM admin_audit WHERE id = ?)`, params: [id] },
  };
}

/** True when the audit statement (first in the batch by default) wrote its row. */
export function audited(results: unknown, index = 0): boolean {
  const changes = (results as Array<{ meta?: { changes?: number } }>)[index]?.meta?.changes;
  if (typeof changes !== "number") {
    throw new Error("D1 batch result has no change count for the audit insert");
  }
  return changes === 1;
}
