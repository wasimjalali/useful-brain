import { createScheduledController } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { adminChangeSentence } from "../../../src/lib/admin-change-sentence";
import type { AdminChangesResponse } from "../../../src/lib/contracts/admin-changes";
import { acceptInvite, createInvite, ENDED_INVITES_PER_RUN, pruneEndedInvites, renewInvite, revokeInvite } from "../../../src/lib/store/invites";
import { removePerson } from "../../../src/lib/store/people";
import worker from "../src";
import { call, personaCookies } from "./admin-helpers";
import { seedSessionUser, type PersonaId } from "./seed";

const db = env.OPERATIONS_DB;
const sessionEnv = { ...env, IDENTITY_MODE: "session", LOOPBACK_RUNTIME: "false", LOOPBACK_SUBJECT: "" } as typeof env;
const DAY = 24 * 60 * 60 * 1000;
/** When every invite here is made. It expires on day 7, so an unused one goes on day 37. */
const START = Date.now() - 38 * DAY;
const at = (day: number) => START + day * DAY;
const EMAIL = "quillon@brightwell.example";
let cookies: Record<PersonaId, string>;

async function invite(email = EMAIL, day = 0, createdBy = "member-jordan") {
  const { url } = await createInvite(db, { email, role: "standard", department: "sales", createdBy, requestId: "r" }, at(day));
  const row = await db.prepare(`SELECT id FROM invites WHERE email = ? AND accepted_at IS NULL`).bind(email).first<{ id: string }>();
  return { id: row!.id, token: url.split("/").pop()! };
}
const by = (day: number) => ({ actorId: "member-jordan", requestId: "r", now: at(day) });
const accept = (token: string, day: number) => acceptInvite(db, { token, name: "Quillon", password: "a long enough password" }, at(day));
/** Rows that hold the address, in the invites and in the log. */
async function held(email = EMAIL) {
  const row = await db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM invites WHERE email = ?1) AS invites,
              (SELECT COUNT(*) FROM admin_audit WHERE before_json LIKE '%' || ?1 || '%' OR after_json LIKE '%' || ?1 || '%') AS log`,
    )
    .bind(email)
    .first<{ invites: number; log: number }>();
  return [row!.invites, row!.log];
}
const prune = (day: number) => pruneEndedInvites(db, at(day));

beforeAll(async () => {
  cookies = await personaCookies();
});

beforeEach(async () => {
  await db.batch([
    db.prepare(`DELETE FROM invites`),
    db.prepare(`DELETE FROM admin_audit`),
    db.prepare(`UPDATE auth_users SET email = id || '@gone.example' WHERE email = ?`).bind(EMAIL),
    db.prepare(`UPDATE principals SET subject = id || '@gone.example' WHERE subject = ?`).bind(EMAIL),
  ]);
});

describe("an invite nobody used", () => {
  it("goes 30 days after it expired, and its address with it, while the log keeps its line", async () => {
    await invite();
    await prune(36.9);
    expect(await held()).toEqual([1, 1]);
    // Day 38 is today: the scheduled job itself.
    await worker.scheduled(createScheduledController(), sessionEnv);
    expect(await held()).toEqual([0, 0]);
    const { changes } = (await (await call("/admin/changes?kind=people", cookies["member-jordan"])).json()) as AdminChangesResponse;
    expect(changes.map(adminChangeSentence)).toEqual(["Jordan Ellis invited someone as Standard in Sales"]);
    // Again changes nothing, and the address can be invited anew.
    await prune(38);
    expect(await held()).toEqual([0, 0]);
    await invite(EMAIL, 38);
    expect(await held()).toEqual([1, 1]);
  });

  it("leaves both lines of a revoked one without the address 30 days after the revoke", async () => {
    const { id } = await invite();
    await revokeInvite(db, id, by(1));
    await prune(30.9);
    expect(await held()).toEqual([0, 2]);
    await prune(31);
    expect(await held()).toEqual([0, 0]);
    const { results } = await db.prepare(`SELECT action, after_json FROM admin_audit ORDER BY created_at`).all<{ action: string; after_json: string }>();
    expect(results.map(({ action }) => action)).toEqual(["invite.create", "invite.revoke"]);
    expect(JSON.parse(results[0].after_json)).toEqual({ role: "standard", department: "sales", expiresAt: at(7) });
  });

  it("counts from the end of the last invite to the address, not of an earlier one", async () => {
    await revokeInvite(db, (await invite()).id, by(1));
    await revokeInvite(db, (await invite(EMAIL, 30)).id, by(31));
    await prune(40);
    expect(await held()).toEqual([0, 4]);
    await prune(61);
    expect(await held()).toEqual([0, 0]);
  });

  it("counts from the newest link's expiry when it was renewed", async () => {
    const { id } = await invite();
    await renewInvite(db, id, by(6));
    await prune(42.9);
    expect(await held()).toEqual([1, 2]);
    await prune(43);
    expect(await held()).toEqual([0, 0]);
  });

  it("goes too when it closed because the admin who sent it was removed", async () => {
    await seedSessionUser({ id: "helper", email: "helper@brightwell.example", name: "Helper", roles: ["admin"], departments: [] });
    await invite(EMAIL, 0, "helper");
    await removePerson(db, "helper", by(1));
    expect((await held())[0]).toBe(0);
    await prune(36.9);
    expect((await held())[1]).toBe(1);
    await prune(37);
    expect(await held()).toEqual([0, 0]);
  });
});

describe("an address that stays", () => {
  it.each([
    ["an accepted invite's", async () => void (await accept((await invite()).token, 1))],
    ["one that joined with a renewed link", async () => {
      const renewed = await renewInvite(db, (await invite()).id, by(1));
      if (renewed.status !== "changed") throw new Error("not renewed");
      await accept(renewed.invite.url.split("/").pop()!, 2);
    }],
    ["one that joined after an earlier invite was revoked", async () => {
      await revokeInvite(db, (await invite()).id, by(1));
      await accept((await invite(EMAIL, 2)).token, 3);
    }],
    ["one with a newer invite still open", async () => {
      await revokeInvite(db, (await invite()).id, by(1));
      await invite(EMAIL, 199);
    }],
  ])("%s", async (_which, setUp) => {
    await setUp();
    const before = await held();
    expect(before[0]).toBe(1);
    await prune(200);
    expect(await held()).toEqual(before);
  });

  it("one with an open invite, even when the log only knows of one that ended long ago", async () => {
    await invite();
    await db.prepare(`UPDATE invites SET expires_at = ?`).bind(at(201)).run();
    await prune(200);
    expect(await held()).toEqual([1, 1]);
  });

  it("one whose account never came from an invite", async () => {
    await revokeInvite(db, (await invite()).id, by(1));
    await seedSessionUser({ id: "seeded", email: EMAIL, name: "Quillon", roles: ["standard"], departments: [] });
    await prune(200);
    expect(await held()).toEqual([0, 2]);
  });
});

it("takes a bounded number of addresses out of the log a run", async () => {
  await db
    .prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
       INSERT INTO admin_audit SELECT 'aa-' || i, 'member-jordan', 'invite.revoke', 'invite', 'i' || i, json_object('email', 'gone' || i || '@brightwell.example'), 'null', 'r', ? FROM n`,
    )
    .bind(ENDED_INVITES_PER_RUN + 1, START)
    .run();
  const left = async () => (await db.prepare(`SELECT COUNT(*) AS n FROM admin_audit WHERE before_json LIKE '%@%'`).first<{ n: number }>())!.n;
  await prune(38);
  expect(await left()).toBe(1);
  await prune(38);
  expect(await left()).toBe(0);
});

it("works through a backlog in bounded runs", async () => {
  const many = ENDED_INVITES_PER_RUN + 1;
  await db.batch([
    db
      .prepare(
        `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?1)
         INSERT INTO invites SELECT 'i' || i, 'many' || i || '@brightwell.example', 'standard', 'sales', 'h' || i, ?2, NULL, 'member-jordan', ?2 FROM n`,
      )
      .bind(many, START),
    db.prepare(
      `INSERT INTO admin_audit SELECT 'aa-' || id, 'member-jordan', 'invite.create', 'invite', id, 'null', json_object('email', email, 'expiresAt', expires_at), 'r', created_at FROM invites`,
    ),
  ]);
  const left = async () => [
    (await db.prepare(`SELECT COUNT(*) AS n FROM invites`).first<{ n: number }>())!.n,
    (await db.prepare(`SELECT COUNT(*) AS n FROM admin_audit WHERE after_json LIKE '%@%'`).first<{ n: number }>())!.n,
  ];
  await prune(38);
  expect(await left()).toEqual([1, 1]);
  await prune(38);
  expect(await left()).toEqual([0, 0]);
});
