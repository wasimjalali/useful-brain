import { ADMIN_ROLE } from "../auth/admin";
import { hashPassword } from "../auth/password";
import { DEMO_VISITOR_ID_PREFIX, normalizeEmail, normalizePassword } from "../auth/session-account";
import { SHORT_LINK_TTL_MS, type CreateInviteResponse } from "../contracts/people";
import { sha256Hex } from "../ingest/digests";
import { adminAuditStatement, audited, type SqlCondition } from "./admin-audit";
import { disconnectStatement } from "./connected-apps";
import type { OperationsDatabase } from "./conversations";
import {
  actorIsAdmin,
  changesOf,
  LinkInvalidError,
  OPERATOR_SCRIPT,
  operatorScriptStatement,
  randomToken,
  sentTokenHash,
} from "./one-time-link";
import type { PeopleChangeContext } from "./people";

/** An account that can sign in with a password. A demo visitor never does. */
const CAN_SIGN_IN = `disabled_at IS NULL AND id NOT LIKE '${DEMO_VISITOR_ID_PREFIX}%'`;

/** The audit row, then the link in place of the person's older one. Null when `when` didn't hold, so nothing changed. */
async function writeResetLink(
  db: OperationsDatabase,
  input: { personId: string; createdBy: string; requestId: string; when: SqlCondition; now: number },
): Promise<CreateInviteResponse | null> {
  const { personId, createdBy, now } = input;
  const token = randomToken();
  const expiresAt = now + SHORT_LINK_TTL_MS;
  const audit = adminAuditStatement(
    db,
    {
      adminPrincipalId: createdBy,
      action: "person.reset_link",
      targetType: "person",
      targetId: personId,
      before: null,
      after: { expiresAt },
      requestId: input.requestId,
    },
    input.when,
    now,
  );
  const results = await db.batch([
    audit.statement,
    db
      .prepare(
        `INSERT INTO password_resets (user_id, token_hash, expires_at, created_by, created_at)
         SELECT ?, ?, ?, ?, ? WHERE ${audit.ifAudited.sql}
         ON CONFLICT (user_id) DO UPDATE SET token_hash = excluded.token_hash, expires_at = excluded.expires_at,
           created_by = excluded.created_by, created_at = excluded.created_at`,
      )
      .bind(personId, await sha256Hex(token), expiresAt, createdBy, now, ...audit.ifAudited.params),
  ]);
  return audited(results) ? { url: `/reset/${token}`, expiresAt } : null;
}

export type ResetLinkOutcome =
  | { status: "changed"; link: CreateInviteResponse }
  | { status: "refused"; reason: "own_password" | "removed" }
  | { status: "not_found" }
  | { status: "forbidden" };

/**
 * A one-time link an admin passes on, for someone who forgot their password. Never for yourself: your own password
 * changes with the current one, so a session left open can't be turned into the account.
 */
export async function createResetLink(
  db: OperationsDatabase,
  personId: string,
  { actorId, requestId, now = Date.now() }: PeopleChangeContext,
): Promise<ResetLinkOutcome> {
  if (personId === actorId) {
    return { status: "refused", reason: "own_password" };
  }
  const actor = actorIsAdmin(actorId);
  const link = await writeResetLink(db, {
    personId,
    createdBy: actorId,
    requestId,
    when: {
      sql: `${actor.sql} AND EXISTS (SELECT 1 FROM auth_users WHERE id = ? AND ${CAN_SIGN_IN})`,
      params: [...actor.params, personId],
    },
    now,
  });
  if (link) {
    return { status: "changed", link };
  }
  const state = await db
    .prepare(
      `SELECT (${actor.sql}) AS actor_admin,
              EXISTS (SELECT 1 FROM auth_users WHERE id = ? AND disabled_at IS NOT NULL) AS removed`,
    )
    .bind(...actor.params, personId)
    .first<{ actor_admin: number; removed: number }>();
  if (state?.actor_admin !== 1) return { status: "forbidden" };
  return state.removed === 1 ? { status: "refused", reason: "removed" } : { status: "not_found" };
}

