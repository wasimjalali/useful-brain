import { sha256Hex } from "../ingest/digests";
import { hashPassword } from "../auth/password";
import { SESSION_TTL_SECONDS } from "../auth/session-cookie";
import {
  normalizeEmail,
  normalizePassword,
  nameFromEmail,
  type AuthSessionResult,
} from "../auth/session-account";
import { AuthValidationError } from "../auth/session-errors";
import {
  INVITE_TTL_MS,
  OPEN_INVITES_CAP,
  isDepartment,
  isReadRole,
  type CreateInviteResponse,
  type InviteReason,
  type OpenInviteView,
} from "../contracts/people";
import { ADMIN_ROLE } from "../auth/admin";
import { adminAuditStatement, audited, AuditSql, type SqlCondition } from "./admin-audit";
import { newBoundedId, type OperationsDatabase } from "./conversations";
import type { PeopleChangeContext } from "./people";

const TOKEN_PATTERN = /^[0-9a-f]{64}$/;

/** One generic failure for replayed, expired and unknown tokens. */
export class InviteInvalidError extends Error {
  constructor() {
    super("This invite link is no longer valid.");
    this.name = "InviteInvalidError";
  }
}

/** A rejected invite request. Maps to VALIDATION_FAILED like any auth validation error. */
export class InviteRequestError extends AuthValidationError {
  constructor(
    readonly reason: InviteReason,
    message: string,
  ) {
    super(message);
    this.name = "InviteRequestError";
  }
}

