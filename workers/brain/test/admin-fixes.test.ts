import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { EMBEDDING_MODEL } from "../../../src/lib/embeddings/instructions";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import worker from "../src";
import type {
  DraftAnswerResponse,
  FixAddedResponse,
  ReplacementResponse,
  SuggestFixResponse,
  ToFixQuestion,
  ToFixResponse,
} from "../../../src/lib/contracts/to-fix";
import { UPLOAD_MAX_BYTES } from "../../../src/lib/contracts/sources";
import { uploadDocumentId } from "../../../src/lib/ingest/upload-validation";
import { runSourcesMaintenance } from "../src/routes/admin-sources";
import { personaCookies, seedTurn } from "./admin-helpers";
import { sessionEnv } from "./chat-helpers";
import { seedCorpus, type PersonaId } from "./seed";

let cookies: Record<PersonaId, string>;
let admin: string;
/** Everything the model and the reranker were sent. */
let sent: string[];
let reply: string;
let jobs: string[];

const testEnv = {
  ...sessionEnv,
  MODELS: {
    run: async (_model: string, call: Record<string, unknown>) => {
      sent.push(JSON.stringify(call));
      if (Array.isArray(call.documents)) {
        return { results: call.documents.map((_, index) => ({ index, relevance_score: 0.9 - index * 0.01 })) };
      }
      if ("text" in call) {
        return { data: [Array.from({ length: 1024 }, () => 0.01)] };
      }
      return { choices: [{ finish_reason: "stop", message: { content: reply } }] };
    },
  },
  INGEST_QUEUE: { send: async ({ jobId }: { jobId: string }) => void jobs.push(jobId) },
} as unknown as typeof env;

