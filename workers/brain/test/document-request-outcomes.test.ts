import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { ConversationView } from "../../../src/lib/contracts/chat";
import type { OwnRequestsResponse } from "../../../src/lib/contracts/document-requests";
import type { ShellResponse } from "../../../src/lib/contracts/shell";
import type { ToFixQuestion, ToFixResponse } from "../../../src/lib/contracts/to-fix";
import { personaCookies, seedTurn } from "./admin-helpers";
import { call, seedChatCorpus } from "./chat-helpers";
import type { PersonaId } from "./seed";

const DAY = 24 * 3_600_000;
let cookies: Record<PersonaId, string>;
let maya: string;
let priya: string;
let admin: string;

beforeAll(async () => {
  cookies = await personaCookies();
  await seedChatCorpus();
  maya = cookies["member-maya"];
  priya = cookies["member-priya"];
  admin = cookies["member-jordan"];
});

beforeEach(async () => {
  await env.OPERATIONS_DB.batch([
    env.OPERATIONS_DB.prepare(`DELETE FROM document_requests`),
    env.OPERATIONS_DB.prepare(`DELETE FROM admin_audit`),
  ]);
});

async function json<T>(path: string, cookie: string, body?: unknown): Promise<T> {
  const response = await call(path, cookie, body === undefined ? {} : { json: body });
  expect(response.status, `${path}: ${await response.clone().text()}`).toBe(200);
  return (await response.json()) as T;
}

/** The question behind each request To fix has listed, so a page loaded earlier can still try to resolve it. */
const questionOf = new Map<string, string>();
async function open() {
  const { items, draftOpen, canAct } = await json<ToFixResponse>("/admin/to-fix", admin);
  const listed = items.filter((item): item is ToFixQuestion => item.kind === "question" && item.requestIds.length > 0);
  for (const item of listed) item.requestIds.forEach((id) => questionOf.set(id, item.wordings[0]));
  return { draftOpen, canAct, groups: listed.map((item) => ({ ...item, ids: item.requestIds })) };
}
const own = async (cookie: string) => (await json<OwnRequestsResponse>("/document-requests", cookie)).requests;
const askLibrary = (cookie: string, question: string) => json("/document-requests", cookie, { question });
const askFrom = (cookie: string, messageId: string) =>
  json<{ requested: boolean; outcome?: string }>(`/messages/${messageId}/request-document`, cookie, {});
const resolve = (ids: string[], outcome = "answered") =>
  json<{ closed: boolean }>("/admin/to-fix/close", admin, {
    question: questionOf.get(ids[0]),
    requestIds: ids,
    outcome,
    through: Date.now(),
  });
const refusal = async (id: string, cookie: string) =>
  (await json<ConversationView>(`/conversations/conv-${id}`, cookie)).turns[0];
const unseenAt = async (cookie: string) => (await json<ShellResponse>("/shell", cookie)).unseenOutcomeAt;
const audits = async () =>
  (
    await env.OPERATIONS_DB.prepare(
      `SELECT admin_principal_id, action, before_json, after_json FROM admin_audit WHERE action = 'document_request.resolve' ORDER BY created_at`,
    ).all<{ admin_principal_id: string; action: string; before_json: string; after_json: string }>()
  ).results;

let seeded = 0;
/** A stored refusal, as a turn leaves it. */
async function refuse(owner: PersonaId, question: string, at = Date.now() - 1000): Promise<string> {
  seeded += 1;
  const id = `dro-${seeded}`;
  await seedTurn({ id, owner, question, at, answerType: "insufficient_evidence" });
  return id;
}

afterEach(() => {
  vi.useRealTimers();
});

