import { ADMIN_ROLE } from "../auth/admin";
import { DEMO_VISITOR_ID_PREFIX } from "../auth/session-account";
import { AuthValidationError } from "../auth/session-errors";
import { sha256Hex } from "../ingest/digests";
import type { SqlCondition } from "./admin-audit";
import type { OperationsDatabase } from "./conversations";

/** What invites and password reset links share: 256 random bits, shown once, with only the sha256 stored. */
const TOKEN_PATTERN = /^[0-9a-f]{64}$/;

export function randomToken(): string {
  return [...crypto.getRandomValues(new Uint8Array(32))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The stored form of a token someone sent, or null when it can't be one of ours. */
export async function sentTokenHash(token: unknown): Promise<string | null> {
  return typeof token === "string" && TOKEN_PATTERN.test(token) ? sha256Hex(token) : null;
}

/** One answer for a used, expired, replaced and unknown link. */
export class LinkInvalidError extends AuthValidationError {
  constructor(kind: "invite" | "reset") {
    super(`This ${kind} link is no longer valid.`);
    this.name = "LinkInvalidError";
  }
}

/** Rows a statement of a batch changed. */
export function changesOf(result: unknown): number {
  const changes = (result as { meta?: { changes?: number } } | undefined)?.meta?.changes;
  if (typeof changes !== "number") {
    throw new Error("D1 batch result has no change count");
  }
  return changes;
}

/** The acting admin still holds admin and hasn't been removed, checked inside the write's batch. */
export function actorIsAdmin(actorId: string): SqlCondition {
  return {
    sql: `EXISTS (SELECT 1 FROM roles WHERE principal_id = ? AND role = '${ADMIN_ROLE}')
          AND NOT EXISTS (SELECT 1 FROM auth_users WHERE id = ? AND disabled_at IS NOT NULL)`,
    params: [actorId, actorId],
  };
}

/** Someone holds admin and can sign in. While this is true, no link makes a first admin. */
export const AN_ADMIN_CAN_SIGN_IN = `EXISTS (
  SELECT 1 FROM roles r JOIN auth_users u ON u.id = r.principal_id
  WHERE r.role = '${ADMIN_ROLE}' AND u.disabled_at IS NULL AND u.id NOT LIKE '${DEMO_VISITOR_ID_PREFIX}%'
)`;

/**
 * Who makes the links scripts/admin-link.ts prints. It holds no role and can't sign in; it's here because each link and
 * audit row names who made it, and an empty install has nobody yet.
 */
export const OPERATOR_SCRIPT = { id: "operator-script", subject: "Operator script" } as const;

export function operatorScriptStatement(db: OperationsDatabase, now: number) {
  return db
    .prepare(`INSERT OR IGNORE INTO principals (id, kind, subject, created_at) VALUES (?, 'service_token', ?, ?)`)
    .bind(OPERATOR_SCRIPT.id, OPERATOR_SCRIPT.subject, now);
}