async function post(path: string, body: unknown, cookie = admin): Promise<Response> {
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request(`https://brain.internal${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify(body),
    }),
    testEnv,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

beforeAll(async () => {
  cookies = await personaCookies();
  admin = cookies["member-jordan"];
  await seedCorpus();
});

beforeEach(async () => {
  sent = [];
  jobs = [];
  reply = "{}";
  await env.OPERATIONS_DB.batch(
    ["document_requests", "admin_audit", "message_feedback", "evidence_snapshots", "question_fixes", "dismissed_problems", "messages", "conversations"].map(
      (table) => env.OPERATIONS_DB.prepare(`DELETE FROM ${table}`),
    ),
  );
  await env.CORPUS_DB.batch(
    ["DELETE FROM upload_files", "DELETE FROM upload_batches", "DELETE FROM draft_actions", "DELETE FROM drafts"].map((sql) =>
      env.CORPUS_DB.prepare(sql),
    ),
  );
});

const QUESTION = "Who approves a new vendor on the approved vendor list?";
async function draft(body: Record<string, unknown>, cookie = admin): Promise<DraftAnswerResponse> {
  const response = await post("/admin/to-fix/draft", { askedAfter: null, ...body }, cookie);
  expect(response.status, await response.clone().text()).toBe(200);
  return (await response.json()) as DraftAnswerResponse;
}
const answerBody = (over: Record<string, unknown> = {}) => ({
  question: QUESTION,
  title: "Vendor approval",
  body: "The operations lead approves new vendors.",
  readers: { kind: "departments", names: ["operations"] },
  dates: { effectiveDate: "2026-12-23", reviewBy: "2027-12-23" },
  idempotencyKey: crypto.randomUUID(),
  ...over,
});
const questionRow = async () => {
  const ctx = createExecutionContext();
  const response = await worker.fetch(new Request("https://brain.internal/admin/to-fix", { headers: { cookie: admin } }), testEnv, ctx);
  return ((await response.json()) as ToFixResponse).items.find((item): item is ToFixQuestion => item.kind === "question");
};
const files = async () =>
  (
    await env.CORPUS_DB.prepare(
      `SELECT f.id, f.file_name, f.document_id, f.r2_key, b.allowed_departments, b.effective_date, b.review_by
       FROM upload_files f JOIN upload_batches b ON b.id = f.batch_id ORDER BY f.created_at, f.file_name`,
    ).all<{ id: string; file_name: string; document_id: string; r2_key: string; allowed_departments: string; effective_date: string; review_by: string }>()
  ).results;

describe("drafting an answer", () => {
  it("uses only what this admin can read, cites it, blanks what it doesn't say and counts who asked without naming them", async () => {
    await seedTurn({ id: "fx-1", owner: "member-maya", question: QUESTION, at: Date.now() - 1000, answerType: "insufficient_evidence" });
    await seedTurn({ id: "fx-2", owner: "member-priya", question: QUESTION, at: Date.now() - 1000, answerType: "insufficient_evidence" });
    reply = JSON.stringify({
      title: "Vendor approval",
      paragraphs: ["New vendors are approved by [Fill in: who approves new vendors].", "The approved vendor list is reviewed each quarter [1].", "Spend over 5,000 dollars needs two quotes [1]."],
    });
    const { title, body, sources, askers } = await draft({ question: QUESTION });
    expect(title).toBe("Vendor approval");
    expect(body).toContain("[Fill in: who approves new vendors]");
    expect(body).not.toContain("5,000");
    expect(sources.length).toBeGreaterThan(0);
    expect(askers.map(({ departments }) => departments).sort()).toEqual([["engineering"], ["support"]]);
    expect(JSON.stringify(askers)).not.toMatch(/maya|priya/i);

    const prompts = sent.join("\n");
    expect(prompts).toContain("The approved vendor list is reviewed each quarter.");
    for (const secret of ["Spend above the limit", "Bands are reviewed", "Private planning notes", "Escalate P0"]) {
      expect(prompts).not.toContain(secret);
    }
  });

  it("never drafts from a private document, not even the admin's own", async () => {
    const maya = "member-maya";
    await env.OPERATIONS_DB.prepare("INSERT INTO roles (principal_id, role) VALUES (?, 'admin')").bind(maya).run();
    try {
      const { sources } = await draft({ question: "What are the private planning notes for the quarter?" }, cookies[maya]);
      // Not the drafting model, and not the reranker before it.
      expect(sent.length).toBeGreaterThan(0);
      expect(sent.join("\n")).not.toContain("Private planning notes for the quarter.");
      expect(sources.map((source) => source.documentId)).not.toContain("doc-private-maya");
    } finally {
      await env.OPERATIONS_DB.prepare("DELETE FROM roles WHERE principal_id = ? AND role = 'admin'").bind(maya).run();
    }
  });

  it("names every restricted document the model read, cited or not, so the readers start narrow", async () => {
    reply = JSON.stringify({ title: "HR won", paragraphs: ["A new vendor is approved by [Fill in: who approves it]."] });
    const read = [{ title: "Vendor List", readers: { kind: "departments", names: ["operations"] } }];
    expect(await draft({ question: QUESTION })).toMatchObject({ title: "HR won", sources: [], restricted: read });
    // Its title alone can give one away, over a body that's only the blank.
    reply = JSON.stringify({ title: "HR won", paragraphs: ["[Fill in: the answer]"] });
    expect(await draft({ question: QUESTION })).toMatchObject({ title: "HR won", body: "[Fill in: the answer]", restricted: read });
    // Nothing of the model's is in it.
    reply = "I can't help with that.";
    expect(await draft({ question: QUESTION })).toMatchObject({ restricted: [] });
  });

  it("gives one blank when nothing is found or the model's reply can't be used", async () => {
    expect(await draft({ question: "Zyzzyva quokka?" })).toMatchObject({ title: "Zyzzyva quokka", body: "[Fill in: the answer]", sources: [] });
    reply = "I can't help with that.";
    expect(await draft({ question: QUESTION })).toMatchObject({ body: "[Fill in: the answer]", sources: [] });
  });

  it("counts as one of the admin's questions, and over the limit leaves the writing to them", async () => {
    const day = Math.floor(Date.now() / 86_400_000);
    const count = () => env.OPERATIONS_DB.prepare(`SELECT questions FROM question_counts WHERE principal_id = 'member-jordan' AND day >= ?`).bind(day).first("questions");
    const suggest = async () =>
      (await (await post("/admin/to-fix/suggest", { question: QUESTION, conflictId: null, documentId: "doc-public-handbook" })).json()) as SuggestFixResponse;
    await env.OPERATIONS_DB.prepare(`DELETE FROM question_counts`).run();
    try {
      expect(await draft({ question: QUESTION })).not.toHaveProperty("overLimit");
      expect(await suggest()).not.toHaveProperty("overLimit");
      expect(await count()).toBe(2);
      await env.OPERATIONS_DB.prepare(`UPDATE question_counts SET questions = 200`).run();
      sent = [];
      expect(await draft({ question: QUESTION })).toMatchObject({ body: "[Fill in: the answer]", sources: [], overLimit: { scope: "person", opensAt: expect.any(Number) } });
      const { before, after, overLimit } = await suggest();
      expect(after).toBe(before);
      expect(overLimit).toMatchObject({ scope: "person" });
      expect(sent).toEqual([]);
      expect(await count()).toBe(200);
      // A local run has no limits.
      const local = await worker.fetch(
        new Request("https://brain.internal/admin/to-fix/draft", { method: "POST", body: JSON.stringify({ question: QUESTION, askedAfter: null }) }),
        { ...testEnv, IDENTITY_MODE: "loopback", LOOPBACK_RUNTIME: "true", LOOPBACK_SUBJECT: "dev@localhost" } as never,
      );
      expect(local.status).toBe(200);
      expect(await local.json()).not.toHaveProperty("overLimit");
      expect(await env.OPERATIONS_DB.prepare(`SELECT COUNT(*) AS n FROM question_counts`).first("n")).toBe(1);
    } finally {
      await env.OPERATIONS_DB.prepare(`DELETE FROM question_counts`).run();
    }
  });

  it("is for admins only and checks what it's asked", async () => {
    expect((await post("/admin/to-fix/draft", { question: QUESTION, askedAfter: null }, cookies["member-maya"])).status).toBe(403);
    for (const body of [{}, null, { question: " ", askedAfter: null }, { question: QUESTION }, { question: "x".repeat(5000), askedAfter: null }]) {
      expect((await post("/admin/to-fix/draft", body)).status, JSON.stringify(body)?.slice(0, 80)).toBe(400);
    }
    expect(sent).toEqual([]);
  });
});

describe("adding the answer", () => {
  it("puts a Markdown document into the draft with its readers and dates, and its question waits", async () => {
    await seedTurn({ id: "fx-3", owner: "member-maya", question: QUESTION, at: Date.now() - 1000, answerType: "insufficient_evidence" });
    const response = await post("/admin/to-fix/answer", answerBody({ body: "The operations lead approves new vendors [1]." }));
    expect(response.status, await response.clone().text()).toBe(200);
    const added = (await response.json()) as FixAddedResponse;

    const [file] = await files();
    expect(file).toMatchObject({
      file_name: "vendor-approval.md",
      document_id: added.documentId,
      allowed_departments: '["operations"]',
      effective_date: "2026-12-23",
      review_by: "2027-12-23",
    });
    expect(await (await env.SOURCES.get(file.r2_key))!.text()).toBe("# Vendor approval\n\nThe operations lead approves new vendors.\n");
    expect(jobs).toEqual(expect.arrayContaining([added.generationId, file.id]));
    expect(await questionRow()).toMatchObject({ waiting: true });
    // Nothing is live before a person promotes the draft.
    const live = await env.CORPUS_DB.prepare(
      "SELECT COUNT(*) AS n FROM corpus_state s JOIN document_catalog k ON k.generation_id = s.active_generation_id WHERE k.document_id = ?",
    ).bind(added.documentId).first<{ n: number }>();
    expect(live!.n).toBe(0);
  });

  it("answers a repeated request with the same document, and numbers a title that's taken without saying so", async () => {
    const body = answerBody();
    const [first, again] = [await post("/admin/to-fix/answer", body), await post("/admin/to-fix/answer", body)];
    expect(again.status, await again.clone().text()).toBe(200);
    expect(await again.json()).toEqual(await first.json());
    expect((await post("/admin/to-fix/answer", answerBody())).status).toBe(200);
    expect((await files()).map((file) => file.file_name).sort()).toEqual(["vendor-approval-2.md", "vendor-approval.md"]);
    const fixes = await env.OPERATIONS_DB.prepare("SELECT COUNT(*) AS n FROM question_fixes").first<{ n: number }>();
    expect(fixes!.n).toBe(2);
  });

  it("never drops words changed after a lost answer, and starts over once the first try failed", async () => {
    const body = answerBody({ body: "The operations lead approves new vendors." });
    const changed = { ...body, body: "The operations head approves new vendors." };
    const first = (await (await post("/admin/to-fix/answer", body)).json()) as FixAddedResponse;
    // As long as the first one, or longer: neither is stored, and the admin hears it.
    for (const other of [changed, { ...body, body: "Someone else entirely approves every new vendor." }]) {
      const response = await post("/admin/to-fix/answer", other);
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ message: "An earlier version of this is already in the draft. Promote or discard it first." });
    }
    const [file] = await files();
    expect(await (await env.SOURCES.get(file.r2_key))!.text()).toContain("operations lead");

    await env.CORPUS_DB.prepare("UPDATE upload_files SET stage = 'failed', error_code = 'INTERNAL' WHERE id = ?").bind(file.id).run();
    const again = await post("/admin/to-fix/answer", changed);
    expect(again.status, await again.clone().text()).toBe(200);
    expect(((await again.json()) as FixAddedResponse).documentId).toBe(first.documentId);
    const stored = await files();
    expect(stored).toHaveLength(2);
    const fresh = stored.find(({ id }) => id !== file.id)!;
    expect(await (await env.SOURCES.get(fresh.r2_key))!.text()).toContain("operations head");
  });

  it("takes one of two saves at once, and stores what it says it stored", async () => {
    const body = answerBody({ body: "The operations lead approves new vendors." });
    const other = { ...body, body: "The operations head approves new vendors." };
    const responses = await Promise.all([post("/admin/to-fix/answer", body), post("/admin/to-fix/answer", other)]);
    expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
    const [file, ...more] = await files();
    expect(more).toEqual([]);
    const kept = responses[0].status === 200 ? body : other;
    expect(await (await env.SOURCES.get(file.r2_key))!.text()).toBe(`# ${kept.title}\n\n${kept.body}\n`);
  });

  it("gives a retried answer a new name when another document took the first one, and never replaces it", async () => {
    const body = answerBody();
    await post("/admin/to-fix/answer", body);
    const [failed] = await files();
    await env.CORPUS_DB.prepare("UPDATE upload_files SET stage = 'failed', error_code = 'INTERNAL' WHERE id = ?").bind(failed.id).run();
    const taken = await uploadDocumentId("vendor-approval.md");
    await env.CORPUS_DB.prepare(
      `INSERT INTO document_catalog (document_id, generation_id, title, access_scope, allowed_departments, chunk_count, file_name, updated_at)
       SELECT ?, active_generation_id, 'Someone else''s', 'department', '["engineering"]', 1, 'vendor-approval.md', 1 FROM corpus_state`,
    ).bind(taken).run();
    try {
      const again = await post("/admin/to-fix/answer", body);
      expect(again.status, await again.clone().text()).toBe(200);
      expect(((await again.json()) as FixAddedResponse).documentId).not.toBe(taken);
      expect((await files()).map(({ file_name }) => file_name).sort()).toEqual(["vendor-approval-2.md", "vendor-approval.md"]);
    } finally {
      await env.CORPUS_DB.prepare("DELETE FROM document_catalog WHERE document_id = ?").bind(taken).run();
    }
  });

  it("queues a stored file again when its job was lost, so the draft never waits for ever", async () => {
    await post("/admin/to-fix/answer", answerBody());
    const [file] = await files();
    jobs = [];
    await runSourcesMaintenance(testEnv as never);
    expect(jobs).toEqual([]);
    await runSourcesMaintenance(testEnv as never, Date.now() + 11 * 60_000);
    expect(jobs).toEqual([file.id]);
    await env.CORPUS_DB.prepare("UPDATE upload_files SET stage = 'ready' WHERE id = ?").bind(file.id).run();
    await runSourcesMaintenance(testEnv as never, Date.now() + 11 * 60_000);
    expect(jobs).toEqual([file.id]);
  });

  it("refuses blanks, missing words, unknown readers and members before anything is stored", async () => {
    const bad = [
      answerBody({ body: "Ask [Fill in: who approves]." }),
      answerBody({ title: "[Fill in: title]" }),
      answerBody({ body: "Ask [fill in who approves]." }),
      answerBody({ title: " " }),
      answerBody({ body: " [1] " }),
      answerBody({ readers: { kind: "departments", names: [] } }),
      answerBody({ readers: { kind: "private", names: [] } }),
      answerBody({ dates: { effectiveDate: "2026-02-31", reviewBy: null } }),
      answerBody({ idempotencyKey: "no good" }),
      answerBody({ body: "x".repeat(20_001) }),
    ];
    for (const body of bad) {
      expect((await post("/admin/to-fix/answer", body)).status, JSON.stringify(body).slice(0, 120)).toBe(400);
    }
    expect((await post("/admin/to-fix/answer", answerBody(), cookies["member-maya"])).status).toBe(403);
    expect(await files()).toEqual([]);
    expect(await env.CORPUS_DB.prepare("SELECT COUNT(*) AS n FROM drafts").first()).toEqual({ n: 0 });
  });

  it("says why when a re-index holds the draft", async () => {
    await env.CORPUS_DB.batch([
      env.CORPUS_DB.prepare("INSERT OR IGNORE INTO corpus_generations (id, state, embedding_model, created_at, updated_at) VALUES ('g-fx', 'indexing', ?, 1, 1)").bind(EMBEDDING_MODEL),
      env.CORPUS_DB.prepare("INSERT INTO drafts (generation_id, kind, created_by, created_at) VALUES ('g-fx', 'reindex', 'member-jordan', 1)"),
    ]);
    const response = await post("/admin/to-fix/answer", answerBody());
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ message: "A re-index draft is open. Promote or discard it first." });
  });
});

