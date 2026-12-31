import { sha256Hex } from "../ingest/digests";
import type { DirectoryRecord } from "./principal";
import { hashPassword, verifyPassword } from "./password";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, PASSWORD_TOO_SHORT } from "./password-rules";
import {
  AuthInvalidCredentialsError,
  AuthRateLimitedError,
  AuthValidationError,
  SessionRequiredError,
} from "./session-errors";
import { SESSION_TTL_SECONDS } from "./session-cookie";
import { newBoundedId, type OperationsDatabase } from "../store/conversations";
import type { PrincipalDirectoryRow } from "../store/principal-directory";

const MAX_EMAIL_LENGTH = 254;
const MAX_NAME_LENGTH = 80;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILED_LOGINS = 5;
const WRONG_CURRENT_PASSWORD = "That isn't your current password.";

type AuthUserView = {
  id: string;
  email: string;
  name: string;
};

export type AuthSessionResult = {
  user: AuthUserView;
  sessionToken: string;
};

type AuthUserRow = {
  id: string;
  email: string;
  name: string;
  password_hash: string;
};

function parseJsonList(value: string | string[]): string[] {
  if (Array.isArray(value)) {
    return value;
  }
  return JSON.parse(value) as string[];
}

function directoryFromRow(row: PrincipalDirectoryRow): DirectoryRecord {
  return {
    id: row.id,
    subject: row.subject,
    kind: row.kind,
    roles: parseJsonList(row.roles),
    departments: parseJsonList(row.departments),
  };
}

export function normalizeEmail(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new AuthValidationError("Enter an email address.");
  }
  const email = raw.trim().toLowerCase();
  if (!email) {
    throw new AuthValidationError("Enter an email address.");
  }
  if (email.length > MAX_EMAIL_LENGTH) {
    throw new AuthValidationError("That email is too long.");
  }
  const at = email.indexOf("@");
  if (at <= 0 || at !== email.lastIndexOf("@") || at === email.length - 1) {
    throw new AuthValidationError("Enter a valid email address.");
  }
  if (email.includes(" ")) {
    throw new AuthValidationError("Enter a valid email address.");
  }
  return email;
}

export function normalizePassword(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new AuthValidationError("Enter a password.");
  }
  if (raw.length < MIN_PASSWORD_LENGTH) {
    throw new AuthValidationError(PASSWORD_TOO_SHORT);
  }
  if (raw.length > MAX_PASSWORD_LENGTH) {
    throw new AuthValidationError("That password is too long.");
  }
  return raw;
}

export function nameFromEmail(email: string, rawName: unknown): string {
  if (typeof rawName === "string" && rawName.trim()) {
    const name = rawName.trim().slice(0, MAX_NAME_LENGTH);
    if (name) {
      return name;
    }
  }
  const local = email.slice(0, email.indexOf("@")).replace(/[._-]+/g, " ").trim();
  return (local || "Account").slice(0, MAX_NAME_LENGTH);
}

async function tokenHash(token: string): Promise<string> {
  return sha256Hex(token);
}

function newSessionToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Counts this sign-in and returns its row, or null when the email has no attempts left in the window.
 * One statement, so the count and the row are exact when requests arrive together.
 */
async function claimLoginAttempt(db: OperationsDatabase, email: string, now: number): Promise<number | null> {
  const row = await db
    .prepare(
      `INSERT INTO auth_login_attempts (email, attempted_at)
       SELECT ?, ?
       WHERE (SELECT COUNT(*) FROM auth_login_attempts WHERE email = ? AND attempted_at > ?) < ?
       RETURNING rowid AS attempt`,
    )
    .bind(email, now, email, now - LOGIN_WINDOW_MS, MAX_FAILED_LOGINS)
    .first<{ attempt: number }>();
  return row?.attempt ?? null;
}

/** Attempts one scheduled run deletes, so a long backlog goes in steps. */
const LOGIN_ATTEMPTS_PER_PRUNE = 5000;

/** Deletes the attempts that no longer count, oldest rows first. An attempt holds an address, so it isn't kept longer. */
export async function pruneLoginAttempts(db: OperationsDatabase, now: number): Promise<void> {
  await db
    .prepare(
      `DELETE FROM auth_login_attempts
       WHERE rowid IN (SELECT rowid FROM auth_login_attempts WHERE attempted_at <= ? ORDER BY rowid LIMIT ?)`,
    )
    .bind(now - LOGIN_WINDOW_MS, LOGIN_ATTEMPTS_PER_PRUNE)
    .run();
}

