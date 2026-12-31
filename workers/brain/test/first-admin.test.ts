import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { databaseOver, makeAdminLink } from "../../../scripts/admin-link-command";
import type { OperationsDatabase } from "../../../src/lib/store/conversations";
import { acceptInvite, renewInvite } from "../../../src/lib/store/invites";
import worker from "../src";
import { seedPasswordUser } from "./seed";

// The operator script on an install with nobody in it, over the SQL text it hands Wrangler.
const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;
const sessionEnv = { ...env, IDENTITY_MODE: "session", LOOPBACK_RUNTIME: "false", LOOPBACK_SUBJECT: "" };
const db = env.OPERATIONS_DB;
const ORIGIN = "https://brain.brightwell.example";
const PASSWORD = "correct horse battery";
const ANA = "ana.o'neil@brightwell.example";

let sent: string[] = [];
const script = databaseOver(async (statements) => {
  sent.push(...statements);
  return db.batch(statements.map((sql) => db.prepare(sql)));
});

async function link(kind: "first" | "reset", email: string): Promise<{ path: string; token: string }> {
  const printed = await makeAdminLink(script, { kind, email, origin: ORIGIN, env: "production" });
  const [, path, token] = new RegExp(`${ORIGIN}/(invite|reset)/([0-9a-f]{64})\\n`).exec(printed)!;
  return { path, token };
}

