import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";

import worker from "../src";
import { countReadableDocuments } from "../../../src/lib/acl/access";
import {
  PEOPLE_PAGE_SIZE,
  PEOPLE_QUERY_MAX,
  type GroupsResponse,
  type OpenInvitesResponse,
  type PeopleCountResponse,
  type PeopleResponse,
  type PersonView,
} from "../../../src/lib/contracts/people";
import type { LibraryResponse } from "../../../src/lib/contracts/library";
import { DEMO_READ_ONLY_MESSAGE } from "../../../src/lib/demo/demo-mode";
import { listPeople, removePerson, setPersonRole } from "../../../src/lib/store/people";
import { CORPUS_DOCUMENT_IDS, EXPECTED_READABLE, seedCorpus, seedPersonas, seedPrincipals, seedSessionUser, type PersonaId } from "./seed";

const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;
const sessionEnv = { ...env, IDENTITY_MODE: "session", LOOPBACK_RUNTIME: "false", LOOPBACK_SUBJECT: "" } as typeof env;
const demoEnv = { ...sessionEnv, DEMO_MODE: "true" } as typeof env;

async function send(
  method: string,
  path: string,
  cookie?: string,
  json?: unknown,
  workerEnv: typeof env = sessionEnv,
): Promise<Response> {
  const ctx = createExecutionContext();
  const body = json === undefined ? undefined : JSON.stringify(json);
  const response = await worker.fetch(
    new IncomingRequest(`https://brain.internal${path}`, {
      method,
      headers: { ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body,
    }),
    workerEnv,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

const get = (path: string, cookie?: string) => send("GET", path, cookie);

/** Audit rows the request wrote, found by the request id Brain echoes. */
async function auditRows(response: Response): Promise<Array<{ action: string; target_id: string; admin_principal_id: string; before_json: string; after_json: string }>> {
  const requestId = response.headers.get("x-request-id");
  expect(requestId).toBeTruthy();
  const rows = await env.OPERATIONS_DB.prepare(
    `SELECT action, target_id, admin_principal_id, before_json, after_json FROM admin_audit WHERE request_id = ?`,
  )
    .bind(requestId)
    .all<{ action: string; target_id: string; admin_principal_id: string; before_json: string; after_json: string }>();
  return rows.results;
}

async function auditCount(): Promise<number> {
  const row = await env.OPERATIONS_DB.prepare(`SELECT COUNT(*) AS n FROM admin_audit`).first<{ n: number }>();
  return Number(row?.n ?? 0);
}

async function person(id: string): Promise<PersonView> {
  for (let offset = 0; ; offset += PEOPLE_PAGE_SIZE) {
    const body = (await (await get(`/admin/people?offset=${offset}`, cookies["member-jordan"])).json()) as PeopleResponse;
    const found = body.people.find((p) => p.id === id);
    if (found) return found;
    expect(body.people.length, `${id} is in no page`).toBe(PEOPLE_PAGE_SIZE);
  }
}

async function whoami(cookie: string): Promise<Response> {
  return get("/whoami", cookie);
}

let fresh = 0;
/** A new member with a live session, so each test owns its own person. */
async function newMember(roles = ["standard"], departments = ["engineering"]): Promise<{ id: string; cookie: string }> {
  fresh += 1;
  const id = `pa-${fresh}`;
  const cookie = await seedSessionUser({ id, email: `pa${fresh}@brightwell.example`, name: `Pat Admin ${fresh}`, roles, departments });
  return { id, cookie };
}

/** Issues an invite as Jordan and accepts it, so the account has a real password. */
async function invitedAccount(email: string, password = "correct horse battery"): Promise<{ id: string; cookie: string }> {
  const issued = await send("POST", "/admin/invites", cookies["member-jordan"], { email, role: "standard", department: "sales" });
  expect(issued.status).toBe(201);
  const token = ((await issued.json()) as { url: string }).url.split("/").pop()!;
  const accepted = await send("POST", "/auth/invite/accept", undefined, { token, name: "Invited Person", password });
  expect(accepted.status).toBe(201);
  const body = (await accepted.json()) as { user: { id: string }; sessionToken: string };
  return { id: body.user.id, cookie: `usefulbrain.session=${body.sessionToken}` };
}

/** How many of `EXPECTED_READABLE` are the persona's own private documents. */
const PRIVATE_DOCUMENTS: Record<PersonaId, number> = { "member-maya": 1, "member-priya": 0, "member-jordan": 0 };

let cookies: Record<PersonaId, string>;
let generationId: string;
beforeAll(async () => {
  await seedPrincipals();
  cookies = await seedPersonas();
  generationId = (await seedCorpus()).generationId;
});

describe("authz", () => {
  for (const path of ["/admin/people", "/admin/people/count", "/admin/groups", "/admin/invites"]) {
    it(`${path}: 401 without a session, 403 for members`, async () => {
      expect((await get(path)).status).toBe(401);
      expect((await get(path, cookies["member-maya"])).status).toBe(403);
      expect((await get(path, cookies["member-priya"])).status).toBe(403);
      expect((await get(path, cookies["member-jordan"])).status).toBe(200);
    });
  }

  it("/admin/drafts/:id/documents/:documentId: 401 without a session, 403 for members, 404 for an admin when there's no such draft", async () => {
    const path = "/admin/drafts/g-x/documents/doc-x";
    expect((await get(path)).status).toBe(401);
    expect((await get(path, cookies["member-maya"])).status).toBe(403);
    expect((await get(path, cookies["member-priya"])).status).toBe(403);
    expect((await get(path, cookies["member-jordan"])).status).toBe(404);
  });

  const WRITES: Array<[string, string, unknown]> = [
    ["POST", "/admin/invites", { email: "authz.write@brightwell.example", role: "standard", department: "sales" }],
    ["PUT", "/admin/people/member-priya/role", { role: "admin" }],
    ["PUT", "/admin/people/member-priya/access", { roles: ["director"], departments: ["finance"] }],
    ["POST", "/admin/people/member-priya/remove", {}],
    ["POST", "/admin/people/member-priya/reenable", {}],
    ["POST", "/admin/people/member-priya/reset-link", {}],
    ["DELETE", "/admin/invites/i-anything", undefined],
    ["POST", "/admin/invites/i-anything/renew", {}],
  ];
  for (const [method, path, body] of WRITES) {
    it(`${method} ${path}: 401 without a session, 403 for members, the demo refuses, nothing written`, async () => {
      const before = await auditCount();
      expect((await send(method, path, undefined, body)).status).toBe(401);
      expect((await send(method, path, cookies["member-maya"], body)).status).toBe(403);
      expect((await send(method, path, cookies["member-priya"], body)).status).toBe(403);
      const demo = await send(method, path, cookies["member-jordan"], body, demoEnv);
      expect(demo.status).toBe(403);
      expect(await demo.json()).toEqual({ code: "FORBIDDEN", message: DEMO_READ_ONLY_MESSAGE });
      expect(await auditCount()).toBe(before);
      expect((await person("member-priya")).role).toBe("member");
      expect((await person("member-priya")).removedAt).toBeNull();
    });
  }
});

describe("GET /admin/people", () => {
  it("lists roles as admin or member, with department and last active", async () => {
    const body = (await (await get("/admin/people", cookies["member-jordan"])).json()) as PeopleResponse;
    const byEmail = new Map(body.people.map((p) => [p.email, p]));
    expect(byEmail.get("jordan.ellis@brightwell.example")).toMatchObject({ name: "Jordan Ellis", role: "admin", roles: [], departments: ["operations"], removedAt: null, self: true });
    expect(byEmail.get("maya.chen@brightwell.example")).toMatchObject({ role: "member", roles: ["standard"], departments: ["engineering"], self: false });
    expect(typeof byEmail.get("maya.chen@brightwell.example")!.lastActive).toBe("number");
    // Maya's one private document is in nobody's count, so it isn't in the total either.
    expect(body.activeDocuments).toBe(CORPUS_DOCUMENT_IDS.length - 1);
  });

  it("the count route carries the same head counts and total as the list, without the list", async () => {
    const list = (await (await get("/admin/people", cookies["member-jordan"])).json()) as PeopleResponse;
    const count = (await (await get("/admin/people/count", cookies["member-jordan"])).json()) as PeopleCountResponse;
    expect(count).toEqual({ total: list.total, enabledTotal: list.enabledTotal, activeDocuments: list.activeDocuments, uploadedDocuments: CORPUS_DOCUMENT_IDS.length });
  });

  it("the count route's total includes the admin's own private document and nobody else's", async () => {
    const total = async () => ((await (await get("/admin/people/count", cookies["member-jordan"])).json()) as PeopleCountResponse).activeDocuments;
    const give = (documentId: string, scope: string, metadata: string) =>
      env.CORPUS_DB.batch(
        ["chunks", "document_catalog"].map((table) =>
          env.CORPUS_DB.prepare(`UPDATE ${table} SET access_scope = ?, metadata = ? WHERE generation_id = ? AND document_id = ?`).bind(scope, metadata, generationId, documentId),
        ),
      );
    const before = await total();
    try {
      await give("doc-public-handbook", "private", JSON.stringify({ owner_user_id: "member-priya" }));
      expect(await total()).toBe(before - 1);
      await give("doc-public-handbook", "private", JSON.stringify({ owner_user_id: "member-jordan" }));
      expect(await total()).toBe(before);
    } finally {
      await give("doc-public-handbook", "public", "{}");
    }
  });

  it("readable counts equal the whoami counts per persona, without their private documents", async () => {
    const body = (await (await get("/admin/people", cookies["member-jordan"])).json()) as PeopleResponse;
    for (const persona of ["member-maya", "member-priya", "member-jordan"] as const) {
      const whoami = (await (await get("/whoami", cookies[persona])).json()) as { readableDocumentCount: number };
      const person = body.people.find((p) => p.id === persona)!;
      expect(whoami.readableDocumentCount).toBe(EXPECTED_READABLE[persona]);
      expect(person.readableDocuments).toBe(whoami.readableDocumentCount - PRIVATE_DOCUMENTS[persona]);
    }
  });

  it("People count equals the Library list length per persona, without private ones, also for a mixed document", async () => {
    const damage = (scope: string, departments: string) =>
      env.CORPUS_DB.prepare(
        `UPDATE chunks SET access_scope = ?, allowed_departments = ?
         WHERE generation_id = ? AND document_id = 'doc-public-handbook' AND chunk_index = 1`,
      ).bind(scope, departments, generationId).run();
    const check = async () => {
      const body = (await (await get("/admin/people", cookies["member-jordan"])).json()) as PeopleResponse;
      for (const persona of ["member-maya", "member-priya", "member-jordan"] as const) {
        const library = (await (await get("/library", cookies[persona])).json()) as LibraryResponse;
        const whoami = (await (await get("/whoami", cookies[persona])).json()) as { readableDocumentCount: number };
        const count = body.people.find((p) => p.id === persona)!.readableDocuments;
        expect(count, persona).toBe(library.documents.filter(({ readers }) => readers.kind !== "private").length);
        expect(whoami.readableDocumentCount, persona).toBe(library.documents.length);
      }
    };
    await check();
    await damage("department", '["hr"]');
    try {
      await check();
    } finally {
      await damage("public", "[]");
    }
  });

  it("admin grants no read rights in the count", async () => {
    const body = (await (await get("/admin/people", cookies["member-jordan"])).json()) as PeopleResponse;
    const jordan = body.people.find((p) => p.id === "member-jordan")!;
    const direct = await countReadableDocuments(env.CORPUS_DB, generationId, { userId: "member-jordan", roles: ["admin"], departments: ["operations"] });
    expect(jordan.readableDocuments).toBe(direct);
  });

  it("every person's count equals the per-person oracle, whoever shares roles and departments", async () => {
    // Shapes repeat on purpose and one shares Maya's shape but not her private document: the two count the same, so
    // the list doesn't say that she has one.
    const shapes: Array<[string[], string[]]> = [
      [["standard"], ["engineering"]],
      [["standard"], ["engineering"]],
      [["manager"], ["support", "hr"]],
      [["admin", "standard"], ["finance"]],
      [["operator"], []],
      [["standard", "manager"], ["hr", "support"]],
      [[], []],
    ];
    for (const [roles, departments] of shapes) {
      await newMember(roles, departments);
    }
    const body = (await (await get("/admin/people", cookies["member-jordan"])).json()) as PeopleResponse;
    expect(body.people.length).toBeGreaterThan(shapes.length);
    for (const listed of body.people) {
      const row = await env.OPERATIONS_DB.prepare(
        `SELECT (SELECT json_group_array(role) FROM roles WHERE principal_id = ?) AS roles,
                (SELECT json_group_array(department) FROM departments WHERE principal_id = ?) AS departments`,
      )
        .bind(listed.id, listed.id)
        .first<{ roles: string; departments: string }>();
      const oracle = await countReadableDocuments(env.CORPUS_DB, generationId, {
        userId: "",
        roles: JSON.parse(row!.roles) as string[],
        departments: JSON.parse(row!.departments) as string[],
      });
      expect(listed.readableDocuments, listed.id).toBe(oracle);
    }
    const maya = body.people.find((p) => p.id === "member-maya")!;
    const mayaShape = body.people.find((p) => p.id !== "member-maya" && p.name.startsWith("Pat Admin") && p.departments.join() === "engineering" && p.roles.join() === "standard")!;
    expect(maya.readableDocuments).toBe(mayaShape.readableDocuments);
  });
});

describe("GET /admin/groups", () => {
  it("returns Everyone, departments and roles with counts, rules and document deltas", async () => {
    const body = (await (await get("/admin/groups", cookies["member-jordan"])).json()) as GroupsResponse;
    const group = (id: string) => body.groups.find((g) => g.id === id)!;
    expect(group("everyone")).toMatchObject({ type: "built_in", rule: "all members", addsDocuments: 2 });
    expect(group("department:engineering")).toMatchObject({ type: "department", rule: "department = engineering", addsDocuments: 1 });
    expect(group("department:support").addsDocuments).toBe(1);
    expect(group("department:legal").addsDocuments).toBe(0);
    expect(group("role:finance_manager")).toMatchObject({ type: "role", rule: "role = finance_manager", addsDocuments: 1 });
    expect(group("role:manager").addsDocuments).toBe(1);
    expect(group("department:engineering").people).toBeGreaterThanOrEqual(1);
    expect(group("everyone").people).toBeGreaterThanOrEqual(3);
  });
});

describe("GET /admin/people search and pages", () => {
  const list = async (query: string): Promise<PeopleResponse> =>
    (await (await get(`/admin/people?${query}`, cookies["member-jordan"])).json()) as PeopleResponse;

  beforeAll(async () => {
    for (let index = 0; index < PEOPLE_PAGE_SIZE + 3; index += 1) {
      await seedSessionUser({
        id: `page-${index}`,
        email: `page-${index}@paging.example`,
        name: `Paged Person ${String(index).padStart(2, "0")}`,
        roles: ["standard"],
        departments: [index === 0 ? "legal" : "operations"],
      });
    }
  });

  it("pages through every person once, in order", async () => {
    const first = await list("offset=0");
    expect(first.people).toHaveLength(PEOPLE_PAGE_SIZE);
    expect(first.matched).toBe(first.total);
    const rest: PersonView[] = [];
    for (let offset = PEOPLE_PAGE_SIZE; offset < first.total; offset += PEOPLE_PAGE_SIZE) {
      rest.push(...(await list(`offset=${offset}`)).people);
    }
    const ids = [...first.people, ...rest].map((p) => p.id);
    expect(new Set(ids).size).toBe(first.total);
    expect(ids).toHaveLength(first.total);
  });

  it.each([
    ["name", "PAGED PERSON 52", ["page-52"]],
    ["email", "page-7@paging", ["page-7"]],
    ["department", "Legal", ["page-0"]],
  ])("finds people by %s past the first page, ignoring case", async (_field, query, ids) => {
    const found = await list(new URLSearchParams({ q: query }).toString());
    expect(found.people.map((p) => p.id)).toEqual(expect.arrayContaining(ids));
    expect(found.matched).toBe(found.people.length);
    expect(found.total).toBeGreaterThan(PEOPLE_PAGE_SIZE);
  });

  it.each(["élodie", "Élodie", "elodie", "ELODIE MARTIN"])("finds accented and plain names by %j", async (query) => {
    for (const [id, name] of [
      ["accent-composed", "Élodie Martin"],
      ["accent-decomposed", "Élodie Stored Apart".normalize("NFD")],
      ["accent-plain", "Elodie Plain"],
    ] as const) {
      await seedSessionUser({ id, email: `${id}@accents.example`, name, roles: ["standard"], departments: ["sales"] });
    }
    const found = await list(new URLSearchParams({ q: query }).toString());
    const expected = query === "ELODIE MARTIN" ? ["accent-composed"] : ["accent-composed", "accent-decomposed", "accent-plain"];
    expect(found.people.map((p) => p.id).sort()).toEqual(expected);
    expect(found.matched).toBe(expected.length);
  });

  it("pages a search, counting every match", async () => {
    const first = await list("q=paged%20person");
    const second = await list(`q=paged%20person&offset=${PEOPLE_PAGE_SIZE}`);
    expect(first.people).toHaveLength(PEOPLE_PAGE_SIZE);
    expect(first.matched).toBe(PEOPLE_PAGE_SIZE + 3);
    expect(second.matched).toBe(first.matched);
    expect(new Set([...first.people, ...second.people].map((p) => p.id)).size).toBe(first.matched);
  });

  it("reads each person's own messages for last active, not everyone's", async () => {
    const db = env.OPERATIONS_DB;
    await db.batch(
      Array.from({ length: 20 }, (_, chat) => [
        db
          .prepare(`INSERT INTO conversations (id, owner_principal_id, title, created_at, updated_at) VALUES (?, ?, 'Chat', 1, 1)`)
          .bind(`reads-${chat}`, `page-${chat}`),
        ...Array.from({ length: 50 }, (_, turn) =>
          db
            .prepare(`INSERT INTO messages (id, conversation_id, role, content, status, created_at, updated_at) VALUES (?, ?, 'user', 'Hi', 'completed', 1, 1)`)
            .bind(`reads-${chat}-${turn}`, `reads-${chat}`),
        ),
      ]).flat(),
    );
    let rowsRead = 0;
    const metered = {
      prepare: (sql: string) => {
        const statement = db.prepare(sql);
        return {
          bind: (...params: unknown[]) => {
            const bound = statement.bind(...params);
            return {
              all: async () => {
                const result = await bound.all();
                rowsRead += result.meta.rows_read;
                return result;
              },
              first: () => bound.first(),
            };
          },
        };
      },
    } as unknown as Parameters<typeof listPeople>[0];
    const found = await listPeople(metered, undefined, "member-jordan", { query: "page-7@paging" });
    expect(found.people.map((p) => p.id)).toEqual(["page-7"]);
    // Over 50 people and 1,000 messages: walking every message per person reads tens of thousands of rows.
    expect(rowsRead).toBeLessThan(10_000);
  });

  it("counts the admins who can sign in, and lists only admins with role=admin", async () => {
    await seedSessionUser({ id: "zz-admin", email: "zz-admin@paging.example", name: "Zz Late Admin", roles: ["standard", "admin"], departments: ["legal"] });
    await seedSessionUser({ id: "zz-gone", email: "zz-gone@paging.example", name: "Zz Gone Admin", roles: ["standard", "admin"], departments: ["legal"] });
    await env.OPERATIONS_DB.prepare("UPDATE auth_users SET disabled_at = 1 WHERE id = 'zz-gone'").run();
    const everyone: PersonView[] = [];
    const first = await list("offset=0");
    for (let offset = 0; offset < first.total; offset += PEOPLE_PAGE_SIZE) everyone.push(...(await list(`offset=${offset}`)).people);
    const admins = everyone.filter((p) => p.role === "admin" && p.removedAt === null);
    const found = await list("role=admin");
    expect(found.people.map((p) => p.id)).toEqual(admins.map((p) => p.id));
    expect(found.people.map((p) => p.id)).toContain("zz-admin");
    // A removed admin keeps the role for a re-enable, but isn't one now.
    expect(everyone.find((p) => p.id === "zz-gone")).toMatchObject({ role: "admin" });
    expect(found.people.map((p) => p.id)).not.toContain("zz-gone");
    expect(found.matched).toBe(admins.length);
    // The totals describe the workspace, whatever the filter.
    expect(found.total).toBe(first.total);
    expect(found.adminTotal).toBe(admins.length);
    // With a search, both hold.
    expect((await list("role=admin&q=zz%20late")).people.map((p) => p.id)).toEqual(["zz-admin"]);
    expect((await list("role=admin&q=paged%20person")).matched).toBe(0);
  });

  it.each(["%", "_", "' OR 1=1 --", "\\"])("reads %j as plain text", async (query) => {
    expect((await list(new URLSearchParams({ q: query }).toString())).matched).toBe(0);
  });

  it.each(["offset=-1", "offset=1.5", "offset=abc", "role=member", "role=", `q=${"a".repeat(PEOPLE_QUERY_MAX + 1)}`])(
    "refuses %s",
    async (query) => {
      expect((await get(`/admin/people?${query}`, cookies["member-jordan"])).status).toBe(400);
    },
  );
});

describe("PUT /admin/people/:id/role", () => {
  it("makes someone an admin and back, one audit row each, and admin adds no read rights", async () => {
    const pat = await newMember();
    const readable = (await person(pat.id)).readableDocuments;
    const promote = await send("PUT", `/admin/people/${pat.id}/role`, cookies["member-jordan"], { role: "admin" });
    expect(promote.status).toBe(200);
    expect(await promote.json()).toEqual({ changed: true });
    expect(await auditRows(promote)).toEqual([
      expect.objectContaining({ action: "person.role", target_id: pat.id, admin_principal_id: "member-jordan", after_json: '{"role":"admin"}' }),
    ]);
    const promoted = await person(pat.id);
    expect(promoted).toMatchObject({ role: "admin", readableDocuments: readable });
    // Their next request sees the new role: roles are re-read on every request.
    const me = (await (await whoami(pat.cookie)).json()) as { isAdmin: boolean; readableDocumentCount: number };
    expect(me).toMatchObject({ isAdmin: true, readableDocumentCount: readable });
    expect((await get("/admin/people", pat.cookie)).status).toBe(200);

    const again = await send("PUT", `/admin/people/${pat.id}/role`, cookies["member-jordan"], { role: "admin" });
    expect(await again.json()).toEqual({ changed: false });
    expect(await auditRows(again)).toEqual([]);

    const demote = await send("PUT", `/admin/people/${pat.id}/role`, cookies["member-jordan"], { role: "member" });
    expect(await demote.json()).toEqual({ changed: true });
    expect(await auditRows(demote)).toHaveLength(1);
    expect((await get("/admin/people", pat.cookie)).status).toBe(403);
  });

  it("refuses your own role, a bad role, a removed person and an unknown person, writing nothing", async () => {
    const before = await auditCount();
    const self = await send("PUT", "/admin/people/member-jordan/role", cookies["member-jordan"], { role: "member" });
    expect(self.status).toBe(409);
    expect(await self.json()).toMatchObject({ code: "CONFLICT", reason: "self" });
    expect((await send("PUT", "/admin/people/member-maya/role", cookies["member-jordan"], { role: "owner" })).status).toBe(400);
    expect((await send("PUT", "/admin/people/nobody-here/role", cookies["member-jordan"], { role: "admin" })).status).toBe(404);
    const gone = await newMember();
    await send("POST", `/admin/people/${gone.id}/remove`, cookies["member-jordan"], {});
    const afterRemove = await auditCount();
    const removed = await send("PUT", `/admin/people/${gone.id}/role`, cookies["member-jordan"], { role: "admin" });
    expect(removed.status).toBe(409);
    expect(await removed.json()).toMatchObject({ reason: "removed" });
    expect(await auditCount()).toBe(afterRemove);
    expect(afterRemove).toBe(before + 1);
    expect((await person("member-jordan")).role).toBe("admin");
  });

  it("two admins demoting each other at once leaves exactly one admin", async () => {
    const a = await newMember(["admin", "standard"]);
    const b = await newMember(["admin", "standard"]);
    const [ab, ba] = await Promise.all([
      send("PUT", `/admin/people/${b.id}/role`, a.cookie, { role: "member" }),
      send("PUT", `/admin/people/${a.id}/role`, b.cookie, { role: "member" }),
    ]);
    expect([ab.status, ba.status].sort()).toEqual([200, 403]);
    const roles = [(await person(a.id)).role, (await person(b.id)).role];
    expect(roles.filter((role) => role === "admin")).toHaveLength(1);
    expect((await auditRows(ab)).length + (await auditRows(ba)).length).toBe(1);
    // Jordan demotes the survivor so later tests start from one admin.
    const winner = roles[0] === "admin" ? a : b;
    await send("PUT", `/admin/people/${winner.id}/role`, cookies["member-jordan"], { role: "member" });
  });

  it("two admins removing each other at once leaves exactly one enabled", async () => {
    const a = await newMember(["admin"]);
    const b = await newMember(["admin"]);
    const [ab, ba] = await Promise.all([
      send("POST", `/admin/people/${b.id}/remove`, a.cookie, {}),
      send("POST", `/admin/people/${a.id}/remove`, b.cookie, {}),
    ]);
    // The loser's session is gone (401) or its batch finds it removed (403).
    const statuses = [ab.status, ba.status].sort();
    expect(statuses[0]).toBe(200);
    expect([401, 403]).toContain(statuses[1]);
    const removed = [(await person(a.id)).removedAt, (await person(b.id)).removedAt];
    expect(removed.filter((at) => at === null)).toHaveLength(1);
  });
});

describe("the last enabled admin guard, in SQL", () => {
  // Every route already refuses changing yourself, and the acting admin must still be an
  // enabled admin, so through Brain another admin always remains. These drive the store
  // with an acting admin the guard doesn't count (a demo visitor) to prove the SQL guard
  // holds on its own.
  async function soleAdminWorld() {
    const db = env.OPERATIONS_DB;
    const actor = "demo-visitor-guard";
    await db.batch([
      db.prepare(`INSERT OR IGNORE INTO principals (id, kind, subject, created_at) VALUES (?, 'user', 'guard@demo.invalid', 1)`).bind(actor),
      db.prepare(`INSERT OR IGNORE INTO roles (principal_id, role) VALUES (?, 'admin')`).bind(actor),
    ]);
    // Everyone else who holds admin steps aside, except Jordan.
    const others = await db
      .prepare(`SELECT principal_id AS id FROM roles WHERE role = 'admin' AND principal_id NOT IN ('member-jordan', ?)`)
      .bind(actor)
      .all<{ id: string }>();
    for (const { id } of others.results) {
      await db.prepare(`DELETE FROM roles WHERE principal_id = ? AND role = 'admin'`).bind(id).run();
    }
    return { db, actor };
  }

  it("refuses to demote or remove the last enabled admin and writes no audit row", async () => {
    const { db, actor } = await soleAdminWorld();
    const before = await auditCount();
    const context = { actorId: actor, requestId: "req-guard" };
    expect(await setPersonRole(db, { personId: "member-jordan", role: "member" }, context)).toEqual({ status: "refused", reason: "last_admin" });
    expect(await removePerson(db, "member-jordan", context)).toEqual({ status: "refused", reason: "last_admin" });
    expect(await auditCount()).toBe(before);
    expect((await person("member-jordan")).role).toBe("admin");
    expect((await person("member-jordan")).removedAt).toBeNull();
    await db.prepare(`DELETE FROM roles WHERE principal_id = ?`).bind(actor).run();
  });
});

describe("PUT /admin/people/:id/access", () => {
  it("replaces read roles and departments, keeps admin, and changes whoami and the count at once", async () => {
    const pat = await newMember(["standard"], ["engineering"]);
    const before = (await (await whoami(pat.cookie)).json()) as { readableDocumentCount: number };
    const response = await send("PUT", `/admin/people/${pat.id}/access`, cookies["member-jordan"], {
      roles: ["standard", "finance_manager", "manager"],
      departments: ["support", "engineering"],
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ changed: true });
    const [row] = await auditRows(response);
    expect(row).toMatchObject({ action: "person.access", target_id: pat.id });
    expect(JSON.parse(row!.before_json)).toEqual({ roles: ["standard"], departments: ["engineering"] });
    expect(JSON.parse(row!.after_json)).toEqual({ roles: ["finance_manager", "manager", "standard"], departments: ["engineering", "support"] });

    const me = (await (await whoami(pat.cookie)).json()) as { roles: string[]; departments: string[]; readableDocumentCount: number };
    expect([...me.roles].sort()).toEqual(["finance_manager", "manager", "standard"]);
    expect([...me.departments].sort()).toEqual(["engineering", "support"]);
    const oracle = await countReadableDocuments(env.CORPUS_DB, generationId, {
      userId: pat.id,
      roles: ["standard", "finance_manager", "manager"],
      departments: ["engineering", "support"],
    });
    expect(me.readableDocumentCount).toBe(oracle);
    expect(oracle).toBeGreaterThan(before.readableDocumentCount);
    expect(await person(pat.id)).toMatchObject({
      roles: ["finance_manager", "manager", "standard"],
      departments: ["engineering", "support"],
      readableDocuments: oracle,
    });

    const same = await send("PUT", `/admin/people/${pat.id}/access`, cookies["member-jordan"], {
      roles: ["manager", "finance_manager", "standard"],
      departments: ["engineering", "support"],
    });
    expect(await same.json()).toEqual({ changed: false });
    expect(await auditRows(same)).toEqual([]);
  });

  it("leaves an admin's admin role alone", async () => {
    const pat = await newMember(["admin", "standard"], ["sales"]);
    await send("PUT", `/admin/people/${pat.id}/access`, cookies["member-jordan"], { roles: ["director"], departments: [] });
    expect(await person(pat.id)).toMatchObject({ role: "admin", roles: ["director"], departments: [] });
    await send("PUT", `/admin/people/${pat.id}/role`, cookies["member-jordan"], { role: "member" });
  });

  it("keeps roles that aren't read roles, like operator, through an access edit", async () => {
    const pat = await newMember(["operator", "standard"], ["sales"]);
    expect((await person(pat.id))?.roles).toEqual(["standard"]);
    const response = await send("PUT", `/admin/people/${pat.id}/access`, cookies["member-jordan"], {
      roles: ["director"],
      departments: ["finance"],
    });
    expect(response.status).toBe(200);
    const stored = await env.OPERATIONS_DB.prepare("SELECT role FROM roles WHERE principal_id = ? ORDER BY role")
      .bind(pat.id)
      .all<{ role: string }>();
    expect(stored.results.map((row) => row.role)).toEqual(["director", "operator"]);
  });

  it("refuses admin, unknown names and a removed person, writing nothing", async () => {
    const pat = await newMember();
    const before = await auditCount();
    for (const body of [
      { roles: ["admin"], departments: [] },
      { roles: ["operator"], departments: [] },
      { roles: [], departments: ["marketing"] },
      { roles: "standard", departments: [] },
      { roles: [] },
    ]) {
      expect((await send("PUT", `/admin/people/${pat.id}/access`, cookies["member-jordan"], body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(await auditCount()).toBe(before);
    await send("POST", `/admin/people/${pat.id}/remove`, cookies["member-jordan"], {});
    const removed = await send("PUT", `/admin/people/${pat.id}/access`, cookies["member-jordan"], { roles: ["director"], departments: [] });
    expect(removed.status).toBe(409);
    expect(await removed.json()).toMatchObject({ reason: "removed" });
    expect(await person(pat.id)).toMatchObject({ roles: ["standard"], departments: ["engineering"] });
  });
});

describe("remove and re-enable", () => {
  it("ends live sessions at once, refuses sign-in like an unknown account, and re-enabling restores access", async () => {
    const email = "remove.me@brightwell.example";
    const account = await invitedAccount(email);
    await send("PUT", `/admin/people/${account.id}/access`, cookies["member-jordan"], { roles: ["standard", "director"], departments: ["sales", "hr"] });
    expect((await whoami(account.cookie)).status).toBe(200);
    const counts = async () => {
      const body = (await (await get("/admin/people", cookies["member-jordan"])).json()) as PeopleResponse;
      return { total: body.total, enabledTotal: body.enabledTotal };
    };
    const before = await counts();

    const removed = await send("POST", `/admin/people/${account.id}/remove`, cookies["member-jordan"], {});
    expect(removed.status).toBe(200);
    expect(await removed.json()).toEqual({ changed: true });
    expect(await auditRows(removed)).toEqual([expect.objectContaining({ action: "person.remove", target_id: account.id })]);
    expect((await whoami(account.cookie)).status).toBe(401);
    const sessions = await env.OPERATIONS_DB.prepare(`SELECT COUNT(*) AS n FROM auth_sessions WHERE user_id = ?`).bind(account.id).first<{ n: number }>();
    expect(sessions?.n).toBe(0);

    const login = await send("POST", "/auth/login", undefined, { email, password: "correct horse battery" });
    const unknown = await send("POST", "/auth/login", undefined, { email: "never.existed@brightwell.example", password: "correct horse battery" });
    expect(login.status).toBe(unknown.status);
    const strip = (body: Record<string, unknown>) => ({ ...body, requestId: undefined });
    expect(strip(await login.json())).toEqual(strip(await unknown.json()));

    const listed = await person(account.id);
    expect(listed.removedAt).toEqual(expect.any(Number));
    // The list (and its total) keeps a removed person; the enabled count, which "All N people" uses, drops them.
    expect(await counts()).toEqual({ total: before.total, enabledTotal: before.enabledTotal - 1 });
    expect(listed).toMatchObject({ roles: ["director", "standard"], departments: ["hr", "sales"] });
    expect((await send("POST", `/admin/people/${account.id}/remove`, cookies["member-jordan"], {})).status).toBe(200);

    const reenabled = await send("POST", `/admin/people/${account.id}/reenable`, cookies["member-jordan"], {});
    expect(await reenabled.json()).toEqual({ changed: true });
    expect(await auditRows(reenabled)).toEqual([expect.objectContaining({ action: "person.reenable", target_id: account.id })]);
    const back = await send("POST", "/auth/login", undefined, { email, password: "correct horse battery" });
    expect(back.status).toBe(200);
    const token = ((await back.json()) as { sessionToken: string }).sessionToken;
    const me = (await (await whoami(`usefulbrain.session=${token}`)).json()) as { roles: string[]; departments: string[] };
    expect([...me.roles].sort()).toEqual(["director", "standard"]);
    expect([...me.departments].sort()).toEqual(["hr", "sales"]);

    const notRemoved = await send("POST", `/admin/people/${account.id}/reenable`, cookies["member-jordan"], {});
    expect(notRemoved.status).toBe(409);
    expect(await notRemoved.json()).toMatchObject({ reason: "not_removed" });
  });

  it("refuses removing yourself", async () => {
    const response = await send("POST", "/admin/people/member-jordan/remove", cookies["member-jordan"], {});
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ reason: "self" });
    expect(await auditRows(response)).toEqual([]);
    expect((await whoami(cookies["member-jordan"])).status).toBe(200);
  });

  it("leaves removed people out of group counts", async () => {
    const groupPeople = async () => {
      const body = (await (await get("/admin/groups", cookies["member-jordan"])).json()) as GroupsResponse;
      return body.groups.find((group) => group.id === "department:legal")!.people;
    };
    const pat = await newMember(["standard"], ["legal"]);
    const before = await groupPeople();
    await send("POST", `/admin/people/${pat.id}/remove`, cookies["member-jordan"], {});
    expect(await groupPeople()).toBe(before - 1);
  });
});

describe("open invites", () => {
  async function issue(email: string, role = "manager", department = "finance", cookie = cookies["member-jordan"]) {
    const response = await send("POST", "/admin/invites", cookie, { email, role, department });
    expect(response.status).toBe(201);
    const body = (await response.json()) as { url: string };
    return { response, token: body.url.split("/").pop()! };
  }
  const accept = (token: string) =>
    send("POST", "/auth/invite/accept", undefined, { token, name: "Invited Person", password: "correct horse battery" });
  async function openInvite(email: string) {
    const body = (await (await get("/admin/invites", cookies["member-jordan"])).json()) as OpenInvitesResponse;
    return body.invites.find((invite) => invite.email === email);
  }

  it("lists open invites with role, department, expiry and who sent them; creating one writes one audit row", async () => {
    const { response } = await issue("listed@brightwell.example", "director", "legal");
    expect(await auditRows(response)).toEqual([expect.objectContaining({ action: "invite.create", admin_principal_id: "member-jordan" })]);
    expect(await openInvite("listed@brightwell.example")).toMatchObject({
      role: "director",
      department: "legal",
      createdBy: "Jordan Ellis",
      expiresAt: expect.any(Number),
    });
  });

  it("a revoked invite can't be accepted and leaves the list", async () => {
    const { token } = await issue("revoked@brightwell.example");
    const invite = (await openInvite("revoked@brightwell.example"))!;
    const revoke = await send("DELETE", `/admin/invites/${invite.id}`, cookies["member-jordan"]);
    expect(revoke.status).toBe(200);
    expect(await auditRows(revoke)).toEqual([expect.objectContaining({ action: "invite.revoke", target_id: invite.id })]);
    expect(await openInvite("revoked@brightwell.example")).toBeUndefined();
    const accept = await send("POST", "/auth/invite/accept", undefined, { token, name: "Too Late", password: "correct horse battery" });
    expect(accept.status).toBe(400);
    expect((await send("DELETE", `/admin/invites/${invite.id}`, cookies["member-jordan"])).status).toBe(404);
    // The email is free again for a fresh invite.
    await issue("revoked@brightwell.example");
  });

  it("an accepted invite can't be revoked", async () => {
    const { token } = await issue("accepted.first@brightwell.example");
    const id = (await openInvite("accepted.first@brightwell.example"))!.id;
    expect((await send("POST", "/auth/invite/accept", undefined, { token, name: "First", password: "correct horse battery" })).status).toBe(201);
    const revoke = await send("DELETE", `/admin/invites/${id}`, cookies["member-jordan"]);
    expect(revoke.status).toBe(409);
    expect(await revoke.json()).toMatchObject({ reason: "invite_closed" });
    expect(await auditRows(revoke)).toEqual([]);
  });

  for (const [change, method, action, body] of [
    ["removing a person", "POST", "remove", {}],
    ["making an admin a member", "PUT", "role", { role: "member" }],
  ] as const) {
    it(`${change} closes the open invites they sent, and only those`, async () => {
      const sender = await newMember(["admin", "standard"]);
      const theirs = `${action}.open@brightwell.example`;
      const joined = `${action}.joined@brightwell.example`;
      const others = `${action}.others@brightwell.example`;
      const open = await issue(theirs, "manager", "finance", sender.cookie);
      const used = await issue(joined, "manager", "finance", sender.cookie);
      expect((await accept(used.token)).status).toBe(201);
      const other = await issue(others);

      const changed = await send(method, `/admin/people/${sender.id}/${action}`, cookies["member-jordan"], body);
      expect(await changed.json()).toEqual({ changed: true });

      expect((await accept(open.token)).status).toBe(400);
      expect(await openInvite(theirs)).toBeUndefined();
      const kept = await env.OPERATIONS_DB.prepare(`SELECT accepted_at FROM invites WHERE email = ?`).bind(joined).first<{ accepted_at: number | null }>();
      expect(kept?.accepted_at).toEqual(expect.any(Number));
      expect((await accept(other.token)).status).toBe(201);
      // The email is free again for a fresh invite.
      expect((await accept((await issue(theirs)).token)).status).toBe(201);
    });
  }

  it("a refused removal or role change leaves the sender's invites open", async () => {
    const { token } = await issue("refused.change@brightwell.example");
    // An actor who isn't an admin: the guard refuses, so nothing in the batch may be written.
    const context = { actorId: "member-maya", requestId: "req-refused-change" };
    expect(await removePerson(env.OPERATIONS_DB, "member-jordan", context)).toEqual({ status: "forbidden" });
    expect(await setPersonRole(env.OPERATIONS_DB, { personId: "member-jordan", role: "member" }, context)).toEqual({ status: "forbidden" });
    expect((await accept(token)).status).toBe(201);
  });

  it("a new link replaces the old one, which stops working", async () => {
    const { token: oldToken } = await issue("renewed@brightwell.example", "sales_manager", "sales");
    const id = (await openInvite("renewed@brightwell.example"))!.id;
    const renew = await send("POST", `/admin/invites/${id}/renew`, cookies["member-jordan"], {});
    expect(renew.status).toBe(201);
    expect(await auditRows(renew)).toEqual([expect.objectContaining({ action: "invite.renew", target_id: id })]);
    const fresh = ((await renew.json()) as { url: string }).url.split("/").pop()!;
    expect(fresh).not.toBe(oldToken);
    expect(await openInvite("renewed@brightwell.example")).toMatchObject({ role: "sales_manager", department: "sales" });
    expect((await send("POST", "/auth/invite/accept", undefined, { token: oldToken, name: "Old", password: "correct horse battery" })).status).toBe(400);
    expect((await send("POST", "/auth/invite/accept", undefined, { token: fresh, name: "New", password: "correct horse battery" })).status).toBe(201);
  });
});