describe("open requests", () => {
  it("lists chat and Library requests however old, one group per question, each in its own words", async () => {
    await askFrom(maya, await refuse("member-maya", "Can contractors take  PARENTAL leave?"));
    await env.OPERATIONS_DB.prepare(`UPDATE document_requests SET created_at = ?`).bind(Date.now() - 400 * DAY).run();
    await askLibrary(priya, "can contractors take parental leave?");
    await askLibrary(priya, "Parking in Toronto");
    // Stored before wordings were kept.
    await env.OPERATIONS_DB.prepare(
      `INSERT INTO document_requests (id, principal_id, message_id, question_normalized, created_at)
       VALUES ('dr-old', 'member-maya', NULL, 'who fixes the printer?', 5)`,
    ).run();

    const { groups, canAct } = await open();
    expect(canAct).toBe(true);
    expect(groups.map((group) => [group.wordings, group.ids.length])).toEqual([
      [["can contractors take parental leave?", "Can contractors take PARENTAL leave?"], 2],
      [["Parking in Toronto"], 1],
      [["who fixes the printer?"], 1],
    ]);
  });

  it("keeps two long questions with one opening apart, for the admin and for the asker", async () => {
    const opening = "What does the travel policy say about ".repeat(10);
    const [hotels, trains] = [await refuse("member-maya", `${opening}hotels?`), await refuse("member-maya", `${opening}trains?`)];
    await askFrom(maya, hotels);
    expect((await refusal(trains, maya)).documentRequested).toBe(false);
    await askFrom(maya, trains);

    const { groups } = await open();
    expect(groups).toHaveLength(2);
    await resolve(groups.find((group) => group.wordings[0].endsWith("hotels?"))!.ids);
    expect((await refusal(hotels, maya)).requestOutcome?.outcome).toBe("answered");
    expect(await refusal(trains, maya)).toMatchObject({ documentRequested: true });
  });

  it("shows what a follow-up was asked after, and sends its asker back to that chat", async () => {
    const at = Date.now() - 1000;
    const first = await refuse("member-maya", "And for Dublin?", at);
    await askFrom(maya, first);
    expect((await open()).groups[0].askedAfter).toEqual([]);
    expect((await own(maya))[0].followUpIn).toBeNull();
    await env.OPERATIONS_DB.batch(
      [
        ["early", "Where do we have offices?", at - 30],
        ["before", "What is the meal allowance in Denver?", at - 20],
        ["again", "and for dublin?", at - 10],
        ["respelled", "And  for DUBLIN\uff1f", at - 5],
        ["later", "Who is the CEO?", at + 10],
      ].map(([id, content, created]) =>
        env.OPERATIONS_DB.prepare(
          `INSERT INTO messages (id, conversation_id, role, content, status, created_at, updated_at)
           VALUES (?, ?, 'user', ?, 'completed', ?, ?)`,
        ).bind(`${first}-${id}`, `conv-${first}`, content, created, created),
      ),
    );
    await askFrom(priya, await refuse("member-priya", "And for Dublin?"));
    expect((await open()).groups).toMatchObject([{ wordings: ["And for Dublin?"], askedAfter: ["What is the meal allowance in Denver?"] }]);
    expect((await own(maya))[0].followUpIn).toBe(`conv-${first}`);
    expect((await own(priya))[0].followUpIn).toBeNull();
    expect((await call(`/conversations/conv-${first}`, maya, { method: "DELETE" })).status).toBe(200);
    expect((await own(maya))[0].followUpIn).toBeNull();
  });

  it("names the answer each request was made from, to its asker, until the chat is deleted", async () => {
    const id = await refuse("member-maya", "And for Dublin?");
    await askFrom(maya, id);
    expect((await own(maya))[0].messageId).toBe(id);
    await askLibrary(priya, "And for Dublin?");
    expect((await own(priya))[0].messageId).toBeNull();
    expect((await call(`/conversations/conv-${id}`, maya, { method: "DELETE" })).status).toBe(200);
    expect((await own(maya))[0].messageId).toBeNull();
  });

  it("names the one document a question was asked about, to its asker alone, also after the chat is deleted", async () => {
    const id = await refuse("member-maya", "Is there a gym?");
    await env.OPERATIONS_DB.prepare(`UPDATE messages SET scope_document_id = 'doc-public-security' WHERE id = ?`).bind(`${id}-q`).run();
    await askFrom(maya, id);
    await askFrom(priya, await refuse("member-priya", "Is there a gym?"));
    expect((await own(maya))[0].scopeDocumentId).toBe("doc-public-security");
    expect((await own(priya))[0].scopeDocumentId).toBeNull();
    expect((await call(`/conversations/conv-${id}`, maya, { method: "DELETE" })).status).toBe(200);
    expect((await own(maya))[0]).toMatchObject({ scopeDocumentId: "doc-public-security", followUpIn: null, messageId: null });

    // Asked again of every document after it was declined, then opened again: it's about them all now.
    await resolve((await open()).groups[0].ids, "declined");
    await askLibrary(maya, "Is there a gym?");
    expect((await own(maya))[0]).toMatchObject({ status: "open", scopeDocumentId: null });
  });

  it("sends the document a request was about only while its asker can read it, else that there was one", async () => {
    const scope = "doc-public-security";
    const id = await refuse("member-maya", "Who feeds the office cat?");
    await env.OPERATIONS_DB.prepare(`UPDATE messages SET scope_document_id = ? WHERE id = ?`).bind(scope, `${id}-q`).run();
    await askFrom(maya, id);
    const restrict = (access: string, departments: string) =>
      env.CORPUS_DB.prepare(`UPDATE document_catalog SET access_scope = ?, allowed_departments = ? WHERE document_id = ?`)
        .bind(access, departments, scope)
        .run();
    await restrict("department", '["finance"]');
    try {
      const [request] = await own(maya);
      expect(request).toMatchObject({ scopeDocumentId: null, scopeHidden: "lost" });
      expect(JSON.stringify(request)).not.toContain(scope);
    } finally {
      await restrict("public", "[]");
    }
    const [request] = await own(maya);
    expect(request.scopeDocumentId).toBe(scope);
    expect(request).not.toHaveProperty("scopeHidden");
  });

  it("shows what the original was asked after when a question was asked again later in the chat", async () => {
    const at = Date.now() - 1000;
    const copy = await refuse("member-maya", "And for part-timers?", at);
    await env.OPERATIONS_DB.batch([
      ...[
        ["leave", "How much leave do I get?", at - 30],
        ["original", "And for part-timers?", at - 20],
        ["travel", "What can I spend on travel?", at - 10],
      ].map(([id, content, created]) =>
        env.OPERATIONS_DB.prepare(
          `INSERT INTO messages (id, conversation_id, role, content, status, created_at, updated_at)
           VALUES (?, ?, 'user', ?, 'completed', ?, ?)`,
        ).bind(`${copy}-${id}`, `conv-${copy}`, content, created, created),
      ),
      env.OPERATIONS_DB.prepare(`UPDATE messages SET parent_user_message_id = ? WHERE id = ?`).bind(`${copy}-original`, `${copy}-q`),
    ]);
    await askFrom(maya, copy);
    expect((await open()).groups).toMatchObject([{ wordings: ["And for part-timers?"], askedAfter: ["How much leave do I get?"] }]);
  });

  it("says when a draft is open", async () => {
    expect((await open()).draftOpen).toBe(false);
    await env.CORPUS_DB.batch([
      env.CORPUS_DB.prepare(`INSERT INTO corpus_generations (id, state, created_at, updated_at) VALUES ('g-dro', 'ready', 1, 1)`),
      env.CORPUS_DB.prepare(`INSERT INTO drafts (generation_id, kind, created_by, created_at) VALUES ('g-dro', 'upload', 'member-jordan', 1)`),
    ]);
    expect((await open()).draftOpen).toBe(true);
    await env.CORPUS_DB.prepare(`UPDATE corpus_generations SET state = 'failed' WHERE id = 'g-dro'`).run();
    expect((await open()).draftOpen).toBe(false);
  });

  it("is for admins only", async () => {
    for (const path of ["/admin/to-fix", "/admin/to-fix/summary"]) {
      expect((await call(path, maya)).status).toBe(403);
    }
    expect((await call("/admin/to-fix/close", maya, { json: { question: "Q", requestIds: ["dr-1"], outcome: "answered", through: 1 } })).status).toBe(403);
  });
});