function randomHex(bytes: number): string {
  return [...crypto.getRandomValues(new Uint8Array(bytes))]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function changesOf(result: unknown): number {
  return Number((result as { meta?: { changes?: number } } | undefined)?.meta?.changes ?? 0);
}

/** The acting admin still holds admin and hasn't been removed, checked inside the write's batch. */
function actorIsAdmin(actorId: string): SqlCondition {
  return {
    sql: `EXISTS (SELECT 1 FROM roles WHERE principal_id = ? AND role = '${ADMIN_ROLE}')
          AND NOT EXISTS (SELECT 1 FROM auth_users WHERE id = ? AND disabled_at IS NOT NULL)`,
    params: [actorId, actorId],
  };
}

/** Thrown when the acting admin lost admin (or was removed) before their write ran. */
export class InviteActorForbiddenError extends Error {
  constructor() {
    super("admin role is no longer held");
    this.name = "InviteActorForbiddenError";
  }
}

export async function createInvite(
  db: OperationsDatabase,
  input: { email: unknown; role: unknown; department: unknown; createdBy: string; requestId: string },
  now = Date.now(),
): Promise<CreateInviteResponse> {
  let email: string;
  try {
    email = normalizeEmail(input.email);
  } catch (error) {
    if (error instanceof AuthValidationError) {
      throw new InviteRequestError("invalid_email", error.message);
    }
    throw error;
  }
  // Read roles only: admin is never granted by invite (D11).
  if (!isReadRole(input.role)) {
    throw new InviteRequestError("invalid_role", "Choose a valid role.");
  }
  if (!isDepartment(input.department)) {
    throw new InviteRequestError("invalid_department", "Choose a valid department.");
  }
  const role = input.role;
  const department = input.department;
  // A user principal can exist without an auth_users row (loopback operator,
  // directory-loaded users). Accepting would then always hit UNIQUE(kind, subject).
  const existing = await db
    .prepare(
      `SELECT 1 AS found FROM auth_users WHERE email = ?
       UNION ALL SELECT 1 FROM principals WHERE kind = 'user' AND subject = ?
       LIMIT 1`,
    )
    .bind(email, email)
    .first<{ found: number }>();
  if (existing) {
    throw new InviteRequestError("account_exists", "That email is already registered.");
  }
  // An expired, never-accepted invite must not block a fresh one forever.
  await db
    .prepare(`DELETE FROM invites WHERE email = ? AND accepted_at IS NULL AND expires_at <= ?`)
    .bind(email, now)
    .run();
  const token = randomHex(32);
  const expiresAt = now + INVITE_TTL_MS;
  const inviteId = newBoundedId("i");
  const audit = adminAuditStatement(
    db,
    {
      adminPrincipalId: input.createdBy,
      action: "invite.create",
      targetType: "invite",
      targetId: inviteId,
      before: null,
      after: { email, role, department, expiresAt },
      requestId: input.requestId,
    },
    actorIsAdmin(input.createdBy),
    now,
  );
  let results: unknown;
  try {
    results = await db.batch([
      audit.statement,
      db
        .prepare(
          `INSERT INTO invites (id, email, role, department, token_hash, expires_at, accepted_at, created_by, created_at)
           SELECT ?, ?, ?, ?, ?, ?, NULL, ?, ? WHERE ${audit.ifAudited.sql}`,
        )
        .bind(inviteId, email, role, department, await sha256Hex(token), expiresAt, input.createdBy, now, ...audit.ifAudited.params),
    ]);
  } catch (error) {
    if (/unique/i.test(error instanceof Error ? error.message : String(error))) {
      throw new InviteRequestError("invite_open", "An invite is already open for that email.");
    }
    throw error;
  }
  if (!audited(results)) {
    throw new InviteActorForbiddenError();
  }
  return { url: `/invite/${token}`, expiresAt };
}

type InviteRow = { id: string; email: string; role: string; department: string };

/** The one rule for a link that can still be accepted: well formed, unused and unexpired. */
async function findOpenInvite(db: OperationsDatabase, token: unknown, now: number): Promise<InviteRow | null> {
  if (typeof token !== "string" || !TOKEN_PATTERN.test(token)) {
    return null;
  }
  return db
    .prepare(
      `SELECT id, email, role, department FROM invites
       WHERE token_hash = ? AND accepted_at IS NULL AND expires_at > ?`,
    )
    .bind(await sha256Hex(token), now)
    .first<InviteRow>();
}

/** Read only, so opening a link never uses it up. Every kind of bad token is just "not open". */
export async function isInviteOpen(db: OperationsDatabase, token: unknown, now = Date.now()): Promise<boolean> {
  return Boolean(await findOpenInvite(db, token, now));
}

export async function acceptInvite(
  db: OperationsDatabase,
  input: { token?: unknown; name?: unknown; password?: unknown },
  now = Date.now(),
): Promise<AuthSessionResult> {
  // Input checks that say nothing about whether the token exists come first.
  const password = normalizePassword(input.password);
  // No failure counter: a miss writes nothing, so an unauthenticated caller cannot
  // grow the database. Token entropy (256-bit random) is the defence; on staging the
  // web Worker's sign-in guard also rate limits the invite page and /api/auth/invite
  // per IP (decision 0012).
  const invite = await findOpenInvite(db, input.token, now);
  if (!invite) {
    throw new InviteInvalidError();
  }
  const name = nameFromEmail(invite.email, input.name);
  const principalId = newBoundedId("p");
  const sessionToken = randomHex(32);
  const passwordHash = await hashPassword(password);
  const sessionHash = await sha256Hex(sessionToken);
  // The claim is the first statement. Every later insert is guarded by
  // changes() > 0, which cascades: if the claim matched no row (replay, expiry
  // or a concurrent accept), nothing else is written.
  let results: unknown[];
  try {
    results = (await db.batch([
      db
        .prepare(
          `UPDATE invites SET accepted_at = ?
           WHERE id = ? AND accepted_at IS NULL AND expires_at > ?`,
        )
        .bind(now, invite.id, now),
      db
        .prepare(
          `INSERT INTO principals (id, kind, subject, created_at)
           SELECT ?, 'user', ?, ? WHERE changes() > 0`,
        )
        .bind(principalId, invite.email, now),
      db
        .prepare(
          `INSERT INTO auth_users (id, email, name, password_hash, created_at, updated_at)
           SELECT ?, ?, ?, ?, ?, ? WHERE changes() > 0`,
        )
        .bind(principalId, invite.email, name, passwordHash, now, now),
      db
        .prepare(`INSERT INTO roles (principal_id, role) SELECT ?, ? WHERE changes() > 0`)
        .bind(principalId, invite.role),
      db
        .prepare(`INSERT INTO departments (principal_id, department) SELECT ?, ? WHERE changes() > 0`)
        .bind(principalId, invite.department),
      db
        .prepare(
          `INSERT INTO auth_sessions (id, user_id, token_hash, expires_at, created_at)
           SELECT ?, ?, ?, ?, ? WHERE changes() > 0`,
        )
        .bind(
          newBoundedId("s"),
          principalId,
          sessionHash,
          now + SESSION_TTL_SECONDS * 1000,
          now,
        ),
    ])) as unknown[];
  } catch (error) {
    if (/unique/i.test(error instanceof Error ? error.message : String(error))) {
      throw new InviteInvalidError();
    }
    throw error;
  }
  if (changesOf(results[0]) !== 1 || changesOf(results[results.length - 1]) !== 1) {
    throw new InviteInvalidError();
  }
  return { user: { id: principalId, email: invite.email, name }, sessionToken };
}

type OpenInviteRow = {
  id: string;
  email: string;
  role: string;
  department: string;
  expires_at: number;
  created_at: number;
  created_by: string;
};

/** Invites nobody has accepted that haven't expired, newest first. */
export async function listOpenInvites(db: OperationsDatabase, now = Date.now()): Promise<OpenInviteView[]> {
  const rows = await db
    .prepare(
      `SELECT i.id AS id, i.email AS email, i.role AS role, i.department AS department,
              i.expires_at AS expires_at, i.created_at AS created_at,
              COALESCE(u.name, p.subject, i.created_by) AS created_by
       FROM invites i
       LEFT JOIN auth_users u ON u.id = i.created_by
       LEFT JOIN principals p ON p.id = i.created_by
       WHERE i.accepted_at IS NULL AND i.expires_at > ?
       ORDER BY i.created_at DESC, i.id
       LIMIT ?`,
    )
    .bind(now, OPEN_INVITES_CAP)
    .all<OpenInviteRow>();
  return rows.results.map((row) => ({
    id: row.id,
    email: row.email,
    role: row.role,
    department: row.department,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    createdBy: row.created_by,
  }));
}

type InviteRefusal = { status: "not_found" } | { status: "closed" } | { status: "forbidden" };
export type InviteChangeOutcome = { status: "changed" } | InviteRefusal;

function inviteJson(id: string): AuditSql {
  return new AuditSql(
    `SELECT json_object('email', email, 'role', role, 'department', department, 'expiresAt', expires_at)
     FROM invites WHERE id = ?`,
    [id],
  );
}

/** Says why a guarded invite batch wrote nothing; never used to decide whether to write. */
async function inviteRefusal(db: OperationsDatabase, id: string, actorId: string): Promise<InviteRefusal> {
  const guard = actorIsAdmin(actorId);
  const row = await db
    .prepare(
      `SELECT (${guard.sql}) AS actor_admin,
              (SELECT accepted_at IS NOT NULL FROM invites WHERE id = ?) AS accepted`,
    )
    .bind(...guard.params, id)
    .first<{ actor_admin: number; accepted: number | null }>();
  if (!row) {
    throw new Error("invite state query returned no row");
  }
  if (row.actor_admin !== 1) return { status: "forbidden" };
  if (row.accepted === null) return { status: "not_found" };
  return { status: "closed" };
}

/** Revokes an invite nobody has accepted. The row goes, so its link can never be accepted. */
export async function revokeInvite(
  db: OperationsDatabase,
  inviteId: string,
  context: PeopleChangeContext,
): Promise<InviteChangeOutcome> {
  const audit = adminAuditStatement(
    db,
    {
      adminPrincipalId: context.actorId,
      action: "invite.revoke",
      targetType: "invite",
      targetId: inviteId,
      before: inviteJson(inviteId),
      after: null,
      requestId: context.requestId,
    },
    {
      sql: `${actorIsAdmin(context.actorId).sql} AND EXISTS (SELECT 1 FROM invites WHERE id = ? AND accepted_at IS NULL)`,
      params: [...actorIsAdmin(context.actorId).params, inviteId],
    },
    context.now,
  );
  const results = await db.batch([
    audit.statement,
    db
      .prepare(`DELETE FROM invites WHERE id = ? AND accepted_at IS NULL AND ${audit.ifAudited.sql}`)
      .bind(inviteId, ...audit.ifAudited.params),
  ]);
  return audited(results) ? { status: "changed" } : inviteRefusal(db, inviteId, context.actorId);
}

/**
 * Only a hash of each invite token is stored, so a link can't be shown twice. A new
 * link replaces the open invite with a fresh one (same email, role and department, a
 * new 7-day expiry); the old link stops working.
 */
export async function renewInvite(
  db: OperationsDatabase,
  inviteId: string,
  context: PeopleChangeContext,
): Promise<{ status: "changed"; invite: CreateInviteResponse } | InviteRefusal> {
  const now = context.now ?? Date.now();
  const open = await db
    .prepare(`SELECT email, role, department FROM invites WHERE id = ? AND accepted_at IS NULL`)
    .bind(inviteId)
    .first<{ email: string; role: string; department: string }>();
  if (!open) {
    return inviteRefusal(db, inviteId, context.actorId);
  }
  const token = randomHex(32);
  const expiresAt = now + INVITE_TTL_MS;
  const nextId = newBoundedId("i");
  const admin = actorIsAdmin(context.actorId);
  const audit = adminAuditStatement(
    db,
    {
      adminPrincipalId: context.actorId,
      action: "invite.renew",
      targetType: "invite",
      targetId: inviteId,
      before: inviteJson(inviteId),
      after: { id: nextId, email: open.email, role: open.role, department: open.department, expiresAt },
      requestId: context.requestId,
    },
    {
      // The invite read above is still open and unchanged.
      sql: `${admin.sql} AND EXISTS (SELECT 1 FROM invites WHERE id = ? AND accepted_at IS NULL AND email = ? AND role = ? AND department = ?)`,
      params: [...admin.params, inviteId, open.email, open.role, open.department],
    },
    now,
  );
  const ok = audit.ifAudited;
  const results = await db.batch([
    audit.statement,
    db.prepare(`DELETE FROM invites WHERE id = ? AND accepted_at IS NULL AND ${ok.sql}`).bind(inviteId, ...ok.params),
    db
      .prepare(
        `INSERT INTO invites (id, email, role, department, token_hash, expires_at, accepted_at, created_by, created_at)
         SELECT ?, ?, ?, ?, ?, ?, NULL, ?, ? WHERE ${ok.sql}`,
      )
      .bind(nextId, open.email, open.role, open.department, await sha256Hex(token), expiresAt, context.actorId, now, ...ok.params),
  ]);
  if (audited(results)) {
    return { status: "changed", invite: { url: `/invite/${token}`, expiresAt } };
  }
  return inviteRefusal(db, inviteId, context.actorId);
}