const VENDORS = "doc-ops-vendors";
const VENDOR_LINE = "The approved vendor list is reviewed each quarter.";
const ask = async (documentId = VENDORS, cookie = admin) =>
  post("/admin/to-fix/suggest", { question: QUESTION, conflictId: null, documentId }, cookie);
const suggested = async (documentId?: string): Promise<SuggestFixResponse> => {
  const response = await ask(documentId);
  expect(response.status, await response.clone().text()).toBe(200);
  return (await response.json()) as SuggestFixResponse;
};
const fixBody = (over: Record<string, unknown> = {}) => ({
  question: QUESTION,
  conflictId: null,
  documentId: VENDORS,
  version,
  at: VENDORS_TEXT.indexOf(VENDOR_LINE),
  before: VENDOR_LINE,
  after: "The approved vendor list is reviewed every month.",
  idempotencyKey: crypto.randomUUID(),
  ...over,
});
let version: string;
beforeAll(async () => {
  sent = [];
  reply = "{}";
  version = (await suggested()).version;
});
const VENDORS_TEXT = `# Vendor List\n\n## Approved\n\n${VENDOR_LINE}`;
/** Runs with one column of a seeded document changed, and puts it back. */
async function withDocument(table: "documents" | "document_catalog", column: string, id: string, value: string, run: () => Promise<void>) {
  const old = await env.CORPUS_DB.prepare(`SELECT ${column} AS v FROM ${table} WHERE ${table === "documents" ? "id" : "document_id"} = ?`).bind(id).first<{ v: string }>();
  const write = (to: string) =>
    env.CORPUS_DB.prepare(`UPDATE ${table} SET ${column} = ? WHERE ${table === "documents" ? "id" : "document_id"} = ?`).bind(to, id).run();
  await write(value);
  try {
    await run();
  } finally {
    await write(old!.v);
  }
}

