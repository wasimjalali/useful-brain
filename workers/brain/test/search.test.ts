import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";

import { canAccessChunk, type Principal } from "../../../src/lib/acl/access";
import type { SearchResponse } from "../../../src/lib/contracts/library";
import { seededRandom } from "../../../src/test/seeded-random";
import worker from "../src";
import { seedCorpus, seedPersonas, seedPrincipals, seedSessionUser, type PersonaId } from "./seed";

const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;
const sessionEnv = { ...env, IDENTITY_MODE: "session", LOOPBACK_RUNTIME: "false", LOOPBACK_SUBJECT: "" };

async function call(path: string, cookie?: string): Promise<Response> {
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new IncomingRequest(`https://brain.internal${path}`, { headers: cookie ? { cookie } : {} }),
    sessionEnv,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

async function search(persona: PersonaId, q: string): Promise<SearchResponse> {
  return searchAs(cookies[persona], q);
}

async function searchAs(cookie: string, q: string): Promise<SearchResponse> {
  const response = await call(`/search?q=${encodeURIComponent(q)}`, cookie);
  expect(response.status, q).toBe(200);
  return (await response.json()) as SearchResponse;
}

let cookies: Record<PersonaId, string>;
let generationId: string;

async function seedChat(id: string, owner: string, title: string, message: string, updatedAt: number) {
  await env.OPERATIONS_DB.batch([
    env.OPERATIONS_DB.prepare(
      `INSERT INTO conversations (id, owner_principal_id, title, created_at, updated_at) VALUES (?, ?, ?, 1, ?)`,
    ).bind(id, owner, title, updatedAt),
    env.OPERATIONS_DB.prepare(
      `INSERT INTO messages (id, conversation_id, role, content, status, created_at, updated_at)
       VALUES (?, ?, 'user', ?, 'completed', 1, 1)`,
    ).bind(`${id}-m`, id, message),
  ]);
}

beforeAll(async () => {
  await seedPrincipals();
  cookies = await seedPersonas();
  generationId = (await seedCorpus()).generationId;
  await seedChat("c-maya-1", "member-maya", "Quarterly roadmap", "What is in the roadmap?", 10);
  await seedChat("c-priya-1", "member-priya", "Quarterly roadmap", "roadmap secrets of priya", 11);
  await seedChat("c-maya-pct", "member-maya", "Discounts", "We offered 100% off today", 12);
  await seedChat("c-maya-x", "member-maya", "Other", "We offered 100x speed", 13);
  for (let i = 0; i < 10; i += 1) {
    await seedChat(`c-maya-alpha-${i}`, "member-maya", `Alpha ${i}`, "alpha", 20 + i);
  }
});

describe("GET /search validation", () => {
  it("needs a session", async () => {
    expect((await call("/search?q=runbook")).status).toBe(401);
  });

  it("rejects a missing, too-short or too-long query with 400", async () => {
    for (const q of ["", " a ", "x".repeat(201)]) {
      expect((await call(`/search?q=${encodeURIComponent(q)}`, cookies["member-maya"])).status, q).toBe(400);
    }
    expect((await call("/search", cookies["member-maya"])).status).toBe(400);
  });
});

describe("document search", () => {
  it("finds a readable document by title with server-computed match ranges", async () => {
    const result = await search("member-maya", "runbook");
    const hit = result.documents.find((d) => d.id === "doc-eng-runbook")!;
    expect(hit.title).toBe("Incident Runbook");
    expect(hit.department).toBe("engineering");
    expect(hit.titleMatches).toEqual([[9, 16]]);
    expect(hit.snippet!.text).toContain("Runbook");
  });

  it("finds a document by a word that is only in its body, with the section and the marked word", async () => {
    const hit = (await search("member-maya", "manager")).documents.find((d) => d.id === "doc-public-security")!;
    expect(hit.titleMatches).toEqual([]);
    expect(hit.section).toBe("Passwords");
    expect(hit.snippet!.text).toBe("Use a password manager for every account.");
    expect(hit.snippet!.matches).toEqual([[15, 22]]);
  });

  it("matches a half-typed word as a prefix and keeps results when another word matches nothing", async () => {
    expect((await search("member-maya", "passw")).documents.map((d) => d.id)).toContain("doc-public-security");
    expect((await search("member-maya", "password qqqzzz")).documents.map((d) => d.id)).toContain("doc-public-security");
  });

  it("snips the best passage from the section a heading names", async () => {
    const hit = (await search("member-maya", "postmortem")).documents.find((d) => d.id === "doc-eng-runbook")!;
    expect(hit.section).toBe("Postmortem");
    expect(hit.snippet!.text).toContain("Incident Runbook Postmortem note 2-");
    const marked = hit.snippet!.matches.map(([start, end]) => hit.snippet!.text.slice(start, end).toLowerCase());
    expect(marked.length).toBeGreaterThan(0);
    expect(new Set(marked)).toEqual(new Set(["postmortem"]));
  });

  it("never returns another department's, a role-gated or a private document", async () => {
    expect((await search("member-priya", "runbook")).documents).toEqual([]);
    expect((await search("member-priya", "rollback")).documents).toEqual([]);
    expect((await search("member-maya", "vendor")).documents).toEqual([]);
    expect((await search("member-maya", "compensation")).documents).toEqual([]);
    expect((await search("member-jordan", "budget")).documents).toEqual([]);
    // "notes" also matches the readable handbook's body ("note"), never the private notes.
    expect((await search("member-priya", "private notes")).documents.map((d) => d.id)).not.toContain("doc-private-maya");
    expect((await search("member-jordan", "notes")).documents.map((d) => d.id)).not.toContain("doc-private-maya");
    expect((await search("member-maya", "private notes")).documents[0].id).toBe("doc-private-maya");
    expect((await search("member-jordan", "vendor")).documents.map((d) => d.id)).toEqual(["doc-ops-vendors"]);
  });

  it("never returns a snippet that carries text from an unreadable document", async () => {
    for (const q of ["runbook", "rollback", "paging", "synthetic", "escalate", "planning", "limit"]) {
      const text = JSON.stringify(await search("member-jordan", q));
      expect(text, q).not.toContain("Incident Runbook");
      expect(text, q).not.toContain("Rollback");
      expect(text, q).not.toContain("P0 tickets");
      expect(text, q).not.toContain("planning notes");
      expect(text, q).not.toContain("finance approval");
    }
  });

  it("does not list draft generation documents", async () => {
    await env.CORPUS_DB.batch([
      env.CORPUS_DB.prepare(
        `INSERT INTO corpus_generations (id, state, created_at, updated_at) VALUES ('gen-draft-s', 'draft', 1, 1)`,
      ),
      env.CORPUS_DB.prepare(
        `INSERT INTO document_catalog (document_id, generation_id, title, access_scope, chunk_count, file_name, updated_at)
         VALUES ('doc-draft-s', 'gen-draft-s', 'Zebra Draft', 'public', 1, 'z.md', 1)`,
      ),
    ]);
    expect((await search("member-maya", "zebra")).documents).toEqual([]);
  });

  it("survives FTS syntax, quotes and operators without an error or a leak", async () => {
    const hostile = [
      '"',
      'runbook" OR "x',
      "runbook OR NEAR(",
      "* ** ***",
      "title:vendor",
      "-runbook",
      "(runbook",
      "runbook AND NOT paging",
      "a OR b",
      "':;{}[]",
    ];
    for (const q of hostile) {
      const result = await search("member-priya", q.length < 2 ? `${q}${q}` : q);
      expect(result.documents.map((d) => d.id), q).not.toContain("doc-eng-runbook");
      expect(result.documents.map((d) => d.id), q).not.toContain("doc-private-maya");
    }
    expect((await search("member-maya", '"runbook"')).documents.map((d) => d.id)).toContain("doc-eng-runbook");
  });
});

describe("chat search", () => {
  it("returns only the caller's own chats", async () => {
    const maya = await search("member-maya", "roadmap");
    expect(maya.chats.map((c) => c.id)).toEqual(["c-maya-1"]);
    const priya = await search("member-priya", "roadmap");
    expect(priya.chats.map((c) => c.id)).toEqual(["c-priya-1"]);
    expect(JSON.stringify(maya)).not.toContain("priya");
    expect((await search("member-jordan", "roadmap")).chats).toEqual([]);
  });

  it("matches message text and gives a snippet with marked words and title ranges", async () => {
    const maya = await search("member-maya", "roadmap");
    expect(maya.chats[0].titleMatches).toEqual([[10, 17]]);
    expect(maya.chats[0].snippet).toEqual({ text: "What is in the roadmap?", matches: [[15, 22]] });
  });

  it("needs every word, in any order, across the title and the messages", async () => {
    expect((await search("member-maya", "what quarterly")).chats.map((c) => c.id)).toEqual(["c-maya-1"]);
    expect((await search("member-maya", "today 100")).chats.map((c) => c.id)).toEqual(["c-maya-pct"]);
    expect((await search("member-maya", "100 speed")).chats.map((c) => c.id)).toEqual(["c-maya-x"]);
    expect((await search("member-maya", "roadmap secrets")).chats).toEqual([]);
    expect((await search("member-priya", "roadmap secrets")).chats.map((c) => c.id)).toEqual(["c-priya-1"]);
  });

  it("ranks a chat with the words in its title above a newer one with them only in a message", async () => {
    await seedChat("c-maya-rank-title", "member-maya", "Holiday zrank plan", "nothing here", 30);
    await seedChat("c-maya-rank-body", "member-maya", "Untitled", "the zrank holiday", 40);
    expect((await search("member-maya", "zrank holiday")).chats.map((c) => c.id)).toEqual([
      "c-maya-rank-title",
      "c-maya-rank-body",
    ]);
  });

  it("ranks a chat whose last answer was a refusal under the others, however new or well named", async () => {
    const answer = (chat: string, id: string, type: string, at: number) =>
      env.OPERATIONS_DB.prepare(
        `INSERT INTO messages (id, conversation_id, role, content, status, answer_type, created_at, updated_at)
         VALUES (?, ?, 'assistant', 'text', 'completed', ?, ?, ?)`,
      ).bind(id, chat, type, at, at);
    await seedChat("c-maya-kite-refused", "member-maya", "Zkite rules", "zkite?", 60);
    await seedChat("c-maya-kite-answered", "member-maya", "Older", "zkite?", 50);
    await seedChat("c-maya-kite-recovered", "member-maya", "Oldest", "zkite?", 40);
    await env.OPERATIONS_DB.batch([
      answer("c-maya-kite-refused", "kite-1", "grounded", 2),
      answer("c-maya-kite-refused", "kite-2", "insufficient_evidence", 3),
      answer("c-maya-kite-answered", "kite-3", "grounded", 2),
      answer("c-maya-kite-recovered", "kite-4", "insufficient_evidence", 2),
      answer("c-maya-kite-recovered", "kite-5", "grounded", 3),
    ]);
    const { chats } = await search("member-maya", "zkite");
    expect(chats.map((c) => [c.id, c.refused ?? false])).toEqual([
      ["c-maya-kite-answered", false],
      ["c-maya-kite-recovered", false],
      ["c-maya-kite-refused", true],
    ]);
  });

  it("shows a chat's message without Markdown marks or citation numbers", async () => {
    await seedChat(
      "c-maya-md",
      "member-maya",
      "Stipend",
      "## Pay\n- The **zstipend** is `fixed` [10]. See [the policy](https://example.test/p) [1, 2].",
      70,
    );
    const { chats } = await search("member-maya", "zstipend");
    expect(chats[0].snippet!.text).toBe("Pay The zstipend is fixed. See the policy.");
    expect(chats[0].snippet!.matches).toEqual([[8, 16]]);
  });

  it("treats LIKE wildcards as plain text", async () => {
    expect((await search("member-maya", "%%")).chats).toEqual([]);
    expect((await search("member-maya", "__")).chats).toEqual([]);
  });

  it("caps chats at eight", async () => {
    const result = await search("member-maya", "alpha");
    expect(result.chats).toHaveLength(8);
  });
});

/** The inserts of one document, so a test that needs many sends them in one batch. */
function catalogDoc(
  id: string,
  title: string,
  access: { scope: string; roles?: string[] },
  readable: boolean,
  content = "text",
) {
  const statements = [
    env.CORPUS_DB.prepare(
      `INSERT INTO document_catalog (document_id, generation_id, title, access_scope, allowed_roles, chunk_count, file_name, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, 'x.md', 1)`,
    ).bind(id, generationId, title, access.scope, JSON.stringify(access.roles ?? [])),
  ];
  if (readable) {
    statements.push(
      env.CORPUS_DB.prepare(
        `INSERT INTO chunks (chunk_id, document_id, document_version_id, generation_id, heading, chunk_index, content,
           start_offset, end_offset, content_digest, vector_id, acl_group, access_scope, allowed_roles, allowed_departments, metadata, created_at)
         VALUES (?, ?, 'v', ?, 'H', 0, ?, 0, 4, 'd', ?, ?, ?, ?, '[]', '{}', 1)`,
      ).bind(`chunk-${id}`, id, generationId, content, `vec-${id}`, "a".repeat(32), access.scope, JSON.stringify(access.roles ?? [])),
      env.CORPUS_DB.prepare(
        `INSERT INTO document_bodies (document_id, generation_id, body, reconstructed) VALUES (?, ?, ?, 0)`,
      ).bind(id, generationId, `# ${title}\n\n## Section\n\nBody text.`),
    );
  }
  return statements;
}

const insertCatalogDoc = (...doc: Parameters<typeof catalogDoc>) => env.CORPUS_DB.batch(catalogDoc(...doc));
const insertCatalogDocs = (count: number, doc: (index: number) => Parameters<typeof catalogDoc>) =>
  env.CORPUS_DB.batch(Array.from({ length: count }, (_, index) => catalogDoc(...doc(index))).flat());

describe("document ranking does not depend on documents the caller cannot read", () => {
  it("keeps a member's result order when hidden documents change the term statistics", async () => {
    await insertCatalogDoc("doc-rank-1", "qalpha qalpha qbeta", { scope: "public" }, true);
    await insertCatalogDoc("doc-rank-2", "qalpha qbeta qbeta", { scope: "public" }, true);
    const order = async () => (await search("member-maya", "qalpha qbeta")).documents.map((d) => d.id);
    const baseline = await order();
    expect(baseline).toEqual(["doc-rank-1", "doc-rank-2"]);
    const nobody = { scope: "role", roles: ["nobody"] };
    await insertCatalogDocs(8, (i) => [`doc-hidden-a-${i}`, "qalpha qalpha qalpha", nobody, false]);
    expect(await order()).toEqual(baseline);
    await insertCatalogDocs(16, (i) => [`doc-hidden-b-${i}`, "qbeta qbeta qbeta", nobody, false]);
    expect(await order()).toEqual(baseline);
  });

  it("ranks before the candidate cap, so a late-alphabet exact title is not dropped", async () => {
    await insertCatalogDocs(520, (i) => [`doc-cap-${i}`, `aaa zcap ${i}`, { scope: "public" }, true]);
    await env.CORPUS_DB.prepare(
      `UPDATE document_catalog SET headings_json = '["exact"]' WHERE document_id LIKE 'doc-cap-%'`,
    ).run();
    await insertCatalogDoc("doc-cap-target", "zzz zcap exact", { scope: "public" }, true);
    const ids = (await search("member-maya", "zcap exact")).documents.map((d) => d.id);
    expect(ids[0]).toBe("doc-cap-target");
    // Every later search in this file would check these documents' ACL too.
    await env.CORPUS_DB.batch(
      ["chunks", "document_bodies", "document_catalog"].map((table) =>
        env.CORPUS_DB.prepare(`DELETE FROM ${table} WHERE document_id LIKE 'doc-cap-%'`),
      ),
    );
  });

  it("lists a catalog row with no body in neither search nor the document route", async () => {
    await insertCatalogDoc("doc-nobody-body", "qgamma notes", { scope: "public" }, true);
    await env.CORPUS_DB.prepare(`DELETE FROM document_bodies WHERE document_id = 'doc-nobody-body'`).run();
    expect((await search("member-maya", "qgamma")).documents).toEqual([]);
  });
});

describe("document ranking by body text", () => {
  it("shows a document snippet without Markdown marks, the match still marked", async () => {
    await insertCatalogDoc("doc-zmarks", "Allowances", { scope: "public" }, true, "## Pay\n- A **zbonus** of `50` applies [7].");
    const { snippet } = (await search("member-maya", "zbonus")).documents[0];
    expect(snippet).toEqual({ text: "Pay A zbonus of 50 applies [7].", matches: [[6, 12]] });
  });

  it("ranks a title hit above a document that has the word only in its body, however often", async () => {
    await insertCatalogDoc("doc-tb-body", "Unrelated guide", { scope: "public" }, true, "qzeta qzeta qzeta qzeta qzeta");
    await insertCatalogDoc("doc-tb-title", "Qzeta checklist", { scope: "public" }, true);
    expect((await search("member-maya", "qzeta")).documents.map((d) => d.id)).toEqual(["doc-tb-title", "doc-tb-body"]);
  });

  it("snips the opening passage of a document found only by its title", async () => {
    await insertCatalogDoc("doc-title-only", "Qomega guide", { scope: "public" }, true, "First passage of the guide.");
    const hit = (await search("member-maya", "qomega")).documents[0];
    expect(hit).toMatchObject({ id: "doc-title-only", titleMatches: [[0, 6]], section: "H" });
    expect(hit.snippet).toEqual({ text: "First passage of the guide.", matches: [] });
  });

  it("sends the whole matched passage as it was written, every match marked, with no second request", async () => {
    const filler = "Plain words that carry on for a while. ".repeat(10);
    const content = `Qsigma opens it.\n\n${filler}\n\n| Plan | Price |\n| --- | --- |\n| Qsigma | 10 |\n\nThe last line.`;
    await insertCatalogDoc("doc-whole", "Whole passage", { scope: "public" }, true, content);
    const hit = (await search("member-maya", "qsigma")).documents[0];
    expect(hit.snippet!.text).not.toContain("The last line.");
    expect(hit.passage!.text).toBe(content);
    expect(hit.passage!.matches.map(([start, end]) => content.slice(start, end))).toEqual(["Qsigma", "Qsigma"]);
  });

  it("sends no passage text of a document the asker can't read, however far into the passage it is", async () => {
    const filler = "More words here. ".repeat(20);
    await insertCatalogDoc("doc-tail-open", "Open tail", { scope: "public" }, true, `Qtau ${filler} qopentail`);
    await insertCatalogDoc("doc-tail-shut", "Shut tail", { scope: "role", roles: ["finance_manager"] }, true, `Qtau ${filler} qshuttail`);
    const maya = JSON.stringify(await search("member-maya", "qtau"));
    expect(maya).toContain("qopentail");
    expect(maya).not.toContain("qshuttail");
  });

  it("ranks a passage with more of the words above one that repeats a single word", async () => {
    await insertCatalogDoc("doc-mw-one", "First guide", { scope: "public" }, true, "qkappa qkappa qkappa qkappa");
    await insertCatalogDoc("doc-mw-both", "Second guide", { scope: "public" }, true, "qkappa then qlambda");
    expect((await search("member-maya", "qkappa qlambda")).documents.map((d) => d.id)).toEqual([
      "doc-mw-both",
      "doc-mw-one",
    ]);
  });

  it("keeps the body ranking when unreadable documents with the same words change the term statistics", async () => {
    await insertCatalogDoc("doc-bm-1", "Bm one", { scope: "public" }, true, "qmu qmu qnu filler words here");
    await insertCatalogDoc("doc-bm-2", "Bm two", { scope: "public" }, true, "qmu qnu qnu filler words here");
    const order = async () => (await search("member-maya", "qmu qnu")).documents.map((d) => d.id);
    const baseline = await order();
    expect(baseline).toHaveLength(2);
    const nobody = { scope: "role", roles: ["nobody"] };
    await insertCatalogDocs(12, (i) => [`doc-bm-hidden-${i}`, "Hidden", nobody, true, "qmu qmu qmu qmu"]);
    expect(await order()).toEqual(baseline);
    const text = JSON.stringify(await search("member-maya", "qmu qnu"));
    expect(text).not.toContain("doc-bm-hidden");
    expect(text).not.toContain("Hidden");
  });
});

describe("document search ACL property", () => {
  const DEPARTMENTS = ["engineering", "support", "finance", "operations"] as const;
  const ROLES = ["standard", "manager", "finance_manager", "admin"] as const;
  type Acl = { scope: string; roles: string[]; departments: string[]; owner: string };

  function randomAcl(random: ReturnType<typeof seededRandom>, owners: string[]): Acl {
    const scope = random.pick(["public", "department", "role", "private"] as const);
    const some = <T,>(pool: readonly T[]) => pool.filter(() => random.chance(0.35));
    return {
      scope,
      roles: scope === "role" ? some(ROLES) : [],
      departments: scope === "department" ? some(DEPARTMENTS) : [],
      owner: scope === "private" && random.chance(0.8) ? random.pick(owners) : "",
    };
  }

  const allows = (principal: Principal, acl: Acl) =>
    canAccessChunk(principal, {
      accessScope: acl.scope,
      allowedRoles: acl.roles,
      allowedDepartments: acl.departments,
      metadata: acl.owner ? { owner_user_id: acl.owner } : {},
    }).allowed;

  it("returns exactly the readable documents, and text from no other, for random grants and principals", async () => {
    for (const seed of [11, 29]) {
      const random = seededRandom(seed);
      const word = `qprop${seed}`;
      const principals: Principal[] = Array.from({ length: 5 }, (_, i) => ({
        userId: `prop-${seed}-${i}`,
        roles: ["standard", ...ROLES.filter((role) => role !== "standard" && random.chance(0.4))],
        departments: DEPARTMENTS.filter(() => random.chance(0.4)),
      }));
      const owners = principals.map((principal) => principal.userId);
      const sessions = await Promise.all(
        principals.map((principal) =>
          seedSessionUser({
            id: principal.userId,
            email: `${principal.userId}@brightwell.example`,
            name: principal.userId,
            roles: principal.roles,
            departments: principal.departments,
          }),
        ),
      );
      const docs = Array.from({ length: 10 }, (_, i) => {
        const catalog = randomAcl(random, owners);
        // Some documents carry a second chunk with other grants: a mixed document is readable only when both pass.
        const second = random.chance(0.3) ? randomAcl(random, owners) : catalog;
        return { id: `doc-prop-${seed}-${i}`, marker: `qmark${seed}x${i}`, catalog, chunks: [catalog, second] };
      });
      const statements = docs.flatMap((doc) => [
        env.CORPUS_DB.prepare(
          `INSERT INTO document_catalog (document_id, generation_id, title, access_scope, allowed_roles, allowed_departments,
             metadata, chunk_count, file_name, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 2, 'p.md', 1)`,
        ).bind(
          doc.id,
          generationId,
          `Property ${doc.id}`,
          doc.catalog.scope,
          JSON.stringify(doc.catalog.roles),
          JSON.stringify(doc.catalog.departments),
          JSON.stringify(doc.catalog.owner ? { owner_user_id: doc.catalog.owner } : {}),
        ),
        env.CORPUS_DB.prepare(
          `INSERT INTO document_bodies (document_id, generation_id, body, reconstructed) VALUES (?, ?, ?, 0)`,
        ).bind(doc.id, generationId, `${word} ${doc.marker} one\n\n${word} ${doc.marker} two`),
        ...doc.chunks.map((acl, index) =>
          env.CORPUS_DB.prepare(
            `INSERT INTO chunks (chunk_id, document_id, document_version_id, generation_id, heading, chunk_index, content,
               start_offset, end_offset, content_digest, vector_id, acl_group, access_scope, allowed_roles,
               allowed_departments, metadata, created_at)
             VALUES (?, ?, 'v', ?, 'Body', ?, ?, 0, 1, 'd', ?, ?, ?, ?, ?, ?, 1)`,
          ).bind(
            `${doc.id}-c${index}`,
            doc.id,
            generationId,
            index,
            `${word} ${doc.marker} ${index === 0 ? "one" : "two"}`,
            `vec-${doc.id}-c${index}`,
            "b".repeat(32),
            acl.scope,
            JSON.stringify(acl.roles),
            JSON.stringify(acl.departments),
            JSON.stringify(acl.owner ? { owner_user_id: acl.owner } : {}),
          ),
        ),
      ]);
      await env.CORPUS_DB.batch(statements);

      for (const [p, principal] of principals.entries()) {
        const readable = docs.filter((doc) => doc.chunks.every((acl) => allows(principal, acl)));
        const result = await searchAs(sessions[p], word);
        const ids = result.documents.map((d) => d.id);
        const label = `seed ${seed}, ${principal.userId}`;
        expect(ids.length, label).toBe(Math.min(8, readable.length));
        for (const hit of result.documents) {
          const doc = docs.find((candidate) => candidate.id === hit.id);
          expect(doc && readable.includes(doc), `${label}: ${hit.id}`).toBe(true);
          expect(hit.snippet!.text, `${label}: ${hit.id}`).toContain(doc!.marker);
          expect(hit.passage!.text, `${label}: ${hit.id}`).toContain(doc!.marker);
        }
        for (const doc of docs) {
          const found = await searchAs(sessions[p], doc.marker);
          const text = JSON.stringify(found);
          expect(text.includes(doc.marker), `${label}: ${doc.id}`).toBe(readable.includes(doc));
        }
      }
    }
  });
});