export async function authenticateAccount(
  db: OperationsDatabase,
  input: { email: unknown; password: unknown },
  now = Date.now(),
): Promise<AuthSessionResult> {
  let email: string;
  try {
    email = normalizeEmail(input.email);
  } catch {
    throw new AuthInvalidCredentialsError();
  }
  if (typeof input.password !== "string" || input.password.length === 0 || input.password.length > MAX_PASSWORD_LENGTH) {
    throw new AuthInvalidCredentialsError();
  }
  const password = input.password;
  const attempt = await claimLoginAttempt(db, email, now);
  if (attempt === null) {
    throw new AuthRateLimitedError();
  }
  // Sign-in takes the same steps for every email: a removed account and an unknown one answer like a wrong password.
  const user = await db
    .prepare(
      `SELECT id, email, name, password_hash FROM auth_users WHERE email = ? AND disabled_at IS NULL`,
    )
    .bind(email)
    .first<AuthUserRow>();
  const ok = await verifyPassword(password, user?.password_hash ?? null);
  if (!user || !ok) {
    throw new AuthInvalidCredentialsError();
  }
  const sessionId = newBoundedId("s");
  const sessionToken = newSessionToken();
  const hashedToken = await tokenHash(sessionToken);
  const expiresAt = now + SESSION_TTL_SECONDS * 1000;
  // Removed, or given a new password, while this one was checked: no session is issued, and the attempt stays counted.
  // A sign-in takes back only its own attempt; earlier failures still count.
  const results = (await db.batch([
    db
      .prepare(
        `INSERT INTO auth_sessions (id, user_id, token_hash, expires_at, created_at)
         SELECT ?, ?, ?, ?, ?
         WHERE EXISTS (SELECT 1 FROM auth_users WHERE id = ? AND disabled_at IS NULL AND password_hash = ?)`,
      )
      .bind(sessionId, user.id, hashedToken, expiresAt, now, user.id, user.password_hash),
    db
      .prepare(
        `DELETE FROM auth_login_attempts
         WHERE rowid = ? AND EXISTS (SELECT 1 FROM auth_sessions WHERE id = ?)`,
      )
      .bind(attempt, sessionId),
  ])) as Array<{ meta?: { changes?: number } }>;
  if (results[0]?.meta?.changes !== 1) {
    throw new AuthInvalidCredentialsError();
  }
  return {
    user: { id: user.id, email: user.email, name: user.name },
    sessionToken,
  };
}

/**
 * Changes the signed-in person's own password. Every other session of theirs ends and an unused reset link dies; the
 * session that asked stays. A wrong current password counts against the same limit as a wrong one at sign-in, so a
 * session left open gives nobody extra guesses.
 */
export async function changePassword(
  db: OperationsDatabase,
  input: { userId: string; sessionToken: string | null; currentPassword: unknown; newPassword: unknown },
  now = Date.now(),
): Promise<void> {
  const { userId, sessionToken, currentPassword } = input;
  if (!sessionToken) {
    throw new SessionRequiredError();
  }
  const newPassword = normalizePassword(input.newPassword);
  if (typeof currentPassword !== "string" || currentPassword.length === 0 || currentPassword.length > MAX_PASSWORD_LENGTH) {
    throw new AuthValidationError(WRONG_CURRENT_PASSWORD);
  }
  const user = await db
    .prepare(`SELECT email, password_hash FROM auth_users WHERE id = ? AND disabled_at IS NULL`)
    .bind(userId)
    .first<{ email: string; password_hash: string }>();
  if (!user) {
    throw new SessionRequiredError();
  }
  const attempt = await claimLoginAttempt(db, user.email, now);
  if (attempt === null) {
    throw new AuthRateLimitedError();
  }
  // Not the sign-in error: that one means signed out.
  if (!(await verifyPassword(currentPassword, user.password_hash))) {
    throw new AuthValidationError(WRONG_CURRENT_PASSWORD);
  }
  const passwordHash = await hashPassword(newPassword);
  const hashedToken = await tokenHash(sessionToken);
  // The session is still open and the password is still the one just checked, so a reset or a removal in between wins.
  // The rest run only when this hash landed, and its random salt makes it this request's own.
  const landed = `EXISTS (SELECT 1 FROM auth_users WHERE id = ? AND password_hash = ?)`;
  const results = (await db.batch([
    db
      .prepare(
        `UPDATE auth_users SET password_hash = ?, updated_at = ?
         WHERE id = ? AND disabled_at IS NULL AND password_hash = ?
           AND EXISTS (SELECT 1 FROM auth_sessions WHERE token_hash = ? AND user_id = ? AND expires_at > ?)`,
      )
      .bind(passwordHash, now, userId, user.password_hash, hashedToken, userId, now),
    db
      .prepare(`DELETE FROM auth_sessions WHERE user_id = ? AND token_hash <> ? AND ${landed}`)
      .bind(userId, hashedToken, userId, passwordHash),
    db.prepare(`DELETE FROM password_resets WHERE user_id = ? AND ${landed}`).bind(userId, userId, passwordHash),
    db.prepare(`DELETE FROM auth_login_attempts WHERE rowid = ? AND ${landed}`).bind(attempt, userId, passwordHash),
  ])) as Array<{ meta?: { changes?: number } }>;
  if (results[0]?.meta?.changes !== 1) {
    throw new AuthValidationError("Your password was changed somewhere else. Reload and try again.");
  }
}