/** Runs with other live text in the vendor list, and puts it back. */
async function withBody(text: string, run: () => Promise<void>) {
  const write = (body: string) => env.CORPUS_DB.prepare("UPDATE document_bodies SET body = ? WHERE document_id = ?").bind(body, VENDORS).run();
  await write(text);
  try {
    await run();
  } finally {
    await write(VENDORS_TEXT);
  }
}

describe("suggesting a fix", () => {
  it("rewrites only the document's own words, from its passages and evidence this admin can read, and says why people marked it", async () => {
    await seedTurn({ id: "fx-4", owner: "member-maya", question: QUESTION, at: Date.now() - 1000, evidenceDocuments: [VENDORS] });
    await env.OPERATIONS_DB.prepare(
      "INSERT INTO message_feedback (message_id, principal_id, value, reason, created_at) VALUES ('fx-4', 'member-maya', 'down', 'outdated', ?)",
    ).bind(Date.now()).run();
    reply = JSON.stringify({ passage: 1, old: VENDOR_LINE, new: "The approved vendor list is reviewed every 14 days.", sources: [] });
    const fix = await suggested();
    expect(fix).toMatchObject({
      document: { id: VENDORS, title: "Vendor List", fileName: "vendor-list.md" },
      route: "edit",
      before: VENDOR_LINE,
      // Nothing states the 14 days, so the document keeps what it knows.
      after: VENDOR_LINE,
    });
    expect(VENDORS_TEXT.slice(fix.at, fix.at + fix.before.length)).toBe(fix.before);
    const prompts = sent.join("\n");
    expect(prompts).toContain("People marked the answer outdated.");
    for (const secret of ["Spend above the limit", "Bands are reviewed", "Private planning notes", "Escalate P0"]) {
      expect(prompts).not.toContain(secret);
    }
  });

  it("leaves the words as they are when the model has nothing usable, for the admin to edit", async () => {
    const fix = await suggested();
    expect(fix.after).toBe(fix.before);
    expect(VENDORS_TEXT).toContain(fix.before);
    expect(fix.sources).toEqual([]);
  });

  it("says which evidence the document's own readers can't read", async () => {
    const both = { question: "Does the password manager cover the approved vendor list?", conflictId: null, documentId: "doc-public-security" };
    const suggest = async () => (await (await post("/admin/to-fix/suggest", both)).json()) as SuggestFixResponse;
    const { before, tooWide } = await suggest();
    // Nothing changed, so nothing is given away.
    expect(tooWide).toEqual([]);
    reply = JSON.stringify({ passage: 1, old: before, new: `${before} The approved vendor list is reviewed each quarter.`, sources: [1] });
    expect((await suggest()).tooWide).toEqual(["Vendor List"]);
    expect((await suggested()).tooWide).toEqual([]);
  });

  it("gives the whole text to edit when the document says the passage twice, so the wrong one never changes", async () => {
    const twice = `${VENDORS_TEXT}\n\n${VENDORS_TEXT}`;
    await withBody(twice, async () => {
      reply = JSON.stringify({ passage: 1, old: VENDOR_LINE, new: "The approved vendor list is reviewed for good.", sources: [] });
      expect(await suggested()).toMatchObject({ before: twice, after: twice, at: 0 });
    });
  });

  it("doesn't know a document this admin can't read, or a private one, and sends nothing to the model", async () => {
    for (const id of ["doc-finance-policy", "doc-eng-runbook", "doc-private-maya", "doc-nowhere"]) {
      expect((await ask(id)).status, id).toBe(404);
      expect((await post("/admin/to-fix/fix", fixBody({ documentId: id }))).status, id).toBe(404);
      const file = { name: "new.pdf", size: 10 };
      expect((await post("/admin/to-fix/replacement", { question: QUESTION, conflictId: null, documentId: id, version, file, idempotencyKey: "k-404" })).status, id).toBe(404);
    }
    expect((await ask(VENDORS, cookies["member-maya"])).status).toBe(403);
    expect(sent).toEqual([]);
    expect(await files()).toEqual([]);
  });

  it("asks for a corrected file when the document isn't text, and for the change at its source when it's synced", async () => {
    await withDocument("document_catalog", "file_name", VENDORS, "vendor-list.pdf", async () => {
      expect(await suggested()).toMatchObject({ route: "upload", document: { fileName: "vendor-list.pdf" } });
      expect((await post("/admin/to-fix/fix", fixBody())).status).toBe(409);
    });
    await env.CORPUS_DB.prepare(
      `INSERT INTO connectors (id, kind, source_id, owner, repo, branch, access_scope, status, created_by, updated_by, created_at, updated_at)
       SELECT 'cn-fx', 'github', source_id, 'o', 'r', 'main', 'public', 'needs_token', 'x', 'x', 1, 1 FROM documents WHERE id = ?`,
    ).bind(VENDORS).run();
    try {
      expect(await suggested()).toMatchObject({ route: "source" });
      const file = { name: "vendor-list.md", size: 10 };
      for (const [path, body] of [
        ["/admin/to-fix/fix", fixBody()],
        ["/admin/to-fix/replacement", { question: QUESTION, conflictId: null, documentId: VENDORS, version, file, idempotencyKey: "k-synced" }],
      ] as const) {
        const response = await post(path, body);
        expect(response.status, path).toBe(409);
        expect(await response.json()).toMatchObject({ message: "This document comes from a connected source. Change it there, then sync." });
      }
      // Once it's disconnected nothing brings a new version, so it's corrected here like an upload.
      await env.CORPUS_DB.prepare("UPDATE connectors SET status = 'revoked', revoked_at = 1 WHERE id = 'cn-fx'").run();
      expect(await suggested()).toMatchObject({ route: "edit" });
    } finally {
      await env.CORPUS_DB.prepare("DELETE FROM connectors WHERE id = 'cn-fx'").run();
    }
    expect(await files()).toEqual([]);
  });
});

