import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { OperationsDatabase } from "../store/conversations";
import { hashPassword } from "./password";
import { AuthInvalidCredentialsError, AuthRateLimitedError, AuthValidationError } from "./session-errors";
import { authenticateAccount, nameFromEmail, normalizeEmail, normalizePassword } from "./session-account";

// Vite does not resolve the node:sqlite builtin through import; load it at run time.
type SqliteDatabase = {
  exec(sql: string): void;
  prepare(sql: string): {
    run(...values: unknown[]): { changes: number };
    get(...values: unknown[]): unknown;
  };
};
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as {
  DatabaseSync: new (location: string) => SqliteDatabase;
};

const MIGRATIONS = path.join(process.cwd(), "migrations/operations");
const EMAIL = "pat@brightwell.example";
const PASSWORD = "correct horse battery";
const MAX_FAILED_LOGINS = 5;

/** The operations schema with one account, behind the D1 calls sign-in makes. */
async function accountDb() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(MIGRATIONS).filter((name) => name.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(path.join(MIGRATIONS, file), "utf8"));
  }
  sqlite.prepare("INSERT INTO principals (id, kind, subject, created_at) VALUES ('p1', 'user', ?, 1)").run(EMAIL);
  sqlite
    .prepare(
      `INSERT INTO auth_users (id, email, name, password_hash, created_at, updated_at) VALUES ('p1', ?, 'Pat', ?, 1, 1)`,
    )
    .run(EMAIL, await hashPassword(PASSWORD));
  const statement = (sql: string, values: unknown[] = []) => ({
    bind: (...bound: unknown[]) => statement(sql, bound),
    run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values).changes) } }),
    first: async <T,>() => (sqlite.prepare(sql).get(...values) as T | undefined) ?? null,
    all: async () => {
      throw new Error("Sign-in reads single rows only");
    },
  });
  const db: OperationsDatabase = {
    prepare: (sql) => statement(sql),
    batch: async (statements) => {
      const results = [];
      for (const item of statements) {
        results.push(await item.run());
      }
      return results;
    },
  };
  return db;
}

describe("account credentials", () => {
  it("normalizes email to lowercase and rejects malformed values", () => {
    expect(normalizeEmail("  Alex@Example.COM ")).toBe("alex@example.com");
    expect(() => normalizeEmail("")).toThrow(AuthValidationError);
    expect(() => normalizeEmail("not-an-email")).toThrow(/valid email/);
    expect(() => normalizeEmail("a@b@c.com")).toThrow(/valid email/);
    expect(() => normalizeEmail("alex example.com")).toThrow(/valid email/);
  });

  it("requires a bounded password", () => {
    expect(normalizePassword("abcdefghijkl")).toBe("abcdefghijkl");
    expect(() => normalizePassword("abcdefghijk")).toThrow(/at least 12/);
    expect(() => normalizePassword("x".repeat(129))).toThrow(/too long/);
  });

  it("derives a display name from the email local part when none is given", () => {
    expect(nameFromEmail("wasim.jalali@example.com", undefined)).toBe("wasim jalali");
    expect(nameFromEmail("wasim@example.com", " Wasim ")).toBe("Wasim");
  });
});

describe("sign-in attempt counting", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("is exact when requests arrive together", async () => {
    const db = await accountDb();
    const derive = vi.spyOn(crypto.subtle, "deriveBits");
    const results = await Promise.allSettled(
      Array.from({ length: 15 }, () => authenticateAccount(db, { email: EMAIL, password: "not-the-password" })),
    );
    const failures = (type: new () => Error) =>
      results.filter((result) => result.status === "rejected" && result.reason instanceof type).length;
    expect(derive).toHaveBeenCalledTimes(MAX_FAILED_LOGINS);
    expect(failures(AuthInvalidCredentialsError)).toBe(MAX_FAILED_LOGINS);
    expect(failures(AuthRateLimitedError)).toBe(15 - MAX_FAILED_LOGINS);
  });

  it("doesn't count a successful sign-in, and keeps earlier failures", async () => {
    const db = await accountDb();
    const signIn = (password: string) => authenticateAccount(db, { email: EMAIL, password });
    for (let attempt = 1; attempt < MAX_FAILED_LOGINS; attempt += 1) {
      await expect(signIn("not-the-password")).rejects.toThrow(AuthInvalidCredentialsError);
    }
    await expect(signIn(PASSWORD)).resolves.toMatchObject({ user: { email: EMAIL } });
    await expect(signIn(PASSWORD)).resolves.toMatchObject({ user: { email: EMAIL } });
    await expect(signIn("not-the-password")).rejects.toThrow(AuthInvalidCredentialsError);
    await expect(signIn(PASSWORD)).rejects.toThrow(AuthRateLimitedError);
  });
});