/** Every demo visitor's principal id starts with this; People lists leave them out. */
export const DEMO_VISITOR_ID_PREFIX = "demo-visitor-";
/** Not a password hash, so no password ever signs a demo visitor in. */
const DEMO_VISITOR_PASSWORD_HASH = "disabled";
const DEMO_VISITOR_NAME = "Demo Admin";
/** New demo visitors allowed per rolling hour across everyone; beyond it sign-in waits. */
export const DEMO_VISITORS_PER_HOUR = 300;

/**
 * Demo only (the Brain route checks DEMO_MODE): a fresh principal with the
 * given grants and a session for it. Each visitor gets their own, so chats
 * never mix; the scheduled cleanup removes visitors a day later. The hourly
 * ceiling is checked inside the same transaction as the writes, so concurrent
 * sign-ins cannot pass it together. Returns null when the ceiling is reached.
 */
export async function createDemoVisitor(
  db: OperationsDatabase,
  grants: { roles: readonly string[]; departments: readonly string[] },
  now = Date.now(),
): Promise<AuthSessionResult | null> {
  const suffix = newSessionToken().slice(0, 16);
  const principalId = `${DEMO_VISITOR_ID_PREFIX}${suffix}`;
  const email = `visitor-${suffix}@demo.invalid`;
  const sessionToken = newSessionToken();
  const hashedToken = await tokenHash(sessionToken);
  const expiresAt = now + SESSION_TTL_SECONDS * 1000;
  // Every row after the first is written only if the principal row was.
  const created = `EXISTS (SELECT 1 FROM principals WHERE id = ?)`;
  const results = (await db.batch([
    db
      .prepare(
        `INSERT INTO principals (id, kind, subject, created_at)
         SELECT ?, 'user', ?, ?
         WHERE (SELECT COUNT(*) FROM principals WHERE id LIKE ? AND created_at >= ?) < ?`,
      )
      .bind(principalId, email, now, `${DEMO_VISITOR_ID_PREFIX}%`, now - 60 * 60 * 1000, DEMO_VISITORS_PER_HOUR),
    db
      .prepare(
        `INSERT INTO auth_users (id, email, name, password_hash, created_at, updated_at)
         SELECT ?, ?, ?, ?, ?, ? WHERE ${created}`,
      )
      .bind(principalId, email, DEMO_VISITOR_NAME, DEMO_VISITOR_PASSWORD_HASH, now, now, principalId),
    ...grants.roles.map((role) =>
      db
        .prepare(`INSERT INTO roles (principal_id, role) SELECT ?, ? WHERE ${created}`)
        .bind(principalId, role, principalId),
    ),
    ...grants.departments.map((department) =>
      db
        .prepare(`INSERT INTO departments (principal_id, department) SELECT ?, ? WHERE ${created}`)
        .bind(principalId, department, principalId),
    ),
    db
      .prepare(
        `INSERT INTO auth_sessions (id, user_id, token_hash, expires_at, created_at)
         SELECT ?, ?, ?, ?, ? WHERE ${created}`,
      )
      .bind(newBoundedId("s"), principalId, hashedToken, expiresAt, now, principalId),
  ])) as Array<{ meta?: { changes?: number } }>;
  const inserted = results[0]?.meta?.changes;
  if (typeof inserted !== "number") {
    throw new Error("D1 batch result has no change count for the demo visitor insert");
  }
  if (inserted !== 1) {
    return null;
  }
  return {
    user: { id: principalId, email, name: DEMO_VISITOR_NAME },
    sessionToken,
  };
}

export async function revokeSession(
  db: OperationsDatabase,
  token: string | null,
): Promise<void> {
  if (!token) {
    return;
  }
  const hashedToken = await tokenHash(token);
  await db.prepare(`DELETE FROM auth_sessions WHERE token_hash = ?`).bind(hashedToken).run();
}

export async function resolveSessionPrincipal(
  db: OperationsDatabase,
  token: string | null,
  now = Date.now(),
): Promise<DirectoryRecord | null> {
  if (!token) {
    return null;
  }
  const hashedToken = await tokenHash(token);
  const row = await db
    .prepare(
      `SELECT p.id AS id, p.subject AS subject, p.kind AS kind,
              COALESCE((
                SELECT json_group_array(role) FROM roles WHERE principal_id = p.id
              ), '[]') AS roles,
              COALESCE((
                SELECT json_group_array(department) FROM departments WHERE principal_id = p.id
              ), '[]') AS departments
       FROM auth_sessions s
       JOIN auth_users u ON u.id = s.user_id
       JOIN principals p ON p.id = u.id
       WHERE s.token_hash = ? AND s.expires_at > ? AND u.disabled_at IS NULL`,
    )
    .bind(hashedToken, now)
    .first<PrincipalDirectoryRow>();
  if (!row) {
    return null;
  }
  return directoryFromRow(row);
}