describe("adding a fix", () => {
  it("puts a new version of the document into the draft with the same readers, and its question waits", async () => {
    await seedTurn({ id: "fx-5", owner: "member-maya", question: QUESTION, at: Date.now() - 1000, answerType: "insufficient_evidence" });
    const body = fixBody();
    const response = await post("/admin/to-fix/fix", body);
    expect(response.status, await response.clone().text()).toBe(200);
    const added = (await response.json()) as FixAddedResponse;
    expect(added.documentId).toBe(VENDORS);
    const [file] = await files();
    expect(file).toMatchObject({ file_name: "vendor-list.md", document_id: VENDORS, allowed_departments: '["operations"]' });
    expect(await (await env.SOURCES.get(file.r2_key))!.text()).toBe(
      "# Vendor List\n\n## Approved\n\nThe approved vendor list is reviewed every month.\n",
    );
    expect(jobs).toEqual(expect.arrayContaining([added.generationId, file.id]));
    expect(await questionRow()).toMatchObject({ waiting: true });

    // The same save again is the same version. Another change to the document waits for this draft.
    expect(await (await post("/admin/to-fix/fix", body)).json()).toEqual(added);
    const other = await post("/admin/to-fix/fix", fixBody());
    expect(other.status).toBe(409);
    expect(await other.json()).toMatchObject({ message: "The open draft already changes this document. Promote or discard it first." });
    expect(await files()).toHaveLength(1);
  });

  it("refuses words the document no longer has there, blanks, and a change that changes nothing", async () => {
    const moved = await post("/admin/to-fix/fix", fixBody({ at: 0 }));
    expect(moved.status).toBe(409);
    expect(await moved.json()).toMatchObject({ message: "This document changed since. Reload the page and suggest a fix again." });
    const bad = [
      { after: "Reviewed every [Fill in: how often]." },
      { after: "Reviewed every [Fill in the schedule]." },
      { after: ` ${VENDOR_LINE} ` },
      { after: "x".repeat(VENDOR_LINE.length + 20_001) },
      { before: "" },
      { at: -1 },
      { at: 1.5 },
      { idempotencyKey: "no good" },
    ];
    for (const over of bad) {
      expect((await post("/admin/to-fix/fix", fixBody(over))).status, JSON.stringify(over).slice(0, 80)).toBe(400);
    }
    expect((await post("/admin/to-fix/fix", fixBody(), cookies["member-maya"])).status).toBe(403);
    expect(await files()).toEqual([]);
  });

  it("refuses old words longer than any document can be", async () => {
    const response = await post("/admin/to-fix/fix", fixBody({ before: "x".repeat(UPLOAD_MAX_BYTES + 1) }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "VALIDATION_FAILED" });
  });

  it("lets the blanks the old words already had stay, and no new one", async () => {
    const template = { before: "Dear [Fill in name], you start at 9." };
    // Past the blank check, to the refusal of words the document doesn't have.
    expect((await post("/admin/to-fix/fix", fixBody({ ...template, after: "Dear [Fill in name], you start at 8." }))).status).toBe(409);
    expect((await post("/admin/to-fix/fix", fixBody({ ...template, after: "Dear [Fill in name], see [Fill in name]." }))).status).toBe(400);
  });

  it("never saves over a version that went live since the suggestion, even when the wording itself still stands", async () => {
    const file = { name: "vendors-2027.pdf", size: 10 };
    const saves = [
      ["/admin/to-fix/fix", fixBody()],
      ["/admin/to-fix/replacement", { question: QUESTION, conflictId: null, documentId: VENDORS, version, file, idempotencyKey: "k-stale" }],
    ] as const;
    const refused = async () => {
      for (const [path, body] of saves) {
        const response = await post(path, body);
        expect(response.status, path).toBe(409);
        expect(await response.json()).toMatchObject({ message: "This document changed since. Reload the page and suggest a fix again." });
      }
      expect(await files()).toEqual([]);
    };
    await withBody(`${VENDORS_TEXT}\n\nA new last line.`, refused);
    // Other readers: what the suggestion warned about, or didn't, was for the old ones.
    await withDocument("document_catalog", "access_scope", VENDORS, "public", refused);
    await withDocument("document_catalog", "allowed_departments", VENDORS, '["operations","finance"]', async () => {
      await refused();
      // The order of the names means nothing.
      const { version: named } = await suggested();
      await withDocument("document_catalog", "allowed_departments", VENDORS, '["finance","operations"]', async () => {
        expect((await suggested()).version).toBe(named);
      });
    });
    // A new file whose text reads the same, such as a PDF with another diagram.
    const { r2_key: old } = (await env.CORPUS_DB.prepare("SELECT r2_key FROM document_versions WHERE document_id = ?").bind(VENDORS).first<{ r2_key: string }>())!;
    const storeAs = (key: string) => env.CORPUS_DB.prepare("UPDATE document_versions SET r2_key = ? WHERE document_id = ?").bind(key, VENDORS).run();
    await storeAs("uploads/g/b/new-diagram");
    await refused();
    await storeAs(old);
    // It changed after it was read: the draft that opened next starts from another generation.
    await env.CORPUS_DB.batch([
      env.CORPUS_DB.prepare("INSERT OR IGNORE INTO corpus_generations (id, state, embedding_model, created_at, updated_at) VALUES ('g-fx-new', 'indexing', ?, 1, 1)").bind(EMBEDDING_MODEL),
      env.CORPUS_DB.prepare("INSERT INTO drafts (generation_id, kind, base_generation_id, created_by, created_at) VALUES ('g-fx-new', 'upload', 'g-other', 'member-jordan', 1)"),
    ]);
    await refused();
  });

  it("makes room for a corrected file that keeps the document's readers, whatever the file is called", async () => {
    const body = { question: QUESTION, conflictId: null, documentId: VENDORS, version, file: { name: "vendors-2027.pdf", size: 10 }, idempotencyKey: crypto.randomUUID() };
    const response = await post("/admin/to-fix/replacement", body);
    expect(response.status, await response.clone().text()).toBe(200);
    const place = (await response.json()) as ReplacementResponse;
    const [file] = await files();
    expect(place).toMatchObject({ documentId: VENDORS, fileId: file.id });
    expect(file).toMatchObject({ file_name: "vendors-2027.pdf", r2_key: null, allowed_departments: '["operations"]' });
    expect(await (await post("/admin/to-fix/replacement", body)).json()).toEqual(place);
    for (const bad of [{ name: "vendors.exe", size: 10 }, { name: "vendors.pdf", size: 0 }, null]) {
      expect((await post("/admin/to-fix/replacement", { ...body, file: bad })).status, JSON.stringify(bad)).toBe(400);
    }
  });
});
