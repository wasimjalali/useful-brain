import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import worker from "../src";
import type { DraftAnswerResponse, FixAddedResponse, ToFixQuestion, ToFixResponse } from "../../../src/lib/contracts/to-fix";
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
  AI: {
    run: async (_model: string, call: Record<string, unknown>) => {
      sent.push(JSON.stringify(call));
      if (Array.isArray(call.contexts)) {
        return { response: call.contexts.map((_, id) => ({ id, score: 0.9 - id * 0.01 })) };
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
      const prompts = sent.filter((call) => call.includes("Evidence:")).join("\n");
      expect(prompts).not.toContain("Private planning notes for the quarter.");
      expect(sources.map((source) => source.documentId)).not.toContain("doc-private-maya");
    } finally {
      await env.OPERATIONS_DB.prepare("DELETE FROM roles WHERE principal_id = ? AND role = 'admin'").bind(maya).run();
    }
  });

  it("gives one blank when nothing is found or the model's reply can't be used", async () => {
    expect(await draft({ question: "Zyzzyva quokka?" })).toMatchObject({ title: "Zyzzyva quokka", body: "[Fill in: the answer]", sources: [] });
    reply = "I can't help with that.";
    expect(await draft({ question: QUESTION })).toMatchObject({ body: "[Fill in: the answer]", sources: [] });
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

  it("refuses blanks, missing words, unknown readers and members before anything is stored", async () => {
    const bad = [
      answerBody({ body: "Ask [Fill in: who approves]." }),
      answerBody({ title: "[Fill in: title]" }),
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
      env.CORPUS_DB.prepare("INSERT OR IGNORE INTO corpus_generations (id, state, created_at, updated_at) VALUES ('g-fx', 'indexing', 1, 1)"),
      env.CORPUS_DB.prepare("INSERT INTO drafts (generation_id, kind, created_by, created_at) VALUES ('g-fx', 'reindex', 'member-jordan', 1)"),
    ]);
    const response = await post("/admin/to-fix/answer", answerBody());
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ message: "A re-index draft is open. Promote or discard it first." });
  });
});