/** The way back in for an admin nobody else can help, from scripts/admin-link.ts. Null when the email isn't an admin's who can sign in. */
export async function createAdminResetLink(
  db: OperationsDatabase,
  input: { email: unknown; requestId: string },
  now = Date.now(),
): Promise<CreateInviteResponse | null> {
  const admin = await db
    .prepare(
      `SELECT id FROM auth_users WHERE email = ? AND ${CAN_SIGN_IN}
       AND EXISTS (SELECT 1 FROM roles WHERE principal_id = auth_users.id AND role = '${ADMIN_ROLE}')`,
    )
    .bind(normalizeEmail(input.email))
    .first<{ id: string }>();
  if (!admin) {
    return null;
  }
  await operatorScriptStatement(db, now).run();
  return writeResetLink(db, {
    personId: admin.id,
    createdBy: OPERATOR_SCRIPT.id,
    requestId: input.requestId,
    when: {
      sql: `EXISTS (SELECT 1 FROM auth_users WHERE id = ? AND ${CAN_SIGN_IN})
            AND EXISTS (SELECT 1 FROM roles WHERE principal_id = ? AND role = '${ADMIN_ROLE}')`,
      params: [admin.id, admin.id],
    },
    now,
  });
}

/** The person an open link is for. A removed person's link is as dead as a used one. */
async function findOpenReset(db: OperationsDatabase, token: unknown, now: number): Promise<{ id: string; email: string; createdBy: string; tokenHash: string } | null> {
  const tokenHash = await sentTokenHash(token);
  if (tokenHash === null) {
    return null;
  }
  const row = await db
    .prepare(
      `SELECT u.id AS id, u.email AS email, r.created_by AS createdBy FROM password_resets r JOIN auth_users u ON u.id = r.user_id
       WHERE r.token_hash = ? AND r.expires_at > ? AND u.disabled_at IS NULL`,
    )
    .bind(tokenHash, now)
    .first<{ id: string; email: string; createdBy: string }>();
  return row ? { ...row, tokenHash } : null;
}

/** Read only, so opening a link never uses it up. Only an open link says whose account it's for. */
export async function checkResetLink(
  db: OperationsDatabase,
  token: unknown,
  now = Date.now(),
): Promise<{ open: true; email: string } | { open: false }> {
  const reset = await findOpenReset(db, token, now);
  return reset ? { open: true, email: reset.email } : { open: false };
}

/**
 * Sets the new password and ends every session and connected app the person has. Nobody is signed in by it: they sign
 * in with the new password. Role, departments and removal stay as they are. The audit trail says it was used and whose
 * link it was: nobody is signed in here, so who used it isn't known, and that can be the admin who made it.
 */
export async function acceptResetLink(
  db: OperationsDatabase,
  input: { token?: unknown; password?: unknown; requestId: string },
  now = Date.now(),
): Promise<void> {
  // As in acceptInvite: what's wrong with the password says nothing about the token, and a miss writes nothing.
  const password = normalizePassword(input.password);
  const reset = await findOpenReset(db, input.token, now);
  if (!reset) {
    throw new LinkInvalidError("reset");
  }
  const passwordHash = await hashPassword(password);
  // The first statement claims the link: a second use, a newer link or a removal in between matches no row. The rest run
  // only when this hash landed, and its random salt makes it this request's own.
  const landed = `EXISTS (SELECT 1 FROM auth_users WHERE id = ? AND password_hash = ?)`;
  const audit = adminAuditStatement(
    db,
    {
      adminPrincipalId: reset.createdBy,
      action: "person.reset_used",
      targetType: "person",
      targetId: reset.id,
      before: null,
      after: null,
      requestId: input.requestId,
    },
    { sql: landed, params: [reset.id, passwordHash] },
    now,
  );
  const results = (await db.batch([
    db
      .prepare(
        // The time it lands, not when the request came in: an app approved before it never starts (startConnection).
        `UPDATE auth_users SET password_hash = ?, updated_at = MAX(?, CAST(unixepoch('subsec') * 1000 AS INTEGER))
         WHERE id = ? AND disabled_at IS NULL
           AND EXISTS (SELECT 1 FROM password_resets WHERE user_id = ? AND token_hash = ? AND expires_at > ?)`,
      )
      .bind(passwordHash, now, reset.id, reset.id, reset.tokenHash, now),
    audit.statement,
    db.prepare(`DELETE FROM password_resets WHERE user_id = ? AND ${landed}`).bind(reset.id, reset.id, passwordHash),
    db.prepare(`DELETE FROM auth_sessions WHERE user_id = ? AND ${landed}`).bind(reset.id, reset.id, passwordHash),
    disconnectStatement(db, { sql: `c.principal_id = ? AND ${landed}`, params: [reset.id, reset.id, passwordHash] }, now),
    // Wrong guesses at the old password no longer keep them out.
    db
      .prepare(`DELETE FROM auth_login_attempts WHERE email = (SELECT email FROM auth_users WHERE id = ?) AND ${landed}`)
      .bind(reset.id, reset.id, passwordHash),
  ])) as unknown[];
  if (changesOf(results[0]) !== 1) {
    throw new LinkInvalidError("reset");
  }
}