describe("resolving", () => {
  it("resolves the requests the admin saw and no later one, with one audit row naming them", async () => {
    await askLibrary(maya, "Parking in Toronto");
    const [seen] = (await open()).groups;
    await askLibrary(priya, "Parking in Toronto");

    expect(await resolve(seen.ids, "declined")).toEqual({ closed: true });
    expect((await own(maya))[0]).toMatchObject({ status: "declined", question: "Parking in Toronto", unseen: true });
    expect((await own(priya))[0]).toMatchObject({ status: "open", resolvedAt: null, unseen: false });
    const rows = await audits();
    expect(rows).toMatchObject([{ admin_principal_id: "member-jordan", action: "document_request.resolve" }]);
    expect(JSON.parse(rows[0].before_json)).toEqual({ status: "open", ids: seen.ids });
    expect(JSON.parse(rows[0].after_json)).toEqual({ status: "declined" });
  });

  it("two admins at once, or a double submit: the first outcome stands and only it is audited", async () => {
    await askLibrary(maya, "Parking in Toronto");
    const [{ ids }] = (await open()).groups;
    const results = await Promise.all([resolve(ids, "answered"), resolve(ids, "declined"), resolve(ids, "answered")]);
    expect(results.filter((result) => result.closed)).toHaveLength(1);
    const rows = await audits();
    expect(rows).toHaveLength(1);
    expect((await own(maya))[0].status).toBe(JSON.parse(rows[0].after_json).status);
  });

  it("refuses an empty, malformed or unknown body before storage", async () => {
    const good = { question: "Parking", requestIds: ["dr-1"], outcome: "answered", through: 1 };
    const bad = [
      {},
      { ...good, question: " " },
      { ...good, requestIds: [] },
      { ...good, requestIds: ["no good"] },
      { ...good, requestIds: "dr-1" },
      { ...good, outcome: "open" },
      // People who sent a request always hear what came of it.
      { ...good, outcome: "dismissed" },
      { ...good, through: 0 },
      { ...good, through: "now" },
      null,
    ];
    for (const body of bad) {
      expect((await call("/admin/to-fix/close", admin, { json: body })).status, JSON.stringify(body)).toBe(400);
    }
    expect(await audits()).toEqual([]);
  });
});

