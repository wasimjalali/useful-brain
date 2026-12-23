import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import worker from "../src";
import type {
  DraftCheckResponse,
  FixAddedResponse,
  StartCheckResponse,
  SuggestFixResponse,
  ToFixConflict,
  ToFixResponse,
  ToFixSummaryResponse,
} from "../../../src/lib/contracts/to-fix";
import { getConflictScan, loadScanPassages, saveConflict } from "../../../src/lib/store/conflicts";
import type { SqlExecutor } from "../../../src/lib/store/corpus-d1";
import { personaCookies } from "./admin-helpers";
import { sessionEnv } from "./chat-helpers";
import { seedCorpus, type PersonaId } from "./seed";

const VENDORS = "doc-ops-vendors";
const SECURITY = "doc-public-security";
const RUNBOOK = "doc-eng-runbook";
const VENDOR_LINE = "The approved vendor list is reviewed each quarter.";
const corpus = env.CORPUS_DB as unknown as SqlExecutor;
/** Reads every department, to store findings as another admin's check would. */
const EVERYONE = { userId: "u-all", roles: ["manager", "finance_manager"], departments: ["engineering", "support", "operations"] };

let cookies: Record<PersonaId, string>;
let admin: string;
let activeId: string;
let reply: string;
let sent: string[];
let jobs: string[];
let failQueue: boolean;

const testEnv = {
  ...sessionEnv,
  AI: {
    run: async (_model: string, call: Record<string, unknown>) => {
      sent.push(JSON.stringify(call));
      return { choices: [{ finish_reason: "stop", message: { content: reply } }] };
    },
  },
  INGEST_QUEUE: {
    send: async ({ jobId }: { jobId: string }) => {
      if (failQueue) throw new Error("queue down");
      jobs.push(jobId);
    },
  },
} as unknown as typeof env;

async function call(path: string, body?: unknown, cookie = admin): Promise<Response> {
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request(`https://brain.internal${path}`, {
      ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
      headers: { "content-type": "application/json", cookie },
    }),
    testEnv,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}
async function read<T>(path: string, body?: unknown, cookie = admin): Promise<T> {
  const response = await call(path, body, cookie);
  expect(response.status, `${path}: ${await response.clone().text()}`).toBe(200);
  return (await response.json()) as T;
}
const conflicts = async (cookie = admin) =>
  (await read<ToFixResponse>("/admin/to-fix", undefined, cookie)).items.filter((item): item is ToFixConflict => item.kind === "conflict");

/** Stores a clash between the first passages of two documents, quoting these words. */
async function clash(a: [string, string], b: [string, string], difference = "Reviews happen each quarter or never", generationId = activeId) {
  const ids = await env.CORPUS_DB.prepare("SELECT chunk_id, content FROM chunks WHERE generation_id = ?").bind(generationId).all<{ chunk_id: string; content: string }>();
  const stored = await loadScanPassages(corpus, { generationId, principal: EVERYONE }, "chunk_id", ids.results.map((row) => row.chunk_id));
  const side = ([documentId, quote]: [string, string]) => ({
    stored: [...stored.values()].find(({ passage }) => passage.documentId === documentId && passage.content.includes(quote))!,
    quote,
  });
  await saveConflict(corpus, { a: side(a), b: side(b), difference });
}
const vendorsAndSecurity = () => clash([VENDORS, "each quarter"], [SECURITY, "every account"]);

beforeAll(async () => {
  cookies = await personaCookies();
  admin = cookies["member-jordan"];
  activeId = (await seedCorpus()).generationId;
});

beforeEach(async () => {
  sent = [];
  jobs = [];
  failQueue = false;
  reply = "{}";
  await env.OPERATIONS_DB.batch(["dismissed_problems", "admin_audit", "question_fixes"].map((table) => env.OPERATIONS_DB.prepare(`DELETE FROM ${table}`)));
  await env.CORPUS_DB.batch(
    ["conflicts", "conflict_scans", "upload_files", "upload_batches", "draft_checks", "draft_actions", "drafts"].map((table) =>
      env.CORPUS_DB.prepare(`DELETE FROM ${table}`),
    ),
  );
});