async function send(path: string, body?: unknown, cookie?: string): Promise<Response> {
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new IncomingRequest(`https://brain.internal${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    sessionEnv,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

const accept = (token: string, name = "Ana O'Neil") => send("/auth/invite/accept", { token, name, password: PASSWORD });
const isOpen = async (token: string) => ((await (await send("/auth/invite/check", { token })).json()) as { open: boolean }).open;

beforeEach(async () => {
  sent = [];
  await db.batch(
    ["password_resets", "auth_sessions", "auth_login_attempts", "invites", "admin_audit", "roles", "departments", "auth_users", "principals"].map((table) =>
      db.prepare(`DELETE FROM ${table}`),
    ),
  );
});

describe("the first admin's link", () => {
  it("makes one admin on an empty install, who can invite people", async () => {
    const { path, token } = await link("first", ANA);
    expect(path).toBe("invite");
    // Only the hash leaves the machine.
    expect(sent.join("\n")).not.toContain(token);
    expect((await db.prepare(`SELECT COUNT(*) AS n FROM auth_users`).first<{ n: number }>())?.n).toBe(0);

    const accepted = await accept(token);
    expect(accepted.status).toBe(201);
    const { sessionToken } = (await accepted.json()) as { sessionToken: string };
    const cookie = `usefulbrain.session=${sessionToken}`;
    expect(await (await send("/whoami", undefined, cookie)).json()).toMatchObject({
      email: ANA,
      name: "Ana O'Neil",
      isAdmin: true,
      roles: ["admin", "standard"],
      departments: [],
    });
    expect((await send("/admin/invites", { email: "lee@brightwell.example", role: "standard", department: "sales" }, cookie)).status).toBe(201);
    const { changes } = (await (await send("/admin/changes?kind=people", undefined, cookie)).json()) as { changes: Array<Record<string, unknown>> };
    expect(changes).toContainEqual(expect.objectContaining({ action: "invite.first_admin", actor: "Operator script", target: ANA }));
    expect(JSON.stringify(changes)).not.toContain(token);
  });

  it("refuses once an admin can sign in, writing nothing", async () => {
    await accept((await link("first", ANA)).token);
    const before = await db.prepare(`SELECT COUNT(*) AS n FROM admin_audit`).first();
    await expect(link("first", "second@brightwell.example")).rejects.toThrow("There's an admin already");
    await expect(link("first", ANA)).rejects.toThrow("already has an account");
    expect(await db.prepare(`SELECT COUNT(*) AS n FROM admin_audit`).first()).toEqual(before);
    expect((await db.prepare(`SELECT COUNT(*) AS n FROM invites WHERE accepted_at IS NULL`).first<{ n: number }>())?.n).toBe(0);
  });

  it("a newer link replaces the older one, whoever it was for", async () => {
    const older = await link("first", "typo@brightwell.example");
    const newer = await link("first", ANA);
    expect([await isOpen(older.token), await isOpen(newer.token)]).toEqual([false, true]);
    expect((await accept(older.token)).status).toBe(400);
    expect((await accept(newer.token)).status).toBe(201);
  });

  it("dies unused when someone else becomes the admin first, and never shows among open invites", async () => {
    const { token } = await link("first", ANA);
    const other = await seedPasswordUser("other@brightwell.example", PASSWORD);
    await db.prepare(`INSERT INTO roles (principal_id, role) VALUES (?, 'admin')`).bind(other).run();
    expect(await isOpen(token)).toBe(false);
    expect((await accept(token)).status).toBe(400);
    const login = await send("/auth/login", { email: "other@brightwell.example", password: PASSWORD });
    const cookie = `usefulbrain.session=${((await login.json()) as { sessionToken: string }).sessionToken}`;
    expect(await (await send("/admin/invites", undefined, cookie)).json()).toEqual({ invites: [] });
    expect((await db.prepare(`SELECT COUNT(*) AS n FROM roles WHERE role = 'admin'`).first<{ n: number }>())?.n).toBe(1);
  });

  it("makes nobody an admin when another one appears while it's being used", async () => {
    const { token } = await link("first", ANA);
    const other = await seedPasswordUser("other@brightwell.example", PASSWORD);
    const interrupted: OperationsDatabase = {
      prepare: (sql) => db.prepare(sql),
      batch: async (statements) => {
        await db.prepare(`INSERT INTO roles (principal_id, role) VALUES (?, 'admin')`).bind(other).run();
        return db.batch(statements as D1PreparedStatement[]);
      },
    };
    await expect(acceptInvite(interrupted, { token, name: "Ana", password: PASSWORD })).rejects.toThrow("no longer valid");
    expect((await db.prepare(`SELECT principal_id FROM roles WHERE role = 'admin'`).all()).results).toEqual([{ principal_id: other }]);
    expect(await db.prepare(`SELECT id FROM auth_users WHERE email = ?`).bind(ANA).first()).toBeNull();
  });

  it("can't be renewed from People: only the script makes one", async () => {
    await link("first", ANA);
    const other = await seedPasswordUser("other@brightwell.example", PASSWORD);
    await db.prepare(`INSERT INTO roles (principal_id, role) VALUES (?, 'admin')`).bind(other).run();
    const invites = () => db.prepare(`SELECT * FROM invites`).all().then(({ results }) => results);
    const before = await invites();
    expect(await renewInvite(db, before[0].id as string, { actorId: other, requestId: "r1" })).toEqual({ status: "closed" });
    expect(await invites()).toEqual(before);
  });

  it("two uses at once make one admin", async () => {
    const { token } = await link("first", ANA);
    const both = await Promise.all([accept(token), accept(token)]);
    expect(both.map((response) => response.status).sort()).toEqual([201, 400]);
    expect((await db.prepare(`SELECT COUNT(*) AS n FROM auth_users`).first<{ n: number }>())?.n).toBe(1);
  });
});

describe("the locked-out admin's link", () => {
  it("sets a new password for an admin, found by email in any case", async () => {
    await accept((await link("first", ANA)).token);
    const { path, token } = await link("reset", ANA.toUpperCase());
    expect(path).toBe("reset");
    expect(sent.join("\n")).not.toContain(token);
    expect((await send("/auth/reset/accept", { token, password: "a different long password" })).status).toBe(200);
    expect((await send("/auth/login", { email: ANA, password: "a different long password" })).status).toBe(200);
  });

  it("refuses an unknown email, a member and a removed admin", async () => {
    await seedPasswordUser("member@brightwell.example", PASSWORD);
    const gone = await seedPasswordUser("gone@brightwell.example", PASSWORD);
    await db.batch([
      db.prepare(`INSERT INTO roles (principal_id, role) VALUES (?, 'admin')`).bind(gone),
      db.prepare(`UPDATE auth_users SET disabled_at = 1 WHERE id = ?`).bind(gone),
    ]);
    for (const email of ["nobody@brightwell.example", "member@brightwell.example", "gone@brightwell.example"]) {
      await expect(link("reset", email), email).rejects.toThrow("No admin who can sign in has that email.");
    }
    expect((await db.prepare(`SELECT COUNT(*) AS n FROM password_resets`).first<{ n: number }>())?.n).toBe(0);
  });
});