describe("the asker's side", () => {
  it("shows the dot until the outcome was on screen, to that person only, and keeps one that came later", async () => {
    // Outcomes are ordered by the clock, so each one gets its own millisecond.
    vi.useFakeTimers({ toFake: ["Date"] });
    const tick = () => vi.setSystemTime(Date.now() + 1);
    await askLibrary(maya, "First");
    await askLibrary(maya, "Second");
    await askLibrary(priya, "First");
    expect(await unseenAt(maya)).toBeNull();
    const { groups } = await open();
    tick();
    await resolve(groups.find((group) => group.wordings[0] === "First")!.ids);
    const shown = (await own(maya))[0];
    expect(await unseenAt(maya)).toBe(shown.resolvedAt);

    tick();
    await resolve(groups.find((group) => group.wordings[0] === "Second")!.ids);
    await json("/document-requests/seen", maya, { through: shown.resolvedAt });
    expect((await own(maya)).map((request) => [request.question, request.unseen])).toEqual([["Second", true], ["First", false]]);
    await json("/document-requests/seen", maya, { through: (await own(maya))[0].resolvedAt });
    expect(await unseenAt(maya)).toBeNull();
    expect(await unseenAt(priya)).not.toBeNull();
    for (const body of [{}, { through: "now" }, { through: -1 }, { through: 1.5 }, null]) {
      expect((await call("/document-requests/seen", maya, { json: body })).status).toBe(400);
    }
  });

  it("answered but still refused: the older refusal shows the outcome, the later one can ask again, which reopens it", async () => {
    const before = await refuse("member-maya", "Is there a gym?");
    expect(await askFrom(maya, before)).toEqual({ requested: true });
    const [{ ids }] = (await open()).groups;
    await resolve(ids);
    expect(await refusal(before, maya)).toMatchObject({
      documentRequested: false,
      requestOutcome: { outcome: "answered", refusedAgain: false },
    });
    // From the older refusal nothing reopens: its outcome is what the person should see.
    expect(await askFrom(maya, before)).toEqual({ requested: false, outcome: "answered" });
    expect((await open()).groups).toEqual([]);

    const later = await refuse("member-maya", "is there a GYM?", Date.now() + 1000);
    expect((await refusal(later, maya)).requestOutcome).toEqual({ outcome: "answered", refusedAgain: true });
    expect(await askFrom(maya, later)).toEqual({ requested: true });
    expect(await refusal(before, maya)).toMatchObject({ documentRequested: true });
    expect(await own(maya)).toMatchObject([{ status: "open", question: "is there a GYM?", unseen: false }]);
    // An admin's page from before the request was made again can't resolve it.
    expect(await resolve(ids, "declined")).toEqual({ closed: false });
    expect((await own(maya))[0].status).toBe("open");
  });

  it("keeps a request and its outcome after its chat is deleted", async () => {
    const id = await refuse("member-maya", "Is there a sauna?");
    await askFrom(maya, id);
    expect((await call(`/conversations/conv-${id}`, maya, { method: "DELETE" })).status).toBe(200);
    const [{ ids, wordings }] = (await open()).groups;
    expect(wordings).toEqual(["Is there a sauna?"]);
    await resolve(ids);
    expect(await own(maya)).toMatchObject([{ question: "Is there a sauna?", status: "answered", unseen: true }]);
  });
});