describe("disagreements on To fix", () => {
  it("shows both passages and what differs, counts it once, and lists none the admin can't read", async () => {
    await vendorsAndSecurity();
    await clash([RUNBOOK, "Paging note"], [SECURITY, "password manager"], "SECRET DIFFERENCE");
    const [found, ...others] = await conflicts();
    expect(others).toEqual([]);
    expect(found.difference).toBe("Reviews happen each quarter or never");
    const sides = [found.a, found.b].sort((left, right) => left.document.id.localeCompare(right.document.id));
    expect(sides.map(({ document, text, start, end }) => [document.id, text.slice(start, end)])).toEqual([
      [VENDORS, "each quarter"],
      [SECURITY, "every account"],
    ]);
    expect(await read<ToFixSummaryResponse>("/admin/to-fix/summary")).toEqual({ questions: 0, documents: 0, conflicts: 1 });
    expect(await (await call("/admin/to-fix")).text()).not.toMatch(/SECRET DIFFERENCE|Incident Runbook/);
  });

  it("puts a pair aside for everyone with an audit row, but not one the admin can't see", async () => {
    await vendorsAndSecurity();
    await clash([RUNBOOK, "Paging note"], [SECURITY, "password manager"]);
    const hidden = await env.CORPUS_DB.prepare("SELECT id FROM conflicts WHERE ? IN (a_document_id, b_document_id)").bind(RUNBOOK).first<{ id: string }>();
    expect((await call("/admin/to-fix/not-a-conflict", { id: hidden!.id })).status).toBe(404);
    expect((await call("/admin/to-fix/not-a-conflict", { id: "cf-nowhere" })).status).toBe(404);
    const [{ id }] = await conflicts();
    expect((await call("/admin/to-fix/not-a-conflict", { id }, cookies["member-maya"])).status).toBe(403);
    await read("/admin/to-fix/not-a-conflict", { id });
    expect(await conflicts()).toEqual([]);
    const audits = await env.OPERATIONS_DB.prepare("SELECT action, target_id FROM admin_audit").all();
    expect(audits.results).toEqual([{ action: "conflict.dismiss", target_id: id }]);
  });

  it("rewrites the side the admin picks from the other one only, and adds it to the draft with no question to answer", async () => {
    await vendorsAndSecurity();
    const [{ id }] = await conflicts();
    reply = JSON.stringify({ passage: 1, old: "each quarter", new: "for every account", sources: [1] });
    const target = { documentId: VENDORS, question: null, conflictId: id };
    const fix = await read<SuggestFixResponse>("/admin/to-fix/suggest", target);
    expect(fix).toMatchObject({
      route: "edit",
      before: VENDOR_LINE,
      after: "The approved vendor list is reviewed for every account.",
      sources: [{ documentId: SECURITY, title: "Security Basics", readers: { kind: "everyone" } }],
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("Reviews happen each quarter or never");

    const added = await read<FixAddedResponse>("/admin/to-fix/fix", { ...target, at: fix.at, before: fix.before, after: fix.after, idempotencyKey: "k-conflict" });
    expect(added.documentId).toBe(VENDORS);
    expect(await env.OPERATIONS_DB.prepare("SELECT COUNT(*) AS n FROM question_fixes").first()).toEqual({ n: 0 });
    // Its document is in the draft, so the row only waits.
    expect(await read<ToFixSummaryResponse>("/admin/to-fix/summary")).toMatchObject({ conflicts: 0 });

    for (const bad of [{ ...target, documentId: "doc-public-handbook" }, { ...target, conflictId: "cf-nowhere" }]) {
      expect((await call("/admin/to-fix/suggest", bad)).status).toBe(404);
    }
    for (const bad of [{ ...target, question: "And a question?" }, { ...target, conflictId: null }]) {
      expect((await call("/admin/to-fix/suggest", bad)).status).toBe(400);
    }
  });
});

describe("asking for a check", () => {
  it("queues one for the library with the admin's own rights, and shows it on To fix", async () => {
    const { check } = await read<StartCheckResponse>("/admin/to-fix/check", { draftId: null });
    expect(check).toMatchObject({ status: "running", partial: false });
    expect(jobs).toHaveLength(1);
    expect(await getConflictScan(corpus, jobs[0])).toMatchObject({
      scope: "library",
      generationId: activeId,
      principal: { userId: "member-jordan", roles: ["admin"], departments: ["operations"] },
    });
    expect((await read<ToFixResponse>("/admin/to-fix")).check).toMatchObject({ status: "running" });
    const second = await call("/admin/to-fix/check", { draftId: null });
    expect(second.status).toBe(409);
    expect(await second.json()).toMatchObject({ message: "A check is already running. Try again in a few minutes." });
    expect((await call("/admin/to-fix/check", { draftId: null }, cookies["member-maya"])).status).toBe(403);
  });

  it("doesn't leave a check running that never reached the queue", async () => {
    failQueue = true;
    expect((await call("/admin/to-fix/check", { draftId: null })).status).toBeGreaterThanOrEqual(500);
    failQueue = false;
    expect((await read<StartCheckResponse>("/admin/to-fix/check", { draftId: null })).check.status).toBe("running");
  });

  it("checks a draft once its own checks passed, and shows only what its documents bring", async () => {
    const draft = activeId;
    const url = `/admin/to-fix/draft-check?draft=${draft}`;
    // The seeded generation stands in for a draft that holds a new vendor list.
    await env.CORPUS_DB.batch([
      env.CORPUS_DB.prepare("INSERT INTO drafts (generation_id, kind, created_by, created_at) VALUES (?, 'upload', 'member-jordan', 1)").bind(draft),
      env.CORPUS_DB.prepare(
        `INSERT INTO upload_batches (id, generation_id, idempotency_key, access_scope, allowed_roles, allowed_departments, created_by, created_at)
         VALUES ('ub-dc', ?, 'k-dc', 'department', '[]', '["operations"]', 'member-jordan', 1)`,
      ).bind(draft),
      env.CORPUS_DB.prepare(
        `INSERT INTO upload_files (id, batch_id, file_name, byte_size, document_id, stage, created_at, updated_at)
         VALUES ('uf-dc', 'ub-dc', 'vendor-list.md', 1, ?, 'ready', 1, 1)`,
      ).bind(VENDORS),
    ]);
    await vendorsAndSecurity();
    await clash(["doc-public-handbook", "Leave note"], [SECURITY, "password manager"], "An older disagreement");
    expect(await read<DraftCheckResponse>(url)).toEqual({ check: null, conflicts: [] });
    expect((await call("/admin/to-fix/check", { draftId: draft })).status).toBe(409);

    await env.CORPUS_DB.batch([
      env.CORPUS_DB.prepare("UPDATE corpus_generations SET state = 'ready' WHERE id = ?").bind(draft),
      env.CORPUS_DB.prepare(
        "INSERT INTO draft_checks (generation_id, status, reconciled, acl_leaks, started_at, finished_at) VALUES (?, 'passed', 1, 0, 1, 9)",
      ).bind(draft),
    ]);
    try {
      await read<StartCheckResponse>("/admin/to-fix/check", { draftId: draft });
      // The page asks each time it opens; the draft is still checked once.
      await read<StartCheckResponse>("/admin/to-fix/check", { draftId: draft });
      expect(jobs).toHaveLength(1);
      const { check, conflicts: found } = await read<DraftCheckResponse>(url);
      expect(check).toMatchObject({ status: "running" });
      expect(found.map(({ difference }) => difference)).toEqual(["Reviews happen each quarter or never"]);
      expect((await call(url, undefined, cookies["member-maya"])).status).toBe(403);
      // The evidence is only in the draft, so To fix must not link it as a live document.
      const [{ id }] = found;
      const fix = await read<SuggestFixResponse>("/admin/to-fix/suggest", { documentId: SECURITY, question: null, conflictId: id });
      expect(fix.sources).toEqual([expect.objectContaining({ documentId: VENDORS, inDraft: true })]);
      // A draft that changed was checked again, so this result no longer speaks for it.
      await env.CORPUS_DB.prepare("UPDATE draft_checks SET finished_at = 10 WHERE generation_id = ?").bind(draft).run();
      expect((await read<DraftCheckResponse>(url)).check).toBeNull();
    } finally {
      await env.CORPUS_DB.prepare("UPDATE corpus_generations SET state = 'active' WHERE id = ?").bind(draft).run();
    }
  });
});
