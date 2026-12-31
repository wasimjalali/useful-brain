import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { authenticateAccount, changePassword } from "../../../src/lib/auth/session-account";
import { AuthInvalidCredentialsError, AuthValidationError } from "../../../src/lib/auth/session-errors";
import { adminChangeSentence } from "../../../src/lib/admin-change-sentence";
import type { AdminChangesResponse } from "../../../src/lib/contracts/admin-changes";
import { readSessionToken } from "../../../src/lib/auth/session-cookie";
import { sha256Hex } from "../../../src/lib/ingest/digests";
import type { OperationsDatabase } from "../../../src/lib/store/conversations";
import { acceptResetLink, createAdminResetLink, createResetLink } from "../../../src/lib/store/password-resets";
import worker from "../src";
import { seedPasswordUser, seedPersonas, seedPrincipals, type PersonaId } from "./seed";

const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;
const sessionEnv = { ...env, IDENTITY_MODE: "session", LOOPBACK_RUNTIME: "false", LOOPBACK_SUBJECT: "" };
const db = env.OPERATIONS_DB;
const OLD = "correct horse battery";
const NEW = "a different long password";

async function send(method: string, path: string, cookie?: string, body?: unknown): Promise<Response> {
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new IncomingRequest(`https://brain.internal${path}`, {
      method,
      headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    sessionEnv,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

const signIn = (email: string, password: string) => send("POST", "/auth/login", undefined, { email, password });

async function session(email: string, password = OLD): Promise<string> {
  const response = await signIn(email, password);
  expect(response.status).toBe(200);
  return `usefulbrain.session=${((await response.json()) as { sessionToken: string }).sessionToken}`;
}

const signedIn = async (cookie: string) => (await send("GET", "/whoami", cookie)).status === 200;
const change = (cookie: string | undefined, currentPassword: unknown, newPassword: unknown, more: object = {}) =>
  send("POST", "/account/password", cookie, { currentPassword, newPassword, ...more });

const one = async <T>(sql: string, ...values: unknown[]) => db.prepare(sql).bind(...values).first<T>();
const count = async (sql: string, ...values: unknown[]) => (await one<{ n: number }>(sql, ...values))!.n;

let cookies: Record<PersonaId, string>;
let person: { id: string; email: string };
let made = 0;

beforeAll(async () => {
  await seedPrincipals();
  cookies = await seedPersonas();
});

beforeEach(async () => {
  made += 1;
  const email = `person${made}@brightwell.example`;
  person = { id: await seedPasswordUser(email, OLD), email };
  await db.batch([
    db.prepare(`INSERT INTO roles (principal_id, role) VALUES (?, 'manager')`).bind(person.id),
    db.prepare(`INSERT INTO departments (principal_id, department) VALUES (?, 'sales')`).bind(person.id),
  ]);
});

async function resetLink(id = person.id, cookie = cookies["member-jordan"]): Promise<string> {
  const response = await send("POST", `/admin/people/${id}/reset-link`, cookie, {});
  expect(response.status).toBe(201);
  const { url } = (await response.json()) as { url: string };
  expect(url).toMatch(/^\/reset\/[0-9a-f]{64}$/);
  return url.split("/").pop()!;
}

const accept = (token: unknown, password: unknown = NEW) => send("POST", "/auth/reset/accept", undefined, { token, password });
const isOpen = async (token: unknown) =>
  ((await (await send("POST", "/auth/reset/check", undefined, { token })).json()) as { open: boolean }).open;

/** The same database, with something else getting in just before the write. */
function interrupted(meanwhile: () => Promise<unknown>): OperationsDatabase {
  return {
    prepare: (sql) => db.prepare(sql),
    batch: async (statements) => {
      await meanwhile();
      return db.batch(statements as D1PreparedStatement[]);
    },
  };
}

describe("POST /account/password", () => {
  it("sets the new password, ends every other session and keeps this one", async () => {
    const [here, phone] = [await session(person.email), await session(person.email)];
    const link = await resetLink();
    expect((await change(here, OLD, NEW)).status).toBe(200);

    expect(await signedIn(here)).toBe(true);
    expect(await signedIn(phone)).toBe(false);
    expect((await signIn(person.email, OLD)).status).toBe(401);
    expect((await signIn(person.email, NEW)).status).toBe(200);
    // A link nobody used yet would undo it.
    expect(await isOpen(link)).toBe(false);
  });

  it("counts wrong guesses with the ones at sign-in, and a wrong one never reads as signed out", async () => {
    const here = await session(person.email);
    for (let guess = 0; guess < 3; guess += 1) {
      const response = await change(here, `wrong guess ${guess}`, NEW);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ code: "VALIDATION_FAILED", message: "That isn't your current password." });
    }
    expect((await signIn(person.email, "wrong")).status).toBe(401);
    expect((await signIn(person.email, "wrong")).status).toBe(401);
    // Five are used up: the right password waits too, in both places.
    expect((await change(here, OLD, NEW)).status).toBe(429);
    expect((await signIn(person.email, OLD)).status).toBe(429);
    expect(await signedIn(here)).toBe(true);
  });

  it("refuses a new password that breaks the invite rules without spending a guess", async () => {
    const here = await session(person.email);
    for (const bad of ["short", "x".repeat(129), 5, undefined]) {
      expect((await change(here, OLD, bad)).status, String(bad)).toBe(400);
    }
    expect(await count(`SELECT COUNT(*) AS n FROM auth_login_attempts WHERE email = ?`, person.email)).toBe(0);
    expect((await signIn(person.email, OLD)).status).toBe(200);
  });

  it("needs a session, and only ever changes the account that session belongs to", async () => {
    expect((await change(undefined, OLD, NEW)).status).toBe(401);
    const admin = await seedPasswordUser(`admin${made}@brightwell.example`, OLD);
    await db.prepare(`INSERT INTO roles (principal_id, role) VALUES (?, 'admin')`).bind(admin).run();
    const cookie = await session(`admin${made}@brightwell.example`);
    // What View as sends, and other guesses at naming someone else.
    const aimed = { assumePrincipalId: person.id, userId: person.id, email: person.email };
    expect((await change(cookie, OLD, NEW, aimed)).status).toBe(200);
    expect((await signIn(person.email, OLD)).status).toBe(200);
    expect((await signIn(`admin${made}@brightwell.example`, NEW)).status).toBe(200);
  });

  it("loses to a reset link used while it ran", async () => {
    const token = readSessionToken(new Headers({ cookie: await session(person.email) }));
    const link = await resetLink();
    await expect(
      changePassword(interrupted(() => acceptResetLink(db, { token: link, password: "the reset password", requestId: "r-reset" })), {
        userId: person.id,
        sessionToken: token,
        currentPassword: OLD,
        newPassword: NEW,
      }),
    ).rejects.toThrow(AuthValidationError);
    expect((await signIn(person.email, NEW)).status).toBe(401);
    expect((await signIn(person.email, "the reset password")).status).toBe(200);
  });
});

describe("changing your own password while something else changes the account", () => {
  let here: string;
  const changing = (meanwhile: () => Promise<unknown>) =>
    changePassword(interrupted(meanwhile), {
      userId: person.id,
      sessionToken: readSessionToken(new Headers({ cookie: here })),
      currentPassword: OLD,
      newPassword: NEW,
    });

  beforeEach(async () => {
    here = await session(person.email);
  });

  it("of two changes from one session, the first to land wins", async () => {
    await expect(changing(() => change(here, OLD, "the first to land"))).rejects.toThrow(AuthValidationError);
    expect(await signedIn(here)).toBe(true);
    expect((await signIn(person.email, NEW)).status).toBe(401);
    expect((await signIn(person.email, "the first to land")).status).toBe(200);
  });

  it("a sign-out wins", async () => {
    await expect(changing(() => send("POST", "/auth/logout", here, {}))).rejects.toThrow(AuthValidationError);
    expect(await signedIn(here)).toBe(false);
    expect((await signIn(person.email, NEW)).status).toBe(401);
    expect((await signIn(person.email, OLD)).status).toBe(200);
  });
});

describe("a sign-in with the old password", () => {
  it("gets no session when the password changed while it was checked", async () => {
    const link = await resetLink();
    await expect(
      authenticateAccount(interrupted(() => acceptResetLink(db, { token: link, password: NEW, requestId: "r-reset" })), {
        email: person.email,
        password: OLD,
      }),
    ).rejects.toThrow(AuthInvalidCredentialsError);
    expect(await count(`SELECT COUNT(*) AS n FROM auth_sessions WHERE user_id = ?`, person.id)).toBe(0);
  });
});

describe("POST /admin/people/:id/reset-link", () => {
  it("stores only the hash, for a day, and writes one audit row without the token", async () => {
    const before = Date.now();
    const token = await resetLink();
    const row = (await one<Record<string, unknown>>(`SELECT * FROM password_resets WHERE user_id = ?`, person.id))!;
    expect(row).toMatchObject({ token_hash: await sha256Hex(token), created_by: "member-jordan" });
    expect(row.expires_at as number).toBeGreaterThanOrEqual(before + 86_400_000);
    expect(row.expires_at as number).toBeLessThanOrEqual(Date.now() + 86_400_000);
    const { results: audits } = await db.prepare(`SELECT * FROM admin_audit WHERE target_id = ?`).bind(person.id).all();
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ action: "person.reset_link", admin_principal_id: "member-jordan" });
    expect(JSON.stringify([row, audits])).not.toContain(token);
    expect(JSON.stringify(audits)).not.toContain(row.token_hash);
  });

  it("makes no link for an admin demoted while they asked", async () => {
    const helper = await seedPasswordUser(`helper${made}@brightwell.example`, OLD);
    await db.prepare(`INSERT INTO roles (principal_id, role) VALUES (?, 'admin')`).bind(helper).run();
    const demoted = interrupted(() => db.prepare(`DELETE FROM roles WHERE principal_id = ? AND role = 'admin'`).bind(helper).run());
    expect(await createResetLink(demoted, person.id, { actorId: helper, requestId: "r1" })).toEqual({ status: "forbidden" });
    expect(await count(`SELECT COUNT(*) AS n FROM password_resets WHERE user_id = ?`, person.id)).toBe(0);
    expect(await count(`SELECT COUNT(*) AS n FROM admin_audit WHERE target_id = ?`, person.id)).toBe(0);
  });

  it("changes nothing for the person until it's used, and a newer link replaces it", async () => {
    const here = await session(person.email);
    const first = await resetLink();
    const second = await resetLink();
    expect(await signedIn(here)).toBe(true);
    expect((await signIn(person.email, OLD)).status).toBe(200);
    expect([await isOpen(first), await isOpen(second)]).toEqual([false, true]);
    expect((await accept(first)).status).toBe(400);
    expect((await accept(second)).status).toBe(200);
  });

  it("refuses yourself, a removed person, a stranger and a demo visitor, writing nothing", async () => {
    await db.batch([
      db.prepare(`UPDATE auth_users SET disabled_at = 1 WHERE id = ?`).bind(person.id),
      db.prepare(`INSERT INTO principals (id, kind, subject, created_at) VALUES (?, 'user', ?, 1)`).bind(`demo-visitor-${made}`, `v${made}@demo.invalid`),
      db
        .prepare(`INSERT INTO auth_users (id, email, name, password_hash, created_at, updated_at) VALUES (?, ?, 'Demo Admin', 'disabled', 1, 1)`)
        .bind(`demo-visitor-${made}`, `v${made}@demo.invalid`),
    ]);
    const audits = await count(`SELECT COUNT(*) AS n FROM admin_audit`);
    const ask = (id: string) => send("POST", `/admin/people/${id}/reset-link`, cookies["member-jordan"], {});
    const own = await ask("member-jordan");
    expect(own.status).toBe(409);
    expect(await own.json()).toMatchObject({ reason: "own_password", message: "Change your own password in Settings, Account." });
    const removed = await ask(person.id);
    expect(removed.status).toBe(409);
    expect(await removed.json()).toMatchObject({ reason: "removed" });
    expect((await ask("nobody")).status).toBe(404);
    expect((await ask(`demo-visitor-${made}`)).status).toBe(404);
    expect(await count(`SELECT COUNT(*) AS n FROM admin_audit`)).toBe(audits);
    expect(await count(`SELECT COUNT(*) AS n FROM password_resets WHERE user_id IN (?, 'member-jordan', ?)`, person.id, `demo-visitor-${made}`)).toBe(0);
  });
});

describe("POST /auth/reset/accept", () => {
  it("sets the password, ends every session, lifts the lockout and leaves the person's access alone", async () => {
    const [laptop, phone] = [await session(person.email), await session(person.email)];
    for (let guess = 0; guess < 5; guess += 1) await signIn(person.email, "wrong");
    expect((await signIn(person.email, OLD)).status).toBe(429);

    const token = await resetLink();
    const response = await accept(token);
    expect(response.status).toBe(200);
    // Nobody is signed in by a link: no session comes back.
    expect(await response.json()).toEqual({ ok: true });
    expect([await signedIn(laptop), await signedIn(phone)]).toEqual([false, false]);
    expect((await signIn(person.email, OLD)).status).toBe(401);

    const whoami = await send("GET", "/whoami", await session(person.email, NEW));
    expect(await whoami.json()).toMatchObject({ id: person.id, roles: ["manager"], departments: ["sales"], isAdmin: false });
  });

  it("says whose account an open link is for, and nothing more about any other", async () => {
    const ask = async (token: unknown) => {
      const response = await send("POST", "/auth/reset/check", undefined, { token });
      expect(response.headers.get("cache-control")).toBe("no-store");
      return response.json();
    };
    const replaced = await resetLink();
    const token = await resetLink();
    expect(await ask(token)).toEqual({ open: true, email: person.email });
    await accept(token);
    const expired = await resetLink();
    await db.prepare(`UPDATE password_resets SET expires_at = ? WHERE user_id = ?`).bind(Date.now() - 1, person.id).run();
    for (const dead of [replaced, token, expired, "0".repeat(64), "nope", undefined]) {
      expect(await ask(dead), String(dead)).toEqual({ open: false });
    }
  });

  it("is in Activity once, about the person and naming whose link it was, with no token and no address", async () => {
    const said = async (id: string) =>
      ((await (await send("GET", `/admin/changes?kind=people&person=${id}`, cookies["member-jordan"])).json()) as AdminChangesResponse).changes.map(adminChangeSentence);
    const used = () => count(`SELECT COUNT(*) AS n FROM admin_audit WHERE action = 'person.reset_used' AND target_id = ?`, person.id);
    const { name } = (await one<{ name: string }>(`SELECT name FROM auth_users WHERE id = ?`, person.id))!;
    const token = await resetLink();
    // Opening it, a weak password and a made-up link use nothing.
    await isOpen(token);
    await accept(token, "short");
    await accept("0".repeat(64));
    expect(await used()).toBe(0);

    await Promise.all([accept(token), accept(token)]);
    await accept(token);
    expect(await used()).toBe(1);
    expect(await said(person.id)).toEqual([
      `A password reset link for ${name} was used. Jordan Ellis made it.`,
      `Jordan Ellis made a password reset link for ${name}`,
    ]);
    const row = await one<Record<string, unknown>>(`SELECT * FROM admin_audit WHERE action = 'person.reset_used' AND target_id = ?`, person.id);
    expect(row).toEqual({
      id: expect.any(String),
      admin_principal_id: "member-jordan",
      action: "person.reset_used",
      target_type: "person",
      target_id: person.id,
      before_json: "null",
      after_json: "null",
      request_id: expect.any(String),
      created_at: expect.any(Number),
    });
    expect(JSON.stringify(row)).not.toContain(await sha256Hex(token));
  });

  it("names the operator script when the link was its own", async () => {
    await db.prepare(`INSERT INTO roles (principal_id, role) VALUES (?, 'admin')`).bind(person.id).run();
    const link = await createAdminResetLink(db, { email: person.email, requestId: "r-script" });
    expect((await accept(link!.url.split("/").pop())).status).toBe(200);
    expect(await one(`SELECT admin_principal_id AS maker FROM admin_audit WHERE action = 'person.reset_used' AND target_id = ?`, person.id)).toEqual({ maker: "operator-script" });
    const { changes } = (await (await send("GET", `/admin/changes?person=${person.id}`, cookies["member-jordan"])).json()) as AdminChangesResponse;
    expect(adminChangeSentence(changes[0])).toMatch(/^A password reset link for .+ was used\. Operator script made it\.$/);
  });

  it("works once, also when two uses arrive together", async () => {
    const token = await resetLink();
    const both = await Promise.all([accept(token, "the first password"), accept(token, "the second password")]);
    expect(both.map((response) => response.status).sort()).toEqual([200, 400]);
    const winner = both[0].status === 200 ? "the first password" : "the second password";
    expect((await signIn(person.email, winner)).status).toBe(200);
    expect((await accept(token, "a third long password")).status).toBe(400);
    expect((await signIn(person.email, winner)).status).toBe(200);
  });

  it("answers used, expired, unknown and malformed links the same, and writes nothing for a miss", async () => {
    const used = await resetLink();
    await accept(used);
    const expired = await resetLink();
    await db.prepare(`UPDATE password_resets SET expires_at = ? WHERE user_id = ?`).bind(Date.now() - 1, person.id).run();
    const hash = await one(`SELECT password_hash FROM auth_users WHERE id = ?`, person.id);
    const answers = new Set<string>();
    for (const token of [used, expired, "0".repeat(64), "nope", 5, undefined]) {
      const response = await accept(token, "one more long password");
      expect(response.status, String(token)).toBe(400);
      answers.add(JSON.stringify({ ...((await response.json()) as object), requestId: undefined }));
      expect(await isOpen(token), String(token)).toBe(false);
    }
    expect([...answers]).toEqual([JSON.stringify({ code: "VALIDATION_FAILED", message: "This reset link is no longer valid.", retryable: false })]);
    expect(await one(`SELECT password_hash FROM auth_users WHERE id = ?`, person.id)).toEqual(hash);
  });

  it("a weak password doesn't use up the link, and says the same with a bad one", async () => {
    const token = await resetLink();
    const [good, bad] = [await accept(token, "short"), await accept("0".repeat(64), "short")];
    expect([good.status, bad.status]).toEqual([400, 400]);
    const message = async (response: Response) => ((await response.json()) as { message: string }).message;
    expect(await message(good)).toBe(await message(bad));
    expect((await accept(token)).status).toBe(200);
  });

  it("an invite's token doesn't reset anything, and a reset token doesn't make an account", async () => {
    const invite = await send("POST", "/admin/invites", cookies["member-jordan"], { email: `invited${made}@brightwell.example`, role: "standard", department: "sales" });
    const inviteToken = ((await invite.json()) as { url: string }).url.split("/").pop();
    const token = await resetLink();
    expect((await accept(inviteToken)).status).toBe(400);
    expect((await send("POST", "/auth/invite/accept", undefined, { token, name: "X", password: NEW })).status).toBe(400);
  });
});

describe("a reset link and People changes", () => {
  it("is dead once the person is removed, and stays dead when they're let back in", async () => {
    const token = await resetLink();
    expect((await send("POST", `/admin/people/${person.id}/remove`, cookies["member-jordan"], {})).status).toBe(200);
    expect(await isOpen(token)).toBe(false);
    expect((await accept(token)).status).toBe(400);
    expect(await one(`SELECT disabled_at IS NOT NULL AS removed FROM auth_users WHERE id = ?`, person.id)).toEqual({ removed: 1 });
    expect((await send("POST", `/admin/people/${person.id}/reenable`, cookies["member-jordan"], {})).status).toBe(200);
    expect(await isOpen(token)).toBe(false);
  });

  it("is refused for someone removed any other way while it was open", async () => {
    const token = await resetLink();
    await db.prepare(`UPDATE auth_users SET disabled_at = 1 WHERE id = ?`).bind(person.id).run();
    expect(await isOpen(token)).toBe(false);
    expect((await accept(token)).status).toBe(400);
  });

  it.each([
    ["demoted", "PUT", "role", { role: "member" }],
    ["removed", "POST", "remove", {}],
  ])("dies when the admin who made it is %s", async (_case, method, path, body) => {
    const email = `helper${made}@brightwell.example`;
    const helper = await seedPasswordUser(email, OLD);
    await db.prepare(`INSERT INTO roles (principal_id, role) VALUES (?, 'admin')`).bind(helper).run();
    const token = await resetLink(person.id, await session(email));
    expect(await isOpen(token)).toBe(true);
    expect((await send(method, `/admin/people/${helper}/${path}`, cookies["member-jordan"], body)).status).toBe(200);
    expect(await isOpen(token)).toBe(false);
  });
});
