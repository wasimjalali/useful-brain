import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import worker from "../src";
import { aclGroupKey } from "../../../src/lib/acl/acl-group";
import type {
  DocumentChangeResponse,
  DraftActionResponse,
  DraftDocumentResponse,
  ReindexResponse,
  RollbackResponse,
  SourcesResponse,
  UploadCreated,
  UploadReaders,
  UploadStatus,
} from "../../../src/lib/contracts/sources";
import { DRAFT_CHECKS_PER_DAY } from "../../../src/lib/ingest/draft-checks";
import { requestRecheck } from "../../../src/lib/store/draft-actions";
import type { SqlExecutor } from "../../../src/lib/store/corpus-d1";
import { generationNamespace } from "../../../src/lib/ingest/digests";
import { readersToAcl, uploadDocumentId } from "../../../src/lib/ingest/upload-validation";
import { MODELS } from "../../../src/lib/models/models";
import { activeGenerationId, ensureDraftGeneration, promoteGeneration } from "../../../src/lib/store/corpus-d1";
import { claimDiscard, draftRevision, ensureOpenDraft, failDraft, markJobPublished, OLD_MODEL_DRAFT } from "../../../src/lib/store/drafts";
import { finishSync } from "../../../src/lib/store/connector-syncs";
import { createUploadBatch, UploadDatesNeededError } from "../../../src/lib/store/uploads";
import { DISCARD_GRACE_MS, finalizeDocument, UPLOADS_SOURCE_ID, writeDocumentChunks } from "../../../src/lib/ingest/draft-index";
import { KEPT_GENERATIONS } from "../../../src/lib/ingest/old-generations";
import { runSourcesMaintenance } from "../src/routes/admin-sources";
import { seedCorpus, seedPersonas, seedPrincipals, CORPUS_DOCUMENT_IDS, type PersonaId } from "./seed";

const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;

type Sent = { jobId: string; idempotencyKey: string };
let sent: Sent[] = [];
/** Upload file rows that already existed in D1 when each message reached the queue. */
let rowsAtSend: number[] = [];
let deletedVectors: string[] = [];
let failQueue = false;
/** When set, sends of the jobs it matches fail (one job down, the others fine). */
let failJob: ((jobId: string) => boolean) | null = null;
/** When set, runs before the statement with matching SQL executes (once per call). */
let beforeStatement: ((sql: string) => Promise<void>) | null = null;

const fakeQueue = {
  async send(message: Sent) {
    if (failQueue || failJob?.(message.jobId)) {
      throw new Error("queue down");
    }
    const row = await env.CORPUS_DB.prepare("SELECT COUNT(*) AS n FROM upload_files").first<{ n: number }>();
    rowsAtSend.push(row?.n ?? 0);
    sent.push(message);
  },
};

type Statement = ReturnType<typeof env.CORPUS_DB.prepare>;

/** Wraps the corpus binding so a test can interleave another writer right before a statement runs. */
function racingDb() {
  const meta = new WeakMap<object, { real: Statement; sql: string }>();
  const wrap = (statement: Statement, sql: string): Statement => {
    const hook = async () => {
      await beforeStatement?.(sql);
    };
    const wrapped = {
      bind: (...values: unknown[]) => wrap(statement.bind(...(values as never[])), sql),
      run: async () => {
        await hook();
        return statement.run();
      },
      first: async (...args: unknown[]) => {
        await hook();
        return (statement.first as (...a: unknown[]) => Promise<unknown>)(...args);
      },
      all: async () => {
        await hook();
        return statement.all();
      },
    } as unknown as Statement;
    meta.set(wrapped as object, { real: statement, sql });
    return wrapped;
  };
  return {
    prepare: (sql: string) => wrap(env.CORPUS_DB.prepare(sql), sql),
    batch: async (statements: Statement[]) => {
      for (const statement of statements) {
        await beforeStatement?.(meta.get(statement as object)?.sql ?? "");
      }
      return env.CORPUS_DB.batch(statements.map((statement) => meta.get(statement as object)?.real ?? statement));
    },
  };
}

/** Vectors the fake index holds, by id. Empty unless a test puts some in. */
let indexVectors = new Map<string, { id: string; namespace: string; values: number[] }>();

const fakeVectorize = {
  async deleteByIds(ids: string[]) {
    deletedVectors.push(...ids);
    return { mutationId: `del-${deletedVectors.length}` };
  },
  async getByIds(ids: string[]) {
    return ids.flatMap((id) => (indexVectors.has(id) ? [indexVectors.get(id)!] : []));
  },
};

const sessionEnv = {
  ...env,
  IDENTITY_MODE: "session",
  LOOPBACK_RUNTIME: "false",
  LOOPBACK_SUBJECT: "",
  INGEST_QUEUE: fakeQueue,
  VECTORIZE: fakeVectorize,
} as unknown as typeof env;

async function call(
  path: string,
  cookie: string | undefined,
  init: { method?: string; json?: unknown; body?: Uint8Array; length?: number } = {},
): Promise<Response> {
  const ctx = createExecutionContext();
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  let body: BodyInit | undefined;
  if (init.json !== undefined) {
    body = JSON.stringify(init.json);
    headers["content-type"] = "application/json";
  } else if (init.body) {
    body = init.body;
    headers["content-length"] = String(init.length ?? init.body.byteLength);
  }
  const response = await worker.fetch(
    new IncomingRequest(`https://brain.internal${path}`, {
      method: init.method ?? (body === undefined ? "GET" : "POST"),
      headers,
      body,
    }),
    beforeStatement ? ({ ...sessionEnv, CORPUS_DB: racingDb() } as unknown as typeof env) : sessionEnv,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

let cookies: Record<PersonaId, string>;
let activeId: string;

async function resetPipeline() {
  await env.CORPUS_DB.batch([
    env.CORPUS_DB.prepare("DELETE FROM upload_files"),
    env.CORPUS_DB.prepare("DELETE FROM upload_batches"),
    env.CORPUS_DB.prepare("DELETE FROM draft_checks"),
    env.CORPUS_DB.prepare("DELETE FROM drafts"),
    env.CORPUS_DB.prepare("DELETE FROM draft_actions"),
    // A test that promotes a draft must not leak the new pointer into the next one.
    env.CORPUS_DB.prepare("UPDATE corpus_state SET active_generation_id = ? WHERE singleton = 1").bind(activeId),
    env.CORPUS_DB.prepare("UPDATE corpus_generations SET state = 'active' WHERE id = ?").bind(activeId),
    env.CORPUS_DB.prepare("UPDATE corpus_generations SET state = 'archived' WHERE state = 'active' AND id <> ?").bind(activeId),
  ]);
  sent = [];
  rowsAtSend = [];
  deletedVectors = [];
  indexVectors = new Map();
  failQueue = false;
  failJob = null;
  beforeStatement = null;
}

beforeAll(async () => {
  await seedPrincipals();
  cookies = await seedPersonas();
  activeId = (await seedCorpus()).generationId;
});

beforeEach(resetPipeline);

/** Stops the clock, so a run that starts just before midnight UTC stays on one day. */
const stopClock = () => vi.useFakeTimers({ toFake: ["Date"] });
afterEach(() => {
  vi.useRealTimers();
});

const admin = () => cookies["member-jordan"];
const member = () => cookies["member-maya"];

/** Promote or discard as an admin whose page shows the draft as it is now, or as it was at `revision`. */
async function draftStep(id: string, step: "promote" | "discard", revision?: number): Promise<Response> {
  const seen = revision ?? (await draftRevision(env.CORPUS_DB as never, id));
  return call(`/admin/drafts/${id}/${step}`, admin(), { json: { revision: seen } });
}

const baseBody = (overrides: Record<string, unknown> = {}) => ({
  readers: { kind: "departments", names: ["hr"] },
  idempotencyKey: `key-${crypto.randomUUID()}`,
  files: [{ name: "Leave Policy.md", size: 20 }],
  ...overrides,
});

async function createBatch(overrides: Record<string, unknown> = {}): Promise<UploadCreated> {
  const response = await call("/admin/uploads", admin(), { json: baseBody(overrides) });
  expect(response.status).toBe(200);
  return (await response.json()) as UploadCreated;
}

/** The draft as a finished check run leaves it. */
async function checkedDraft(generationId: string, state: string): Promise<void> {
  await env.CORPUS_DB.batch([
    env.CORPUS_DB.prepare("UPDATE corpus_generations SET state = ? WHERE id = ?").bind(state, generationId),
    env.CORPUS_DB.prepare("UPDATE drafts SET finalize_owner = 'upf-checker' WHERE generation_id = ?").bind(generationId),
    env.CORPUS_DB.prepare(
      "INSERT INTO draft_checks (generation_id, status, reconciled, acl_leaks, started_at) VALUES (?, 'passed', 1, 0, 1)",
    ).bind(generationId),
  ]);
}

const openDraftId = async () =>
  (await env.CORPUS_DB.prepare("SELECT generation_id FROM drafts WHERE closed_at IS NULL").first<{ generation_id: string }>())!.generation_id;

const draftNow = (generationId: string) =>
  env.CORPUS_DB.prepare(
    `SELECT g.state, d.finalize_owner, (SELECT COUNT(*) FROM draft_checks c WHERE c.generation_id = g.id) AS checks
     FROM corpus_generations g JOIN drafts d ON d.generation_id = g.id WHERE g.id = ?`,
  )
    .bind(generationId)
    .first();

const bytes = (length: number) => new TextEncoder().encode("x".repeat(length));

describe("admin gate", () => {
  const routes: Array<[string, string, Record<string, unknown>?]> = [
    ["POST", "/admin/uploads", { json: baseBody() }],
    ["PUT", "/admin/uploads/ub-x/files/uf-x", { body: bytes(5) }],
    ["GET", "/admin/uploads/ub-x"],
    ["GET", "/admin/sources"],
    ["GET", "/admin/sources/summary"],
    ["POST", "/admin/drafts/g-x/promote", {}],
    ["POST", "/admin/drafts/g-x/discard", {}],
    ["POST", "/admin/reindex", {}],
    ["GET", "/admin/drafts/g-x/documents/doc-x"],
    ["POST", "/admin/drafts/g-x/recheck", {}],
    ["POST", "/admin/documents/doc-public-handbook/remove", {}],
    ["POST", "/admin/documents/doc-public-handbook/readers", { json: { readers: { kind: "everyone" } } }],
    ["POST", "/admin/generations/g-x/rollback", {}],
  ];

  it.each(routes)("%s %s answers 401 with no session and 403 for a member", async (method, path, init) => {
    const anonymous = await call(path, undefined, { method, ...(init as object) });
    expect(anonymous.status).toBe(401);
    const asMember = await call(path, member(), { method, ...(init as object) });
    expect(asMember.status).toBe(403);
  });

  it("creates nothing for a member who tries", async () => {
    await call("/admin/uploads", member(), { json: baseBody() });
    await call("/admin/documents/doc-public-handbook/remove", member(), { method: "POST" });
    await call("/admin/documents/doc-public-handbook/readers", member(), { json: { readers: { kind: "everyone" } } });
    await call(`/admin/generations/${activeId}/rollback`, member(), { method: "POST" });
    const drafts = await env.CORPUS_DB.prepare("SELECT COUNT(*) AS n FROM drafts").first<{ n: number }>();
    expect(drafts?.n).toBe(0);
    const actions = await env.CORPUS_DB.prepare("SELECT COUNT(*) AS n FROM draft_actions").first<{ n: number }>();
    expect(actions?.n).toBe(0);
    expect(sent).toEqual([]);
    expect(await activeGenerationId(env.CORPUS_DB as never)).toBe(activeId);
  });
});

describe("POST /admin/uploads validation", () => {
  const invalid: Array<[string, Record<string, unknown>]> = [
    ["unsupported type", { files: [{ name: "run.exe", size: 10 }] }],
    ["html", { files: [{ name: "page.html", size: 10 }] }],
    ["over 25 MB", { files: [{ name: "big.pdf", size: 25 * 1024 * 1024 + 1 }] }],
    ["path in name", { files: [{ name: "../x.md", size: 10 }] }],
    ["no files", { files: [] }],
    ["unknown department", { readers: { kind: "departments", names: ["pirates"] } }],
    ["admin role", { readers: { kind: "roles", names: ["admin"] } }],
    ["empty names", { readers: { kind: "roles", names: [] } }],
    ["private readers", { readers: { kind: "private" } }],
    ["bad key", { idempotencyKey: "has spaces" }],
    ["a day that doesn't exist", { dates: { effectiveDate: "2026-02-30", reviewBy: null } }],
    ["one date without the other", { dates: { effectiveDate: "2026-02-01" } }],
    ["an unknown choice for replaced dates", { replacedDates: "merge" }],
  ];

  it.each(invalid)("rejects %s and creates no draft, batch or job", async (_label, overrides) => {
    const response = await call("/admin/uploads", admin(), { json: baseBody(overrides) });
    expect(response.status).toBe(400);
    for (const table of ["drafts", "upload_batches", "upload_files"]) {
      const row = await env.CORPUS_DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>();
      expect(row?.n).toBe(0);
    }
    expect(sent).toEqual([]);
  });

  it("rejects non-JSON and oversized bodies", async () => {
    const ctx = createExecutionContext();
    const bad = await worker.fetch(
      new IncomingRequest("https://brain.internal/admin/uploads", {
        method: "POST",
        headers: { cookie: admin() },
        body: "not json{",
      }),
      sessionEnv,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    expect(bad.status).toBe(400);
  });
});

describe("POST /admin/uploads", () => {
  it("maps readers to access scope and creates one draft, one job and the file rows", async () => {
    const created = await createBatch({
      readers: { kind: "departments", names: ["hr", "finance"] },
      files: [
        { name: "a.pdf", size: 10 },
        { name: "b.docx", size: 11 },
      ],
    });
    expect(created.files.map((file) => file.name)).toEqual(["a.pdf", "b.docx"]);
    const batch = await env.CORPUS_DB.prepare(
      "SELECT generation_id, access_scope, allowed_roles, allowed_departments FROM upload_batches WHERE id = ?",
    )
      .bind(created.batchId)
      .first<{ generation_id: string; access_scope: string; allowed_roles: string; allowed_departments: string }>();
    expect(batch).toMatchObject({
      access_scope: "department",
      allowed_roles: "[]",
      allowed_departments: '["finance","hr"]',
    });
    const draft = await env.CORPUS_DB.prepare(
      "SELECT kind, base_generation_id, closed_at FROM drafts WHERE generation_id = ?",
    )
      .bind(batch!.generation_id)
      .first<Record<string, unknown>>();
    expect(draft).toEqual({ kind: "upload", base_generation_id: activeId, closed_at: null });
    // The draft job and the batch's delivery-expiry job are enqueued once, with identifiers only.
    expect(sent).toEqual([
      { jobId: batch!.generation_id, idempotencyKey: batch!.generation_id },
      { jobId: created.batchId, idempotencyKey: created.batchId },
    ]);
    // The ACL group a worker will compute from this row matches the selection.
    const key = await aclGroupKey({
      accessScope: "department",
      allowedRoles: [],
      allowedDepartments: JSON.parse(batch!.allowed_departments) as string[],
      ownerUserId: "",
    });
    expect(key).toBe(
      await aclGroupKey({ accessScope: "department", allowedRoles: [], allowedDepartments: ["hr", "finance"], ownerUserId: "" }),
    );
  });

  it("maps everyone to public and roles to role scope", async () => {
    const everyone = await createBatch({ readers: { kind: "everyone" }, files: [{ name: "x.md", size: 5 }] });
    const roles = await createBatch({
      readers: { kind: "roles", names: ["manager", "director"] },
      files: [{ name: "y.md", size: 5 }],
    });
    const rows = await env.CORPUS_DB.prepare(
      "SELECT id, access_scope, allowed_roles, allowed_departments FROM upload_batches WHERE id IN (?, ?)",
    )
      .bind(everyone.batchId, roles.batchId)
      .all<{ id: string; access_scope: string; allowed_roles: string; allowed_departments: string }>();
    const byId = Object.fromEntries(rows.results.map((row) => [row.id, row]));
    expect(byId[everyone.batchId]).toMatchObject({ access_scope: "public", allowed_roles: "[]", allowed_departments: "[]" });
    expect(byId[roles.batchId]).toMatchObject({ access_scope: "role", allowed_roles: '["director","manager"]', allowed_departments: "[]" });
  });

  it("is idempotent per key: same files return the same ids, different files are refused", async () => {
    const body = baseBody({ idempotencyKey: "idem-key-1" });
    const first = (await (await call("/admin/uploads", admin(), { json: body })).json()) as UploadCreated;
    const second = (await (await call("/admin/uploads", admin(), { json: body })).json()) as UploadCreated;
    expect(second).toEqual(first);
    const different = await call("/admin/uploads", admin(), {
      json: { ...body, files: [{ name: "other.md", size: 3 }] },
    });
    expect(different.status).toBe(400);
    const counts = await env.CORPUS_DB.prepare(
      "SELECT (SELECT COUNT(*) FROM upload_batches) AS batches, (SELECT COUNT(*) FROM drafts) AS drafts",
    ).first<{ batches: number; drafts: number }>();
    expect(counts).toEqual({ batches: 1, drafts: 1 });
    expect(sent).toHaveLength(2);
  });

  it("binds a key to the whole request: readers, sizes and creator cannot change on replay", async () => {
    const body = baseBody({
      idempotencyKey: "idem-bound-1",
      readers: { kind: "everyone" },
      files: [{ name: "a.md", size: 10 }],
    });
    const first = (await (await call("/admin/uploads", admin(), { json: body })).json()) as UploadCreated;
    // Same key, narrower readers: the original (public) batch must not be handed back.
    for (const changed of [
      { ...body, readers: { kind: "departments", names: ["hr"] } },
      { ...body, readers: { kind: "roles", names: ["manager"] } },
      { ...body, files: [{ name: "a.md", size: 11 }] },
    ]) {
      expect((await call("/admin/uploads", admin(), { json: changed })).status).toBe(400);
    }
    expect((await (await call("/admin/uploads", admin(), { json: body })).json()) as UploadCreated).toEqual(first);
    // Another creator replaying the key is refused at the store, too.
    const batch = await env.CORPUS_DB.prepare("SELECT generation_id FROM upload_batches WHERE id = ?")
      .bind(first.batchId)
      .first<{ generation_id: string }>();
    await expect(
      createUploadBatch(env.CORPUS_DB as never, {
        generationId: batch!.generation_id,
        createdBy: "someone-else",
        acl: readersToAcl({ kind: "everyone" }),
        idempotencyKey: "idem-bound-1",
        files: [{ name: "a.md", size: 10 }],
      }),
    ).rejects.toThrow();
    // Order of files does not matter for the same request.
    const two = baseBody({
      idempotencyKey: "idem-bound-2",
      files: [
        { name: "x.md", size: 1 },
        { name: "y.md", size: 2 },
      ],
    });
    const created = (await (await call("/admin/uploads", admin(), { json: two })).json()) as UploadCreated;
    const reordered = (await (
      await call("/admin/uploads", admin(), { json: { ...two, files: [...(two.files as object[])].reverse() } })
    ).json()) as UploadCreated;
    expect(reordered.batchId).toBe(created.batchId);
    expect(reordered.files.map((file) => file.name)).toEqual(["y.md", "x.md"]);
  });

  it("binds a key to the dates too: a retry with another date, or another choice for replaced ones, is refused", async () => {
    const dates = { effectiveDate: "2026-03-01", reviewBy: "2027-03-01" };
    const body = baseBody({ idempotencyKey: "idem-dates-1", dates, replacedDates: "keep" });
    const first = (await (await call("/admin/uploads", admin(), { json: body })).json()) as UploadCreated;
    for (const changed of [
      { ...body, dates: { ...dates, effectiveDate: "2026-03-02" } },
      { ...body, dates: { ...dates, reviewBy: null } },
      { ...body, dates: undefined },
      { ...body, replacedDates: "replace" },
      { ...body, replacedDates: undefined },
    ]) {
      expect((await call("/admin/uploads", admin(), { json: changed })).status).toBe(400);
    }
    expect((await (await call("/admin/uploads", admin(), { json: body })).json()) as UploadCreated).toEqual(first);
    const stored = await env.CORPUS_DB.prepare("SELECT effective_date, review_by, replaced_dates FROM upload_batches").all();
    expect(stored.results).toEqual([{ effective_date: "2026-03-01", review_by: "2027-03-01", replaced_dates: "keep" }]);
  });

  it("replaying a batch whose draft is gone returns the original result and creates nothing", async () => {
    const body = baseBody({ idempotencyKey: "idem-done-1" });
    const first = (await (await call("/admin/uploads", admin(), { json: body })).json()) as UploadCreated;
    const draft = await env.CORPUS_DB.prepare("SELECT generation_id FROM drafts").first<{ generation_id: string }>();
    expect((await draftStep(draft!.generation_id, "discard")).status).toBe(200);
    const sentBefore = sent.length;
    const replay = await call("/admin/uploads", admin(), { json: body });
    expect(replay.status).toBe(200);
    expect((await replay.json()) as UploadCreated).toEqual(first);
    const counts = await env.CORPUS_DB.prepare(
      "SELECT (SELECT COUNT(*) FROM drafts) AS drafts, (SELECT COUNT(*) FROM corpus_generations) AS generations, (SELECT COUNT(*) FROM drafts WHERE closed_at IS NULL) AS open",
    ).first<{ drafts: number; generations: number; open: number }>();
    expect(counts?.drafts).toBe(1);
    expect(counts?.open).toBe(0);
    expect(sent).toHaveLength(sentBefore);
  });

  it("persists the batch and its files before the draft job reaches the queue", async () => {
    await createBatch({ files: [{ name: "a.md", size: 5 }, { name: "b.md", size: 6 }] });
    expect(sent).toHaveLength(2);
    expect(rowsAtSend).toEqual([2, 2]);
    const draft = await env.CORPUS_DB.prepare("SELECT job_enqueued_at FROM drafts").first<{ job_enqueued_at: number | null }>();
    expect(draft?.job_enqueued_at).not.toBeNull();
  });

  it("recovers a draft whose job was never published (crash after the database write)", async () => {
    // The request died after the rows committed and before the queue send.
    const generation = await ensureOpenDraft(env.CORPUS_DB as never, { kind: "upload", createdBy: "member-jordan" });
    const lost = await createUploadBatch(env.CORPUS_DB as never, {
      generationId: generation.draft.generationId,
      createdBy: "member-jordan",
      acl: readersToAcl({ kind: "departments", names: ["hr"] }),
      idempotencyKey: "idem-crash-1",
      files: [{ name: "lost.md", size: 5 }],
    });
    expect(sent).toEqual([]);
    const pending = await env.CORPUS_DB.prepare("SELECT job_enqueued_at FROM drafts").first<{ job_enqueued_at: number | null }>();
    expect(pending?.job_enqueued_at).toBeNull();
    // The admin retries with the same key.
    const retry = await call("/admin/uploads", admin(), {
      json: { readers: { kind: "departments", names: ["hr"] }, idempotencyKey: "idem-crash-1", files: [{ name: "lost.md", size: 5 }] },
    });
    expect(retry.status).toBe(200);
    expect((await retry.json()) as UploadCreated).toEqual(lost);
    expect(sent).toEqual([
      { jobId: generation.draft.generationId, idempotencyKey: generation.draft.generationId },
      { jobId: lost.batchId, idempotencyKey: lost.batchId },
    ]);
    // Nothing is published twice.
    await call("/admin/uploads", admin(), {
      json: { readers: { kind: "departments", names: ["hr"] }, idempotencyKey: "idem-crash-1", files: [{ name: "lost.md", size: 5 }] },
    });
    expect(sent).toHaveLength(2);
  });

  it("puts a second batch into the same single draft without a second draft job", async () => {
    await createBatch();
    await createBatch({ files: [{ name: "second.md", size: 5 }] });
    const drafts = await env.CORPUS_DB.prepare("SELECT COUNT(*) AS n FROM drafts").first<{ n: number }>();
    expect(drafts?.n).toBe(1);
    const draft = await env.CORPUS_DB.prepare("SELECT generation_id FROM drafts").first<{ generation_id: string }>();
    expect(sent.filter((message) => message.jobId === draft!.generation_id)).toHaveLength(1);
    expect(sent).toHaveLength(3);
  });

  it("refuses a second upload of a document the open draft already has, with a reason the admin can read", async () => {
    await createBatch({ files: [{ name: "Leave Policy.md", size: 20 }] });
    sent = [];
    const response = await call("/admin/uploads", admin(), {
      json: baseBody({ files: [{ name: "other.md", size: 5 }, { name: "leave policy.MD", size: 30 }] }),
    });
    expect(response.status).toBe(400);
    const body = (await response.json()) as { code: string; reason: string; message: string };
    expect(body).toMatchObject({ code: "VALIDATION_FAILED", reason: "DOCUMENT_IN_DRAFT" });
    expect(body.message).toContain("leave policy.MD");
    // Nothing of the refused batch was written or queued.
    const counts = await env.CORPUS_DB.prepare(
      "SELECT (SELECT COUNT(*) FROM upload_batches) AS batches, (SELECT COUNT(*) FROM upload_files) AS files",
    ).first<{ batches: number; files: number }>();
    expect(counts).toEqual({ batches: 1, files: 1 });
    expect(sent).toEqual([]);
  });

  it("accepts the document again once its earlier upload failed", async () => {
    const first = await createBatch({ files: [{ name: "Leave Policy.md", size: 20 }] });
    await env.CORPUS_DB.prepare("UPDATE upload_files SET stage = 'failed', error_code = 'CORRUPT_FILE' WHERE id = ?")
      .bind(first.files[0].id)
      .run();
    const again = await createBatch({ files: [{ name: "Leave Policy.md", size: 25 }] });
    expect(again.batchId).not.toBe(first.batchId);
  });

  it("lets only one of two racing uploads of the same document into the draft", async () => {
    await createBatch({ files: [{ name: "warmup.md", size: 5 }] });
    const draft = await env.CORPUS_DB.prepare("SELECT generation_id FROM drafts").first<{ generation_id: string }>();
    let raced = false;
    // Another admin's batch for the same file commits between this request's checks and its insert.
    beforeStatement = async (sql) => {
      if (!raced && /INSERT INTO upload_batches/.test(sql)) {
        raced = true;
        await createUploadBatch(env.CORPUS_DB as never, {
          generationId: draft!.generation_id,
          createdBy: "member-jordan",
          acl: readersToAcl({ kind: "everyone" }),
          idempotencyKey: "idem-race-winner",
          files: [{ name: "Handbook.md", size: 9 }],
        });
      }
    };
    const response = await call("/admin/uploads", admin(), { json: baseBody({ files: [{ name: "handbook.md", size: 7 }] }) });
    beforeStatement = null;
    expect(raced).toBe(true);
    expect(response.status).toBe(400);
    const holders = await env.CORPUS_DB.prepare(
      "SELECT COUNT(*) AS n FROM upload_files WHERE lower(file_name) = 'handbook.md'",
    ).first<{ n: number }>();
    expect(holders?.n).toBe(1);
  });

  it.each(["reconciling", "ready"])("takes new files while the draft is %s, and drops its check result", async (state) => {
    await createBatch();
    const generationId = await openDraftId();
    await checkedDraft(generationId, state);
    expect((await call("/admin/uploads", admin(), { json: baseBody({ files: [{ name: "Another.md", size: 20 }] }) })).status).toBe(200);
    expect(await draftNow(generationId)).toEqual({ state: "indexing", finalize_owner: null, checks: 0 });
    // It can't go live on the old result.
    expect((await draftStep(generationId, "promote")).status).toBe(400);
    expect(await activeGenerationId(env.CORPUS_DB as never)).toBe(activeId);
  });

  it("a refused upload leaves a checked draft as it was", async () => {
    const files = [{ name: "Leave Policy.md", size: 20 }];
    await createBatch({ files });
    const generationId = await openDraftId();
    await checkedDraft(generationId, "ready");
    expect((await call("/admin/uploads", admin(), { json: baseBody({ files }) })).status).toBe(400);
    expect(await draftNow(generationId)).toEqual({ state: "ready", finalize_owner: "upf-checker", checks: 1 });
  });

  it("fails the draft it just created if the job cannot be queued", async () => {
    failQueue = true;
    const response = await call("/admin/uploads", admin(), { json: baseBody() });
    expect(response.status).toBeGreaterThanOrEqual(500);
    const draft = await env.CORPUS_DB.prepare(
      "SELECT d.closed_at, g.state, g.error_code FROM drafts d JOIN corpus_generations g ON g.id = d.generation_id",
    ).first<{ closed_at: number | null; state: string; error_code: string }>();
    expect(draft?.state).toBe("failed");
    expect(draft?.error_code).toBe("ENQUEUE_FAILED");
    expect(draft?.closed_at).not.toBeNull();
    expect(await activeGenerationId(env.CORPUS_DB as never)).toBe(activeId);
  });
});

describe("an upload that replaces a document with dates", () => {
  const OLD = { effectiveDate: "2025-01-01", reviewBy: "2026-01-01" };
  const files = [{ name: "Travel Policy.md", size: 20 }, { name: "Brand New.md", size: 20 }];
  let documentId: string;

  beforeAll(async () => {
    documentId = await uploadDocumentId("Travel Policy.md");
    await env.CORPUS_DB.prepare(
      `INSERT INTO document_catalog (document_id, generation_id, title, access_scope, chunk_count, file_name, updated_at, effective_date, review_by)
       VALUES (?, ?, 'Travel Policy', 'public', 1, 'Travel Policy.md', 1, ?, ?)`,
    )
      .bind(documentId, activeId, OLD.effectiveDate, OLD.reviewBy)
      .run();
  });
  afterAll(async () => {
    await env.CORPUS_DB.prepare("DELETE FROM document_catalog WHERE document_id = ?").bind(documentId).run();
  });

  it.each([
    ["no dates", undefined],
    ["other dates", { effectiveDate: "2026-06-01", reviewBy: "2027-06-01" }],
    ["one of the two dates", { ...OLD, reviewBy: null }],
  ])("answers an upload with %s with the old dates, and creates nothing", async (_label, dates) => {
    const response = await call("/admin/uploads", admin(), { json: baseBody({ files, dates }) });
    expect(response.status).toBe(200);
    // Only the file that replaces a dated document is named.
    expect(await response.json()).toEqual({ datesNeeded: [{ name: "Travel Policy.md", ...OLD }] });
    for (const table of ["drafts", "upload_batches", "upload_files"]) {
      expect(await count(`SELECT COUNT(*) AS n FROM ${table}`), table).toBe(0);
    }
    expect(sent).toEqual([]);
  });

  it("goes ahead with the same key once the admin chose, and needs no choice when the dates are the same", async () => {
    const body = baseBody({ idempotencyKey: "dates-ask-1", files });
    expect(await (await call("/admin/uploads", admin(), { json: body })).json()).toHaveProperty("datesNeeded");
    const chosen = (await (await call("/admin/uploads", admin(), { json: { ...body, replacedDates: "replace" } })).json()) as UploadCreated;
    expect(chosen.files.map((file) => file.name)).toEqual(["Travel Policy.md", "Brand New.md"]);
    await resetPipeline();
    expect((await createBatch({ files, dates: OLD })).files).toHaveLength(2);
  });

  it("the store refuses it too, against the draft's own base, so a promotion in between can't slip past the question", async () => {
    const { draft } = await ensureOpenDraft(env.CORPUS_DB as never, { kind: "upload", createdBy: "member-jordan" });
    const attempt = createUploadBatch(env.CORPUS_DB as never, {
      generationId: draft.generationId,
      createdBy: "member-jordan",
      acl: readersToAcl({ kind: "everyone" }),
      idempotencyKey: "dates-store-1",
      files,
    });
    await expect(attempt).rejects.toBeInstanceOf(UploadDatesNeededError);
    expect(await count("SELECT COUNT(*) AS n FROM upload_batches")).toBe(0);
  });

  it("Sources shows the dates each document has, and the ones a file on its way will get", async () => {
    await createBatch({ files, dates: { effectiveDate: "2026-06-01", reviewBy: null }, replacedDates: "keep" });
    const view = (await (await call("/admin/sources", admin())).json()) as SourcesResponse;
    const byName = (fileName: string) => view.documents.find((document) => document.fileName === fileName);
    expect(byName("Travel Policy.md")).toMatchObject({ status: "draft", ...OLD });
    expect(byName("Brand New.md")).toMatchObject({ status: "draft", effectiveDate: "2026-06-01", reviewBy: null });
    expect(view.documents.find((document) => document.id === "doc-public-handbook")).toMatchObject({
      status: "active",
      effectiveDate: "2026-01-01",
      reviewBy: "2027-01-01",
    });
    await env.CORPUS_DB.prepare("UPDATE document_catalog SET review_by = '2026-09-09' WHERE document_id = 'doc-private-maya'").run();
    const again = (await (await call("/admin/sources", admin())).json()) as SourcesResponse;
    await env.CORPUS_DB.prepare("UPDATE document_catalog SET review_by = NULL WHERE document_id = 'doc-private-maya'").run();
    expect(again.documents.find((document) => document.id === "doc-private-maya")).toMatchObject({ effectiveDate: null, reviewBy: null });
  });
});

describe("PUT /admin/uploads/:batchId/files/:fileId", () => {
  it("streams the body into R2, keeps stage parsing and enqueues the file job", async () => {
    const created = await createBatch({ files: [{ name: "doc.md", size: 2048 }] });
    sent = [];
    const file = created.files[0];
    const payload = bytes(2048);
    const response = await call(`/admin/uploads/${created.batchId}/files/${file.id}`, admin(), {
      method: "PUT",
      body: payload,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, stage: "parsing" });
    const row = await env.CORPUS_DB.prepare("SELECT r2_key, stage FROM upload_files WHERE id = ?")
      .bind(file.id)
      .first<{ r2_key: string; stage: string }>();
    expect(row?.stage).toBe("parsing");
    const object = await env.SOURCES.get(row!.r2_key);
    expect(object?.size).toBe(2048);
    expect(sent).toEqual([{ jobId: file.id, idempotencyKey: file.id }]);
  });

  it("rejects a length that differs from the declared size and stores nothing", async () => {
    const created = await createBatch({ files: [{ name: "doc.md", size: 100 }] });
    sent = [];
    const file = created.files[0];
    const wrong = await call(`/admin/uploads/${created.batchId}/files/${file.id}`, admin(), {
      method: "PUT",
      body: bytes(99),
    });
    expect(wrong.status).toBe(400);
    const row = await env.CORPUS_DB.prepare("SELECT r2_key FROM upload_files WHERE id = ?").bind(file.id).first<{ r2_key: string | null }>();
    expect(row?.r2_key).toBeNull();
    expect(sent).toEqual([]);
  });

  it("removes the object when the body is shorter than its declared length", async () => {
    const created = await createBatch({ files: [{ name: "doc.md", size: 100 }] });
    const file = created.files[0];
    const short = await call(`/admin/uploads/${created.batchId}/files/${file.id}`, admin(), {
      method: "PUT",
      body: bytes(40),
      length: 100,
    });
    expect(short.status).toBe(400);
    const listed = await env.SOURCES.list({ prefix: "uploads/" });
    expect(listed.objects.filter((object) => object.key.endsWith(file.id))).toEqual([]);
  });

  it("returns 404 for an unknown file or a file from another batch, and 400 once it left parsing", async () => {
    const created = await createBatch({ files: [{ name: "doc.md", size: 10 }] });
    const other = await createBatch({ files: [{ name: "other.md", size: 10 }] });
    const unknown = await call(`/admin/uploads/${created.batchId}/files/uf-nope`, admin(), { method: "PUT", body: bytes(10) });
    expect(unknown.status).toBe(404);
    const crossed = await call(`/admin/uploads/${created.batchId}/files/${other.files[0].id}`, admin(), { method: "PUT", body: bytes(10) });
    expect(crossed.status).toBe(404);
    await env.CORPUS_DB.prepare("UPDATE upload_files SET stage = 'embedding' WHERE id = ?").bind(created.files[0].id).run();
    const late = await call(`/admin/uploads/${created.batchId}/files/${created.files[0].id}`, admin(), { method: "PUT", body: bytes(10) });
    expect(late.status).toBe(400);
  });

  it("refuses a body for a discarded draft", async () => {
    const created = await createBatch({ files: [{ name: "doc.md", size: 10 }] });
    const draft = await env.CORPUS_DB.prepare("SELECT generation_id FROM drafts").first<{ generation_id: string }>();
    const discard = await draftStep(draft!.generation_id, "discard");
    expect(discard.status).toBe(200);
    const response = await call(`/admin/uploads/${created.batchId}/files/${created.files[0].id}`, admin(), { method: "PUT", body: bytes(10) });
    expect(response.status).toBe(400);
  });

  async function putThatLosesTo(close: (generationId: string) => Promise<unknown>) {
    const created = await createBatch({ files: [{ name: "doc.md", size: 10 }] });
    const draft = await env.CORPUS_DB.prepare("SELECT generation_id FROM drafts").first<{ generation_id: string }>();
    sent = [];
    let closed = false;
    // The bytes are already in R2 when the draft closes, right before the object is attached.
    beforeStatement = async (sql) => {
      if (!closed && /SET r2_key/.test(sql)) {
        closed = true;
        await close(draft!.generation_id);
      }
    };
    const fileId = created.files[0].id;
    const response = await call(`/admin/uploads/${created.batchId}/files/${fileId}`, admin(), { method: "PUT", body: bytes(10) });
    beforeStatement = null;
    expect(closed).toBe(true);
    return { response, fileId, batchId: created.batchId };
  }

  it("rejects a body whose transfer finishes after a discard, removes the object and queues nothing", async () => {
    const { response, fileId, batchId } = await putThatLosesTo((id) => claimDiscard(env.CORPUS_DB as never, id));
    expect(response.status).toBe(400);
    const row = await env.CORPUS_DB.prepare("SELECT r2_key, stage, error_code FROM upload_files WHERE id = ?")
      .bind(fileId)
      .first<{ r2_key: string | null; stage: string; error_code: string | null }>();
    expect(row).toEqual({ r2_key: null, stage: "failed", error_code: "DRAFT_CLOSED" });
    const listed = await env.SOURCES.list({ prefix: "uploads/" });
    expect(listed.objects.filter((object) => object.key.endsWith(fileId))).toEqual([]);
    expect(sent).toEqual([]);
    // The status the dialog polls says why instead of parsing for ever.
    const status = (await (await call(`/admin/uploads/${batchId}`, admin())).json()) as UploadStatus;
    expect(status.files[0]).toMatchObject({ stage: "failed", errorMessage: "The draft was discarded before this file finished." });
  });

  it("rejects a body whose transfer finishes after the draft failed for another reason", async () => {
    const { response, fileId } = await putThatLosesTo((id) => failDraft(env.CORPUS_DB as never, id, "INDEX_UNAVAILABLE"));
    expect(response.status).toBe(400);
    const row = await env.CORPUS_DB.prepare("SELECT r2_key FROM upload_files WHERE id = ?").bind(fileId).first<{ r2_key: string | null }>();
    expect(row?.r2_key).toBeNull();
    const listed = await env.SOURCES.list({ prefix: "uploads/" });
    expect(listed.objects.filter((object) => object.key.endsWith(fileId))).toEqual([]);
    expect(sent).toEqual([]);
  });
});

describe("GET /admin/uploads/:batchId", () => {
  it("reports per-file stage and a human message from the closed error code", async () => {
    const created = await createBatch({
      files: [
        { name: "bomb.docx", size: 10 },
        { name: "fine.md", size: 10 },
        { name: "odd.md", size: 10 },
      ],
    });
    await env.CORPUS_DB.batch([
      env.CORPUS_DB.prepare("UPDATE upload_files SET stage = 'failed', error_code = 'ARCHIVE_TOO_LARGE' WHERE id = ?").bind(created.files[0].id),
      env.CORPUS_DB.prepare("UPDATE upload_files SET stage = 'embedding' WHERE id = ?").bind(created.files[1].id),
      env.CORPUS_DB.prepare("UPDATE upload_files SET stage = 'failed', error_code = 'made-up-code' WHERE id = ?").bind(created.files[2].id),
    ]);
    const status = (await (await call(`/admin/uploads/${created.batchId}`, admin())).json()) as UploadStatus;
    expect(status.files.map((file) => file.stage)).toEqual(["failed", "embedding", "failed"]);
    expect(status.files[0].errorMessage).toMatch(/expands to far more/);
    expect(status.files[1].errorMessage).toBeUndefined();
    // An unknown code never leaks through; it maps to the generic message.
    expect(status.files[2].errorMessage).toBe("Something went wrong while processing this file. Add it again.");
    expect((await call("/admin/uploads/ub-unknown", admin())).status).toBe(404);
  });
});

describe("GET /admin/sources", () => {
  it("the summary route carries the same active generation, and nothing else", async () => {
    const view = (await (await call("/admin/sources", admin())).json()) as SourcesResponse;
    const summary = await (await call("/admin/sources/summary", admin())).json();
    expect(summary).toEqual({ active: view.active });
  });

  it("says the live library is searched by words while another model made its vectors", async () => {
    const retrieval = async () => ((await (await call("/admin/sources", admin())).json()) as SourcesResponse).active!.retrieval;
    const relabel = (model: string) => env.CORPUS_DB.prepare("UPDATE corpus_generations SET embedding_model = ? WHERE id = ?").bind(model, activeId).run();
    await env.CORPUS_DB.prepare("INSERT INTO vector_mutations (generation_id, mutation_id, recorded_at) VALUES (?, 'm-retrieval-test', 1)").bind(activeId).run();
    try {
      expect(await retrieval()).toBe("hybrid");
      await relabel("some/older-model");
      expect(await retrieval()).toBe("keyword");
    } finally {
      await relabel(MODELS.embedding.id);
      await env.CORPUS_DB.prepare("DELETE FROM vector_mutations WHERE mutation_id = 'm-retrieval-test'").run();
    }
  });

  it("summarizes the active generation and hides private-owner titles", async () => {
    const view = (await (await call("/admin/sources", admin())).json()) as SourcesResponse;
    expect(view.active).toMatchObject({ id: activeId, documents: CORPUS_DOCUMENT_IDS.length, retrieval: "keyword" });
    expect(view.active!.chunks).toBeGreaterThan(0);
    expect(view.draft).toBeNull();
    expect(view.documents).toHaveLength(CORPUS_DOCUMENT_IDS.length);
    const privateRow = view.documents.find((document) => document.id === "doc-private-maya");
    expect(privateRow).toMatchObject({
      title: "Private document",
      fileName: "",
      department: null,
      readers: { kind: "private", names: [] },
      status: "active",
    });
    expect(privateRow!.chunks).toBeGreaterThan(0);
    // Neither the title nor the file name of the private document is exposed.
    expect(JSON.stringify(view)).not.toMatch(/Private Notes|maya-notes/);
    expect(view.documents.filter((document) => document.readers.kind === "private")).toHaveLength(1);
  });

  it("shows the draft with progress, new documents and failed files", async () => {
    const created = await createBatch({
      files: [
        { name: "Leave Policy.md", size: 10 },
        { name: "broken.docx", size: 10 },
      ],
    });
    await env.CORPUS_DB.batch([
      env.CORPUS_DB.prepare("UPDATE upload_files SET chunks_total = 58, chunks_embedded = 41, stage = 'embedding' WHERE id = ?").bind(created.files[0].id),
      env.CORPUS_DB.prepare("UPDATE upload_files SET stage = 'failed', error_code = 'NO_TEXT' WHERE id = ?").bind(created.files[1].id),
    ]);
    const view = (await (await call("/admin/sources", admin())).json()) as SourcesResponse;
    expect(view.draft).toMatchObject({
      kind: "upload",
      state: "building",
      embeddedChunks: 41,
      totalChunks: 58,
      documents: 1,
      failedFiles: 1,
    });
    const draftRow = view.documents.find((document) => document.status === "draft");
    expect(draftRow).toMatchObject({ title: "Leave Policy.md", chunks: 58, readers: { kind: "departments", names: ["hr"] } });
    const failedRow = view.documents.find((document) => document.status === "failed");
    expect(failedRow).toMatchObject({ title: "broken.docx" });
    expect(failedRow!.errorMessage).toMatch(/No readable text/);
    // Active documents stay listed as active while a draft is open.
    expect(view.documents.filter((document) => document.status === "active")).toHaveLength(CORPUS_DOCUMENT_IDS.length);
  });

  it("names the repository of a synced document, active or in the draft, and not an upload's source", async () => {
    await env.CORPUS_DB.prepare(
      "INSERT INTO sources (id, kind, display_name, config_json, created_at) VALUES ('src-gh-view', 'github', 'brightwell-synthetic/handbook', '{}', 1) ON CONFLICT(id) DO NOTHING",
    ).run();
    const activeSynced = CORPUS_DOCUMENT_IDS.find((id) => id !== "doc-private-maya")!;
    const original = await env.CORPUS_DB.prepare("SELECT source_id FROM documents WHERE id = ?")
      .bind(activeSynced)
      .first<{ source_id: string }>();
    await env.CORPUS_DB.prepare("UPDATE documents SET source_id = 'src-gh-view' WHERE id = ?").bind(activeSynced).run();
    try {
      await createBatch({ files: [{ name: "Leave Policy.md", size: 10 }] });
      const draft = await env.CORPUS_DB.prepare("SELECT generation_id FROM drafts").first<{ generation_id: string }>();
      await env.CORPUS_DB.batch([
        env.CORPUS_DB.prepare(
          `INSERT INTO upload_batches (id, generation_id, created_by, access_scope, idempotency_key, created_at, source_id)
           VALUES ('cs-view-batch', ?, 'member-jordan', 'public', 'cs-view-batch', 1, 'src-gh-view')`,
        ).bind(draft!.generation_id),
        env.CORPUS_DB.prepare(
          `INSERT INTO upload_files (id, batch_id, file_name, byte_size, document_id, stage, created_at, updated_at, source_path)
           VALUES ('sf-view', 'cs-view-batch', 'docs/deploys.md', 10, 'gh-view', 'parsing', 1, 1, 'docs/deploys.md')`,
        ),
      ]);
      const view = (await (await call("/admin/sources", admin())).json()) as SourcesResponse;
      const byId = new Map(view.documents.map((document) => [document.id, document]));
      expect(byId.get("gh-view")).toMatchObject({ fileName: "docs/deploys.md", source: "brightwell-synthetic/handbook", status: "draft" });
      expect(byId.get(activeSynced)).toMatchObject({ source: "brightwell-synthetic/handbook", status: "active" });
      const uploaded = view.documents.find((document) => document.title === "Leave Policy.md");
      expect(uploaded).toBeDefined();
      expect(uploaded).not.toHaveProperty("source");
      expect(view.documents.filter((document) => document.source)).toHaveLength(2);
    } finally {
      await env.CORPUS_DB.prepare("UPDATE documents SET source_id = ? WHERE id = ?").bind(original!.source_id, activeSynced).run();
    }
  });

  it("derives the draft state from the generation and its checks", async () => {
    await createBatch();
    const draft = await env.CORPUS_DB.prepare("SELECT generation_id FROM drafts").first<{ generation_id: string }>();
    const id = draft!.generation_id;
    const stateOf = async () =>
      ((await (await call("/admin/sources", admin())).json()) as SourcesResponse).draft!;
    const setGeneration = (state: string) =>
      env.CORPUS_DB.prepare("UPDATE corpus_generations SET state = ? WHERE id = ?").bind(state, id).run();
    await setGeneration("reconciling");
    expect((await stateOf()).state).toBe("checking");
    await env.CORPUS_DB.prepare("INSERT INTO draft_checks (generation_id, status, started_at) VALUES (?, 'paused', 1)").bind(id).run();
    expect((await stateOf()).state).toBe("checks_paused");
    for (const [minutes, slow] of [[9, undefined], [11, true]] as const) {
      await env.CORPUS_DB.prepare("UPDATE draft_checks SET status = 'running', started_at = ? WHERE generation_id = ?").bind(Date.now() - minutes * 60_000, id).run();
      const { state, slowChecks } = await stateOf();
      expect([state, slowChecks]).toEqual(["checking", slow]);
    }
    await env.CORPUS_DB.prepare("UPDATE draft_checks SET status = 'failed', reconciled = 0, acl_leaks = 0, finished_at = 2 WHERE generation_id = ?").bind(id).run();
    const failed = await stateOf();
    expect(failed.state).toBe("checks_failed");
    expect(failed.checks).toMatchObject({ reconciled: false, aclLeaks: 0 });
    await env.CORPUS_DB.prepare("UPDATE draft_checks SET status = 'passed', reconciled = 1, live_recall = 0.995 WHERE generation_id = ?").bind(id).run();
    await setGeneration("ready");
    const passed = await stateOf();
    expect(passed.state).toBe("checks_passed");
    // No title was searched for: an older check, or one that asked the Brightwell questions.
    expect(passed.checks).toMatchObject({ reconciled: true, aclLeaks: 0, liveRecall: 0.995, titleSearch: null });
    await env.CORPUS_DB.prepare("UPDATE draft_checks SET live_recall = NULL, titles_searched = 10, titles_missed = 1 WHERE generation_id = ?").bind(id).run();
    expect((await stateOf()).checks).toMatchObject({ liveRecall: null, titleSearch: { searched: 10, missed: 1 } });
  });
});

describe("draft promote and discard", () => {
  async function draftId(): Promise<string> {
    await createBatch();
    const row = await env.CORPUS_DB.prepare("SELECT generation_id FROM drafts").first<{ generation_id: string }>();
    return row!.generation_id;
  }
  const promote = (id: string) => draftStep(id, "promote");
  const discard = (id: string) => draftStep(id, "discard");

  it("refuses to promote until the checks passed, and never moves the pointer when it refuses", async () => {
    const id = await draftId();
    expect((await promote(id)).status).toBe(400); // still building
    await env.CORPUS_DB.prepare("UPDATE corpus_generations SET state = 'ready' WHERE id = ?").bind(id).run();
    expect((await promote(id)).status).toBe(400); // ready but no check row
    await env.CORPUS_DB.prepare("INSERT INTO draft_checks (generation_id, status, reconciled, acl_leaks, started_at) VALUES (?, 'failed', 1, 0, 1)").bind(id).run();
    expect((await promote(id)).status).toBe(400); // checks failed
    await env.CORPUS_DB.prepare("UPDATE draft_checks SET status = 'passed', acl_leaks = 2 WHERE generation_id = ?").bind(id).run();
    expect((await promote(id)).status).toBe(400); // passed but leaks
    await env.CORPUS_DB.prepare("UPDATE draft_checks SET acl_leaks = 0, reconciled = 0 WHERE generation_id = ?").bind(id).run();
    expect((await promote(id)).status).toBe(400); // not reconciled
    await env.CORPUS_DB.prepare("UPDATE draft_checks SET acl_leaks = NULL, reconciled = 1 WHERE generation_id = ?").bind(id).run();
    expect((await promote(id)).status).toBe(400); // leak count unknown
    expect(await activeGenerationId(env.CORPUS_DB as never)).toBe(activeId);
  });

  it("refuses a draft whose vectors another model made, and says what to do", async () => {
    const id = await draftId();
    await env.CORPUS_DB.prepare("UPDATE corpus_generations SET state = 'ready', embedding_model = 'some/older-model' WHERE id = ?").bind(id).run();
    await env.CORPUS_DB.prepare("INSERT INTO draft_checks (generation_id, status, reconciled, acl_leaks, started_at) VALUES (?, 'passed', 1, 0, 1)").bind(id).run();
    const response = await promote(id);
    expect(response.status).toBe(409);
    expect(JSON.stringify(await response.json())).toContain("Discard it and start again.");
    expect(await activeGenerationId(env.CORPUS_DB as never)).toBe(activeId);
  });

  it("takes nothing more into a draft from before the search model changed, and says to discard it", async () => {
    const id = await draftId();
    await env.CORPUS_DB.prepare("UPDATE corpus_generations SET embedding_model = 'some/older-model' WHERE id = ?").bind(id).run();
    const before = await env.CORPUS_DB.prepare("SELECT COUNT(*) AS n FROM upload_files").first();
    for (const refused of [
      await call("/admin/uploads", admin(), { json: baseBody({ files: [{ name: "later.md", size: 4 }] }) }),
      await call(`/admin/documents/${CORPUS_DOCUMENT_IDS[0]}/remove`, admin(), { method: "POST" }),
      await call("/admin/reindex", admin(), { method: "POST" }),
      await call(`/admin/drafts/${id}/recheck`, admin(), { method: "POST" }),
    ]) {
      expect(refused.status).toBe(409);
      expect(((await refused.json()) as { message: string }).message).toBe(OLD_MODEL_DRAFT);
    }
    expect(await env.CORPUS_DB.prepare("SELECT COUNT(*) AS n FROM upload_files").first()).toEqual(before);
    expect((await discard(id)).status).toBe(200);
  });

  it("promotes a ready draft whose checks passed with zero leaks, then is idempotent", async () => {
    const id = await draftId();
    await env.CORPUS_DB.prepare("UPDATE corpus_generations SET state = 'ready' WHERE id = ?").bind(id).run();
    await env.CORPUS_DB.prepare("INSERT INTO draft_checks (generation_id, status, reconciled, acl_leaks, started_at) VALUES (?, 'passed', 1, 0, 1)").bind(id).run();
    const response = await promote(id);
    expect(response.status).toBe(200);
    expect((await response.json()) as DraftActionResponse).toEqual({ ok: true, generationId: id });
    expect(await activeGenerationId(env.CORPUS_DB as never)).toBe(id);
    const old = await env.CORPUS_DB.prepare("SELECT state FROM corpus_generations WHERE id = ?").bind(activeId).first<{ state: string }>();
    expect(old?.state).toBe("archived");
    const draft = await env.CORPUS_DB.prepare("SELECT closed_at FROM drafts WHERE generation_id = ?").bind(id).first<{ closed_at: number | null }>();
    expect(draft?.closed_at).not.toBeNull();
    expect((await promote(id)).status).toBe(200);
    // restore the original generation for the following tests
    await env.CORPUS_DB.prepare("UPDATE corpus_generations SET state = 'archived' WHERE id = ?").bind(id).run();
    await env.CORPUS_DB.prepare("UPDATE corpus_generations SET state = 'active' WHERE id = ?").bind(activeId).run();
    await env.CORPUS_DB.prepare("UPDATE corpus_state SET active_generation_id = ? WHERE singleton = 1").bind(activeId).run();
  });

  it.each(["promote", "discard"] as const)("refuses to %s a draft someone added to since the admin looked, whenever it was added", async (kind) => {
    const id = await promotableDraft();
    const seen = await draftRevision(env.CORPUS_DB as never, id);
    const addAndPass = async () => {
      await env.CORPUS_DB.prepare(
        `INSERT INTO draft_actions (id, generation_id, kind, document_id, status, requested_by, created_at, finished_at)
         VALUES ('da-late', ?, 'remove', 'doc-ops-vendors', 'done', 'member-maya', 1, 1)`,
      ).bind(id).run();
    };
    // Between the look at the draft and the write itself.
    beforeStatement = async (sql) => {
      if (/INSERT INTO admin_audit/.test(sql)) {
        beforeStatement = null;
        await addAndPass();
      }
    };
    for (const attempt of ["during", "after"]) {
      const response = await draftStep(id, kind, seen);
      expect(response.status, attempt).toBe(409);
      expect(await response.json()).toMatchObject({ message: "The draft changed since you opened this page. Look at it again first." });
    }
    expect(await activeGenerationId(env.CORPUS_DB as never)).toBe(activeId);
    expect((await env.CORPUS_DB.prepare("SELECT state FROM corpus_generations WHERE id = ?").bind(id).first<{ state: string }>())?.state).toBe("ready");
    const view = (await (await call("/admin/sources", admin())).json()) as SourcesResponse;
    expect(view.draft?.revision).toBe(seen + 1);
    expect((await call(`/admin/drafts/${id}/${kind}`, admin(), { json: {} })).status).toBe(400);
    expect((await draftStep(id, kind)).status).toBe(200);
    if (kind === "promote") await restoreActive(id);
  });

  it("shows the revision from before it read what the draft holds, so a change it missed can't be confirmed", async () => {
    const id = await promotableDraft();
    const seen = await draftRevision(env.CORPUS_DB as never, id);
    beforeStatement = async (sql) => {
      if (/SELECT status, reconciled, acl_leaks, live_recall/.test(sql)) {
        beforeStatement = null;
        await env.CORPUS_DB.prepare(
          `INSERT INTO draft_actions (id, generation_id, kind, document_id, status, requested_by, created_at, finished_at)
           VALUES ('da-missed', ?, 'remove', 'doc-ops-vendors', 'done', 'member-maya', 1, 1)`,
        ).bind(id).run();
      }
    };
    const view = (await (await call("/admin/sources", admin())).json()) as SourcesResponse;
    expect(view.draft?.revision).toBe(seen);
    expect((await draftStep(id, "discard", view.draft!.revision)).status).toBe(409);
  });

  it("promote and discard of an unknown draft is 404", async () => {
    expect((await promote("g-unknown")).status).toBe(404);
    expect((await discard("g-unknown")).status).toBe(404);
  });

  it("discard fails the draft, removes its rows and vectors, and leaves the active generation untouched", async () => {
    const id = await draftId();
    const activeChunks = await env.CORPUS_DB.prepare("SELECT COUNT(*) AS n FROM chunks WHERE generation_id = ?").bind(activeId).first<{ n: number }>();
    const activeCatalog = await env.CORPUS_DB.prepare("SELECT COUNT(*) AS n FROM document_catalog WHERE generation_id = ?").bind(activeId).first<{ n: number }>();
    // Give the draft staged rows to remove: a copy of one active chunk under the draft id.
    await env.CORPUS_DB.prepare(
      `INSERT INTO document_versions (id, document_id, generation_id, r2_key, content_digest, byte_size, created_at)
       SELECT id || '-d', document_id, ?, r2_key, content_digest, byte_size, created_at
       FROM document_versions WHERE generation_id = ? LIMIT 1`,
    ).bind(id, activeId).run();
    await env.CORPUS_DB.prepare(
      `INSERT INTO chunks (chunk_id, document_id, document_version_id, generation_id, heading, chunk_index, content,
         start_offset, end_offset, content_digest, vector_id, acl_group, access_scope, allowed_roles, allowed_departments, metadata, created_at)
       SELECT chunk_id || '-d', document_id, (SELECT id FROM document_versions WHERE generation_id = ? LIMIT 1), ?, heading, chunk_index, content,
         start_offset, end_offset, content_digest, vector_id || '-d', acl_group, access_scope, allowed_roles, allowed_departments, metadata, created_at
       FROM chunks WHERE generation_id = ? LIMIT 1`,
    ).bind(id, id, activeId).run();
    const response = await discard(id);
    expect(response.status).toBe(200);
    expect(await activeGenerationId(env.CORPUS_DB as never)).toBe(activeId);
    expect((await env.CORPUS_DB.prepare("SELECT state FROM corpus_generations WHERE id = ?").bind(activeId).first<{ state: string }>())?.state).toBe("active");
    expect((await env.CORPUS_DB.prepare("SELECT COUNT(*) AS n FROM chunks WHERE generation_id = ?").bind(activeId).first<{ n: number }>())?.n).toBe(activeChunks?.n);
    expect((await env.CORPUS_DB.prepare("SELECT COUNT(*) AS n FROM document_catalog WHERE generation_id = ?").bind(activeId).first<{ n: number }>())?.n).toBe(activeCatalog?.n);
    const draft = await env.CORPUS_DB.prepare(
      "SELECT g.state, g.error_code, d.closed_at FROM corpus_generations g JOIN drafts d ON d.generation_id = g.id WHERE g.id = ?",
    ).bind(id).first<{ state: string; error_code: string; closed_at: number | null }>();
    expect(draft).toMatchObject({ state: "failed", error_code: "DISCARDED" });
    expect(draft?.closed_at).not.toBeNull();
    expect((await env.CORPUS_DB.prepare("SELECT COUNT(*) AS n FROM chunks WHERE generation_id = ?").bind(id).first<{ n: number }>())?.n).toBe(0);
    expect(deletedVectors).toHaveLength(1);
    // A discarded draft disappears from Sources and a new upload opens a fresh one.
    const view = (await (await call("/admin/sources", admin())).json()) as SourcesResponse;
    expect(view.draft).toBeNull();
    await createBatch();
    const open = await env.CORPUS_DB.prepare("SELECT generation_id FROM drafts WHERE closed_at IS NULL").first<{ generation_id: string }>();
    expect(open?.generation_id).not.toBe(id);
  });

  /** A ready, check-passed draft that holds one staged chunk, so a wrongful discard is visible. */
  async function promotableDraft(): Promise<string> {
    const id = await draftId();
    const tag = `-race-${crypto.randomUUID().slice(0, 8)}`;
    await env.CORPUS_DB.prepare(
      `INSERT INTO document_versions (id, document_id, generation_id, r2_key, content_digest, byte_size, created_at)
       SELECT id || ?, document_id, ?, r2_key, content_digest, byte_size, created_at
       FROM document_versions WHERE generation_id = ? LIMIT 1`,
    ).bind(tag, id, activeId).run();
    await env.CORPUS_DB.prepare(
      `INSERT INTO chunks (chunk_id, document_id, document_version_id, generation_id, heading, chunk_index, content,
         start_offset, end_offset, content_digest, vector_id, acl_group, access_scope, allowed_roles, allowed_departments, metadata, created_at)
       SELECT chunk_id || ?, document_id, (SELECT id FROM document_versions WHERE generation_id = ? LIMIT 1), ?, heading, chunk_index, content,
         start_offset, end_offset, content_digest, vector_id || ?, acl_group, access_scope, allowed_roles, allowed_departments, metadata, created_at
       FROM chunks WHERE generation_id = ? LIMIT 1`,
    ).bind(tag, id, id, tag, activeId).run();
    await env.CORPUS_DB.prepare("UPDATE corpus_generations SET state = 'ready' WHERE id = ?").bind(id).run();
    await env.CORPUS_DB.prepare("INSERT INTO draft_checks (generation_id, status, reconciled, acl_leaks, started_at) VALUES (?, 'passed', 1, 0, 1)").bind(id).run();
    return id;
  }

  async function restoreActive(id: string) {
    await env.CORPUS_DB.prepare("UPDATE corpus_generations SET state = 'archived' WHERE id = ?").bind(id).run();
    await env.CORPUS_DB.prepare("UPDATE corpus_generations SET state = 'active' WHERE id = ?").bind(activeId).run();
    await env.CORPUS_DB.prepare("UPDATE corpus_state SET active_generation_id = ? WHERE singleton = 1").bind(activeId).run();
  }

  it("a discard that loses the race to a promotion deletes nothing from the new active generation", async () => {
    const id = await promotableDraft();
    const staged = (await env.CORPUS_DB.prepare("SELECT COUNT(*) AS n FROM chunks WHERE generation_id = ?").bind(id).first<{ n: number }>())?.n;
    expect(staged).toBe(1);
    let promoted = false;
    // The promotion lands after the discard read the draft and before it changes anything.
    beforeStatement = async (sql) => {
      if (!promoted && /UPDATE corpus_generations SET state = 'failed'/.test(sql)) {
        promoted = true;
        await promoteGeneration(env.CORPUS_DB as never, id);
      }
    };
    const response = await discard(id);
    beforeStatement = null;
    expect(promoted).toBe(true);
    expect(response.status).toBe(400);
    expect(await activeGenerationId(env.CORPUS_DB as never)).toBe(id);
    expect((await env.CORPUS_DB.prepare("SELECT state FROM corpus_generations WHERE id = ?").bind(id).first<{ state: string }>())?.state).toBe("active");
    expect((await env.CORPUS_DB.prepare("SELECT COUNT(*) AS n FROM chunks WHERE generation_id = ?").bind(id).first<{ n: number }>())?.n).toBe(1);
    expect((await env.CORPUS_DB.prepare("SELECT COUNT(*) AS n FROM document_versions WHERE generation_id = ?").bind(id).first<{ n: number }>())?.n).toBe(1);
    expect(deletedVectors).toEqual([]);
    await restoreActive(id);
  });

  it("a promotion that loses the race to a discard reports failure and never moves the pointer", async () => {
    const id = await promotableDraft();
    let discarded = false;
    // The discard claims the draft after promote read it as ready, right before the promote writes.
    beforeStatement = async (sql) => {
      if (!discarded && /SET state = 'active'/.test(sql)) {
        discarded = true;
        await env.CORPUS_DB.batch([
          env.CORPUS_DB.prepare("UPDATE corpus_generations SET state = 'failed', error_code = 'DISCARDED' WHERE id = ?").bind(id),
          env.CORPUS_DB.prepare("UPDATE drafts SET closed_at = 1 WHERE generation_id = ?").bind(id),
        ]);
      }
    };
    const response = await promote(id);
    beforeStatement = null;
    expect(discarded).toBe(true);
    expect(response.status).toBe(400);
    expect(await activeGenerationId(env.CORPUS_DB as never)).toBe(activeId);
    expect((await env.CORPUS_DB.prepare("SELECT state FROM corpus_generations WHERE id = ?").bind(id).first<{ state: string }>())?.state).toBe("failed");
  });

  it.each(["draft", "indexing", "reconciling", "ready", "failed"])(
    "discards a %s draft, so a stuck build can always be cleared",
    async (state) => {
      const id = await draftId();
      await env.CORPUS_DB.prepare("UPDATE corpus_generations SET state = ? WHERE id = ?").bind(state, id).run();
      const response = await discard(id);
      expect(response.status).toBe(200);
      const row = await env.CORPUS_DB.prepare(
        "SELECT g.state, g.error_code, d.closed_at FROM corpus_generations g JOIN drafts d ON d.generation_id = g.id WHERE g.id = ?",
      ).bind(id).first<{ state: string; error_code: string; closed_at: number | null }>();
      expect(row).toMatchObject({ state: "failed", error_code: "DISCARDED" });
      expect(row?.closed_at).not.toBeNull();
      expect(await activeGenerationId(env.CORPUS_DB as never)).toBe(activeId);
      // The slot is free again.
      await createBatch();
    },
  );

  it("discard twice is harmless and cannot discard a live generation", async () => {
    const id = await draftId();
    expect((await discard(id)).status).toBe(200);
    expect((await discard(id)).status).toBe(200);
    const live = await draftStep(activeId, "discard");
    expect(live.status).toBe(404); // the live generation has no draft row at all
    expect(await activeGenerationId(env.CORPUS_DB as never)).toBe(activeId);
  });
});

describe("GET /admin/drafts/:id/documents/:documentId", () => {
  const SCAN = "Harbour Street site, page 1.\n\n# Fire exits\n\n## Ground floor\n\nUse the north door.\n\n| Door | Key |\n| --- | --- |\n| North | A1 |";

  /** Uploads one file and leaves the draft as its finished job does: chunks, catalog, body, stage ready. */
  async function readFile(readers: UploadReaders, text = SCAN, name = "site-scan.pdf") {
    const created = await createBatch({ readers, files: [{ name, size: 20 }] });
    const fileId = created.files[0].id;
    const draftId = await openDraftId();
    const { document_id: documentId } = (await env.CORPUS_DB.prepare("SELECT document_id FROM upload_files WHERE id = ?")
      .bind(fileId)
      .first<{ document_id: string }>())!;
    const ctx = { db: env.CORPUS_DB as unknown as SqlExecutor, ai: null, vectors: null };
    const doc = {
      documentId,
      title: "site-scan",
      sourceName: "Uploads",
      sourcePath: name,
      r2Key: `uploads/${fileId}`,
      ...readersToAcl(readers),
      metadata: {},
    };
    const { chunkCount } = await writeDocumentChunks(ctx, { generationId: draftId, doc, body: text, documentSourceId: UPLOADS_SOURCE_ID });
    await finalizeDocument(ctx, { generationId: draftId, doc, body: text, department: null });
    await env.CORPUS_DB.prepare("UPDATE upload_files SET stage = 'ready' WHERE id = ?").bind(fileId).run();
    return { fileId, draftId, documentId, chunkCount };
  }

  const open = (draftId: string, documentId: string, cookie = admin()) =>
    call(`/admin/drafts/${draftId}/documents/${documentId}`, cookie);
  /** The admin's own department. */
  const theirs: UploadReaders = { kind: "departments", names: ["operations"] };

  it("gives an admin among the file's readers the text as it was read, a heading with nothing under it included", async () => {
    const { draftId, documentId } = await readFile(theirs);
    const response = await open(draftId, documentId);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = (await response.json()) as DraftDocumentResponse;
    if (!body.readable) throw new Error("expected the text");
    expect(body.document).toMatchObject({ id: documentId, hasOriginal: false, readers: { kind: "departments", names: ["operations"] } });
    expect(body.document.sections).toEqual([
      { heading: "site-scan", text: "Harbour Street site, page 1." },
      { heading: "Fire exits", text: "" },
      { heading: "Ground floor", text: "Use the north door.\n\n| Door | Key |\n| --- | --- |\n| North | A1 |" },
    ]);
    const list = (await (await call("/admin/sources", admin())).json()) as SourcesResponse;
    expect(list.documents.find((document) => document.id === documentId)).toMatchObject({ status: "draft", draftReady: true });
  });

  it("tells any other admin only that they aren't a reader", async () => {
    for (const readers of [{ kind: "departments", names: ["hr"] }, { kind: "roles", names: ["manager"] }] as UploadReaders[]) {
      await resetPipeline();
      const { draftId, documentId } = await readFile(readers);
      const response = await open(draftId, documentId);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ readable: false });
    }
  });

  it("refuses the text when even one chunk isn't theirs to read", async () => {
    const { draftId, documentId } = await readFile(theirs);
    await env.CORPUS_DB.prepare(
      `UPDATE chunks SET allowed_departments = '["hr"]' WHERE generation_id = ? AND document_id = ? AND chunk_index = 0`,
    )
      .bind(draftId, documentId)
      .run();
    expect(await (await open(draftId, documentId)).json()).toEqual({ readable: false });
  });

  it("refuses a member who is one of the file's readers", async () => {
    const { draftId, documentId } = await readFile({ kind: "departments", names: ["engineering"] });
    expect((await open(draftId, documentId, member())).status).toBe(403);
  });

  it("returns a long text whole and in order, with the overlap between its chunks once", async () => {
    const lines = Array.from({ length: 6000 }, (_, line) => `Line ${line} of the scan covers one synthetic step.`);
    const { draftId, documentId, chunkCount } = await readFile(theirs, lines.join("\n"));
    expect(chunkCount).toBeGreaterThan(10);
    const overlaps = await env.CORPUS_DB.prepare(
      `SELECT COUNT(*) AS n FROM chunks a JOIN chunks b ON b.generation_id = a.generation_id AND b.document_id = a.document_id
         AND b.chunk_index = a.chunk_index + 1 AND b.start_offset < a.end_offset
       WHERE a.generation_id = ? AND a.document_id = ?`,
    )
      .bind(draftId, documentId)
      .first<{ n: number }>();
    expect(overlaps!.n).toBeGreaterThan(0);
    const body = (await (await open(draftId, documentId)).json()) as DraftDocumentResponse;
    expect(body.readable && body.document.sections).toEqual([{ heading: "site-scan", text: lines.join("\n") }]);
  });

  it("is not found while the file is being read or once it failed, and Sources doesn't offer it", async () => {
    const { draftId, documentId, fileId } = await readFile(theirs);
    for (const stage of ["parsing", "chunking", "embedding", "failed"]) {
      await env.CORPUS_DB.prepare("UPDATE upload_files SET stage = ? WHERE id = ?").bind(stage, fileId).run();
      const response = await open(draftId, documentId);
      expect(response.status).toBe(404);
      expect(await response.text()).not.toContain("north door");
      const list = (await (await call("/admin/sources", admin())).json()) as SourcesResponse;
      expect(list.documents.some((document) => document.draftReady)).toBe(false);
    }
  });

  it("is not found for a file with only headings, which holds no passage, and Sources doesn't offer it", async () => {
    const { draftId, documentId, chunkCount } = await readFile(theirs, "# Fire exits\n\n## Ground floor");
    expect(chunkCount).toBe(0);
    expect((await open(draftId, documentId)).status).toBe(404);
    const list = (await (await call("/admin/sources", admin())).json()) as SourcesResponse;
    expect(list.documents.some((document) => document.draftReady)).toBe(false);
  });

  it("is not found, never a refusal, while a sync removed or is rewriting the draft's copy", async () => {
    const { draftId, documentId } = await readFile(theirs);
    await env.CORPUS_DB.batch(
      ["chunks", "document_catalog", "document_bodies"].map((table) =>
        env.CORPUS_DB.prepare(`DELETE FROM ${table} WHERE generation_id = ? AND document_id = ?`).bind(draftId, documentId),
      ),
    );
    expect((await open(draftId, documentId)).status).toBe(404);
  });

  it("is not found for a file of another draft, a live document the draft only copied and an unknown one", async () => {
    const first = await readFile(theirs);
    expect((await draftStep(first.draftId, "discard")).status).toBe(200);
    const second = await readFile(theirs, SCAN, "other-scan.pdf");
    expect(second.draftId).not.toBe(first.draftId);
    expect((await open(second.draftId, first.documentId)).status).toBe(404);
    expect((await open(first.draftId, second.documentId)).status).toBe(404);
    expect((await open(second.draftId, "doc-public-handbook")).status).toBe(404);
    expect((await open(second.draftId, "doc-unknown")).status).toBe(404);
    expect((await open(activeId, "doc-public-handbook")).status).toBe(404);
  });

  it("is not found once the draft was promoted, discarded or failed", async () => {
    const { draftId, documentId } = await readFile(theirs);
    // A promotion moves the generation before it closes the draft row.
    for (const state of ["active", "archived", "failed"]) {
      await env.CORPUS_DB.prepare("UPDATE corpus_generations SET state = ? WHERE id = ?").bind(state, draftId).run();
      expect((await open(draftId, documentId)).status).toBe(404);
    }
    await env.CORPUS_DB.batch([
      env.CORPUS_DB.prepare("UPDATE corpus_generations SET state = 'ready' WHERE id = ?").bind(draftId),
      env.CORPUS_DB.prepare("UPDATE drafts SET closed_at = 1 WHERE generation_id = ?").bind(draftId),
    ]);
    expect((await open(draftId, documentId)).status).toBe(404);
  });
});

describe("POST /admin/reindex", () => {
  it("opens a reindex draft and queues one job; a second request is refused while it is open", async () => {
    const response = await call("/admin/reindex", admin(), { method: "POST", json: {} });
    expect(response.status).toBe(200);
    const { generationId } = (await response.json()) as { generationId: string };
    expect(sent).toEqual([{ jobId: generationId, idempotencyKey: generationId }]);
    const draft = await env.CORPUS_DB.prepare("SELECT kind, base_generation_id FROM drafts WHERE generation_id = ?").bind(generationId).first();
    expect(draft).toEqual({ kind: "reindex", base_generation_id: activeId });
    const again = await call("/admin/reindex", admin(), { method: "POST", json: {} });
    expect(again.status).toBe(409);
    expect(((await again.json()) as { message: string }).message).toBe("A draft is open. Promote or discard it before you re-index.");
    expect(sent).toHaveLength(1);
    // Uploads cannot join a reindex draft.
    expect((await call("/admin/uploads", admin(), { json: baseBody() })).status).toBe(400);
    expect(await activeGenerationId(env.CORPUS_DB as never)).toBe(activeId);
  });

  it("fails the reindex draft if the job cannot be queued", async () => {
    failQueue = true;
    const response = await call("/admin/reindex", admin(), { method: "POST", json: {} });
    expect(response.status).toBeGreaterThanOrEqual(500);
    const open = await env.CORPUS_DB.prepare("SELECT COUNT(*) AS n FROM drafts WHERE closed_at IS NULL").first<{ n: number }>();
    expect(open?.n).toBe(0);
  });
});

describe("sources maintenance (scheduled)", () => {
  const scheduled = () =>
    (worker as unknown as { scheduled(controller: unknown, env: unknown): Promise<void> }).scheduled({}, sessionEnv);

  it("republishes a batch expiry job that failed to publish, with no further client request", async () => {
    failJob = (jobId) => jobId.startsWith("ub-");
    const created = await createBatch();
    const draft = await env.CORPUS_DB.prepare("SELECT generation_id FROM drafts").first<{ generation_id: string }>();
    expect(sent.map((message) => message.jobId)).toEqual([draft!.generation_id]);
    const before = await env.CORPUS_DB.prepare("SELECT job_enqueued_at FROM upload_batches WHERE id = ?")
      .bind(created.batchId)
      .first<{ job_enqueued_at: number | null }>();
    expect(before?.job_enqueued_at).toBeNull();
    failJob = null;
    // The client never sends a byte. The scheduled handler finishes the publish on its own.
    await scheduled();
    expect(sent.map((message) => message.jobId)).toEqual([draft!.generation_id, created.batchId]);
    const after = await env.CORPUS_DB.prepare("SELECT job_enqueued_at FROM upload_batches WHERE id = ?")
      .bind(created.batchId)
      .first<{ job_enqueued_at: number | null }>();
    expect(after?.job_enqueued_at).not.toBeNull();
    await scheduled();
    expect(sent).toHaveLength(2);
  });

  it("still republishes upload jobs when the connector upkeep throws", async () => {
    failJob = (jobId) => jobId.startsWith("ub-");
    const created = await createBatch();
    failJob = null;
    // A corpus database without the connector tables makes the reaper throw.
    await env.CORPUS_DB.prepare("ALTER TABLE connector_syncs RENAME TO connector_syncs_hidden").run();
    try {
      await runSourcesMaintenance(sessionEnv as never);
    } finally {
      await env.CORPUS_DB.prepare("ALTER TABLE connector_syncs_hidden RENAME TO connector_syncs").run();
    }
    expect(sent.map((message) => message.jobId)).toContain(created.batchId);
  });

  it("keeps an unpublished draft job for the next run instead of failing the draft while the queue is down", async () => {
    const { draft } = await ensureOpenDraft(env.CORPUS_DB as never, { kind: "upload", createdBy: "member-jordan" });
    const lost = await createUploadBatch(env.CORPUS_DB as never, {
      generationId: draft.generationId,
      createdBy: "member-jordan",
      acl: readersToAcl({ kind: "everyone" }),
      idempotencyKey: "idem-maint-1",
      files: [{ name: "lost.md", size: 5 }],
    });
    failQueue = true;
    await scheduled();
    const state = await env.CORPUS_DB.prepare(
      "SELECT d.closed_at, g.state FROM drafts d JOIN corpus_generations g ON g.id = d.generation_id WHERE d.generation_id = ?",
    ).bind(draft.generationId).first<{ closed_at: number | null; state: string }>();
    expect(state).toEqual({ closed_at: null, state: "draft" });
    failQueue = false;
    await scheduled();
    expect(sent.map((message) => message.jobId)).toEqual([draft.generationId, lost.batchId]);
  });

  async function connectorSync(status: "queued" | "running", deadlineAt: number, generationId: string | null = null) {
    await env.CORPUS_DB.prepare(
      "INSERT INTO sources (id, kind, display_name, config_json, created_at) VALUES ('src-gh-maint', 'github', 'brightwell-synthetic/handbook', '{}', 1) ON CONFLICT(id) DO NOTHING",
    ).run();
    await env.CORPUS_DB.prepare(
      `INSERT INTO connectors (id, kind, source_id, owner, repo, branch, path_prefix, access_scope, status,
         token_ciphertext, token_iv, token_wrapped_key, token_key_id, created_by, updated_by, created_at, updated_at)
       VALUES ('conn-gh-maint', 'github', 'src-gh-maint', 'brightwell-synthetic', 'handbook', 'main', 'docs', 'public', 'connected',
         'c', 'i', 'w', 'k', 'member-jordan', 'member-jordan', 1, 1) ON CONFLICT(id) DO NOTHING`,
    ).run();
    const id = `cs-${crypto.randomUUID()}`;
    await env.CORPUS_DB.prepare(
      `INSERT INTO connector_syncs (id, connector_id, idempotency_key, status, owner, repo, branch, path_prefix, access_scope,
         generation_id, requested_by, deadline_at, created_at, updated_at)
       VALUES (?, 'conn-gh-maint', ?, ?, 'brightwell-synthetic', 'handbook', 'main', 'docs', 'public', ?, 'member-jordan', ?, 1, 1)`,
    )
      .bind(id, id, status, generationId, deadlineAt)
      .run();
    return id;
  }
  const syncRow = (id: string) =>
    env.CORPUS_DB.prepare("SELECT status, error_code, job_enqueued_at FROM connector_syncs WHERE id = ?")
      .bind(id)
      .first<{ status: string; error_code: string | null; job_enqueued_at: number | null }>();

  it("fails a sync whose instance died past its deadline, fails its draft, and then accepts the next sync", async () => {
    await env.CORPUS_DB.prepare("DELETE FROM connector_syncs").run();
    const { draft } = await ensureOpenDraft(env.CORPUS_DB as never, { kind: "upload", createdBy: "member-jordan" });
    await markJobPublished(env.CORPUS_DB as never, draft.generationId, draft.generationId);
    const dead = await connectorSync("running", Date.now() - 1, draft.generationId);
    await scheduled();
    expect(await syncRow(dead)).toMatchObject({ status: "failed", error_code: "TIMED_OUT" });
    const state = await env.CORPUS_DB.prepare(
      "SELECT d.closed_at, g.state, g.error_code FROM drafts d JOIN corpus_generations g ON g.id = d.generation_id WHERE d.generation_id = ?",
    ).bind(draft.generationId).first<{ closed_at: number | null; state: string; error_code: string }>();
    expect(state).toMatchObject({ state: "failed", error_code: "TIMED_OUT" });
    expect(state?.closed_at).not.toBeNull();
    // A late step of the dead instance can't move it again: one terminal status.
    expect(await finishSync(env.CORPUS_DB as never, dead, "succeeded")).toBe(false);
    expect(await syncRow(dead)).toMatchObject({ status: "failed", error_code: "TIMED_OUT" });
    // The one-live-sync index no longer holds the connector.
    const next = await connectorSync("queued", Date.now() + 3_600_000);
    expect(await syncRow(next)).toMatchObject({ status: "queued" });
    expect(sent.map((message) => message.jobId)).toEqual([]);
  });

  it("republishes a queued sync whose job never reached the queue once, and reaps rather than republishes an expired one", async () => {
    await env.CORPUS_DB.prepare("DELETE FROM connector_syncs").run();
    const expired = await connectorSync("queued", Date.now() - 1);
    await scheduled();
    expect(await syncRow(expired)).toMatchObject({ status: "failed", error_code: "TIMED_OUT" });
    const lost = await connectorSync("queued", Date.now() + 3_600_000);
    failQueue = true;
    await scheduled();
    expect(await syncRow(lost)).toMatchObject({ status: "queued", job_enqueued_at: null });
    failQueue = false;
    await scheduled();
    expect(sent).toEqual([{ jobId: lost, idempotencyKey: lost }]);
    expect((await syncRow(lost))?.job_enqueued_at).not.toBeNull();
    await scheduled();
    expect(sent).toHaveLength(1);
  });

  it("purges a discarded draft for good once writers that were in flight can no longer run", async () => {
    await createBatch();
    const draft = await env.CORPUS_DB.prepare("SELECT generation_id FROM drafts").first<{ generation_id: string }>();
    const id = draft!.generation_id;
    // Two staged chunks under the draft.
    await env.CORPUS_DB.prepare(
      `INSERT INTO document_versions (id, document_id, generation_id, r2_key, content_digest, byte_size, created_at)
       SELECT id || '-p', document_id, ?, r2_key, content_digest, byte_size, created_at
       FROM document_versions WHERE generation_id = ? LIMIT 1`,
    ).bind(id, activeId).run();
    await env.CORPUS_DB.prepare(
      `INSERT INTO chunks (chunk_id, document_id, document_version_id, generation_id, heading, chunk_index, content,
         start_offset, end_offset, content_digest, vector_id, acl_group, access_scope, allowed_roles, allowed_departments, metadata, created_at)
       SELECT chunk_id || '-p', document_id, (SELECT id FROM document_versions WHERE generation_id = ? LIMIT 1), ?, heading, chunk_index, content,
         start_offset, end_offset, content_digest, vector_id || '-p', acl_group, access_scope, allowed_roles, allowed_departments, metadata, created_at
       FROM chunks WHERE generation_id = ? LIMIT 2`,
    ).bind(id, id, activeId).run();
    const staged = await env.CORPUS_DB.prepare("SELECT vector_id FROM chunks WHERE generation_id = ? ORDER BY vector_id")
      .bind(id)
      .all<{ vector_id: string }>();
    expect(staged.results).toHaveLength(2);
    const discard = await draftStep(id, "discard");
    expect(discard.status).toBe(200);
    expect([...deletedVectors].sort()).toEqual(staged.results.map((row) => row.vector_id));
    // A writer already in flight cannot put rows back.
    await expect(
      env.CORPUS_DB.prepare(
        `INSERT INTO document_versions (id, document_id, generation_id, r2_key, content_digest, byte_size, created_at)
         SELECT id || '-late', document_id, ?, r2_key, content_digest, byte_size, created_at
         FROM document_versions WHERE generation_id = ? LIMIT 1`,
      ).bind(id, activeId).run(),
    ).rejects.toThrow(/DRAFT_CLOSED/);
    const closedAt = (await env.CORPUS_DB.prepare("SELECT closed_at FROM drafts WHERE generation_id = ?").bind(id).first<{ closed_at: number }>())!.closed_at;
    // Inside the grace window a pass keeps the vector ids: a late upsert may still land.
    deletedVectors = [];
    await runSourcesMaintenance(sessionEnv as never, closedAt + 1000);
    expect(deletedVectors).toEqual([]);
    const purged = () =>
      env.CORPUS_DB.prepare("SELECT purged_at FROM drafts WHERE generation_id = ?").bind(id).first<{ purged_at: number | null }>();
    expect((await purged())?.purged_at).toBeNull();
    // After it, the ids are deleted once more and the draft is marked purged.
    await runSourcesMaintenance(sessionEnv as never, closedAt + DISCARD_GRACE_MS + 1);
    expect([...deletedVectors].sort()).toEqual(staged.results.map((row) => row.vector_id));
    expect((await purged())?.purged_at).not.toBeNull();
    deletedVectors = [];
    await runSourcesMaintenance(sessionEnv as never, closedAt + DISCARD_GRACE_MS + 2);
    expect(deletedVectors).toEqual([]);
    for (const table of ["chunks", "document_catalog", "document_bodies", "document_versions"]) {
      const row = await env.CORPUS_DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE generation_id = ?`).bind(id).first<{ n: number }>();
      expect(row?.n, table).toBe(0);
    }
  });
});

/** The audit rows one request wrote, in the corpus database next to the change they record. */
async function auditRows(requestId: string) {
  return (
    await env.CORPUS_DB.prepare(
      "SELECT action, target_type, target_id, admin_principal_id, before_json, after_json FROM admin_audit WHERE request_id = ?",
    )
      .bind(requestId)
      .all<{ action: string; target_type: string; target_id: string; admin_principal_id: string; before_json: string | null; after_json: string | null }>()
  ).results;
}

async function totalAudits(): Promise<number> {
  return (await env.CORPUS_DB.prepare("SELECT COUNT(*) AS n FROM admin_audit").first<{ n: number }>())?.n ?? 0;
}

async function count(sql: string, ...values: Array<string | number>): Promise<number> {
  return (await env.CORPUS_DB.prepare(sql).bind(...values).first<{ n: number }>())?.n ?? 0;
}

/** The deployment's one GitHub connector (the same rows the maintenance tests use). Returns its source id. */
async function githubConnector(): Promise<{ connectorId: string; sourceId: string }> {
  await env.CORPUS_DB.batch([
    env.CORPUS_DB.prepare(
      "INSERT INTO sources (id, kind, display_name, config_json, created_at) VALUES ('src-gh-maint', 'github', 'brightwell-synthetic/handbook', '{}', 1) ON CONFLICT(id) DO NOTHING",
    ),
    env.CORPUS_DB.prepare(
      `INSERT INTO connectors (id, kind, source_id, owner, repo, branch, path_prefix, access_scope, status,
         token_ciphertext, token_iv, token_wrapped_key, token_key_id, created_by, updated_by, created_at, updated_at)
       VALUES ('conn-gh-maint', 'github', 'src-gh-maint', 'brightwell-synthetic', 'handbook', 'main', 'docs', 'public', 'connected',
         'c', 'i', 'w', 'k', 'member-jordan', 'member-jordan', 1, 1) ON CONFLICT(id) DO NOTHING`,
    ),
  ]);
  return { connectorId: "conn-gh-maint", sourceId: "src-gh-maint" };
}

describe("changing a document through the draft", () => {
  const remove = (id: string) => call(`/admin/documents/${id}/remove`, admin(), { method: "POST" });
  const setReaders = (id: string, readers: unknown) => call(`/admin/documents/${id}/readers`, admin(), { json: { readers } });

  it("a removal opens the one draft, queues the change after the draft job and leaves the active generation alone", async () => {
    const activeChunks = await count("SELECT COUNT(*) AS n FROM chunks WHERE generation_id = ?", activeId);
    const response = await remove("doc-ops-vendors");
    expect(response.status).toBe(200);
    const body = (await response.json()) as DocumentChangeResponse;
    const draft = await env.CORPUS_DB.prepare("SELECT generation_id, kind FROM drafts WHERE closed_at IS NULL").first<{ generation_id: string; kind: string }>();
    expect(body).toEqual({ ok: true, generationId: draft!.generation_id, actionId: expect.stringMatching(/^da-/) });
    expect(draft!.kind).toBe("upload");
    // The draft job first, then the change: its row existed before anything was queued.
    expect(sent.map((message) => message.jobId)).toEqual([draft!.generation_id, body.actionId]);
    const action = await env.CORPUS_DB.prepare("SELECT kind, document_id, status, job_enqueued_at FROM draft_actions WHERE id = ?")
      .bind(body.actionId)
      .first<{ kind: string; document_id: string; status: string; job_enqueued_at: number | null }>();
    expect(action).toMatchObject({ kind: "remove", document_id: "doc-ops-vendors", status: "pending" });
    expect(action!.job_enqueued_at).not.toBeNull();
    expect(await activeGenerationId(env.CORPUS_DB as never)).toBe(activeId);
    expect(await count("SELECT COUNT(*) AS n FROM chunks WHERE generation_id = ?", activeId)).toBe(activeChunks);
    expect(await count("SELECT COUNT(*) AS n FROM document_catalog WHERE generation_id = ? AND document_id = 'doc-ops-vendors'", activeId)).toBe(1);
    const audits = await auditRows(response.headers.get("x-request-id")!);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ action: "document.remove", target_type: "document", target_id: "doc-ops-vendors", admin_principal_id: "member-jordan" });
    expect(JSON.parse(audits[0].before_json!)).toEqual({
      title: "Vendor List", accessScope: "department", allowedRoles: [], allowedDepartments: ["operations"], effectiveDate: null, reviewBy: null,
    });
  });

  it("a retry is answered with the first change and writes no second row or audit", async () => {
    const first = (await (await remove("doc-ops-vendors")).json()) as DocumentChangeResponse;
    const before = await totalAudits();
    const again = await remove("doc-ops-vendors");
    expect(again.status).toBe(200);
    expect(((await again.json()) as DocumentChangeResponse).actionId).toBe(first.actionId);
    expect(await count("SELECT COUNT(*) AS n FROM draft_actions")).toBe(1);
    expect(await totalAudits()).toBe(before);
  });

  it("a reader change records the new readers and audits the old and new ones", async () => {
    const response = await setReaders("doc-finance-policy", { kind: "departments", names: ["finance", "executive"] });
    expect(response.status).toBe(200);
    const { actionId } = (await response.json()) as DocumentChangeResponse;
    const action = await env.CORPUS_DB.prepare("SELECT kind, access_scope, allowed_roles, allowed_departments FROM draft_actions WHERE id = ?")
      .bind(actionId)
      .first<{ kind: string; access_scope: string; allowed_roles: string; allowed_departments: string }>();
    expect(action).toEqual({ kind: "readers", access_scope: "department", allowed_roles: "[]", allowed_departments: '["executive","finance"]' });
    const [audit] = await auditRows(response.headers.get("x-request-id")!);
    expect(audit.action).toBe("document.readers");
    expect(JSON.parse(audit.before_json!)).toEqual({
      title: "Budget Approval Policy", accessScope: "role", allowedRoles: ["finance_manager"], allowedDepartments: [], effectiveDate: null, reviewBy: null,
    });
    expect(JSON.parse(audit.after_json!)).toMatchObject({ readers: { accessScope: "department", allowedDepartments: ["executive", "finance"] } });
    // The live generation still gives the document its old readers.
    const live = await env.CORPUS_DB.prepare("SELECT access_scope FROM chunks WHERE generation_id = ? AND document_id = 'doc-finance-policy'")
      .bind(activeId)
      .all<{ access_scope: string }>();
    expect(new Set(live.results.map((row) => row.access_scope))).toEqual(new Set(["role"]));
  });

  it("a reader change can carry dates: they're recorded, audited, and part of what makes it the same change", async () => {
    const edit = (dates?: unknown) =>
      call("/admin/documents/doc-public-handbook/readers", admin(), { json: { readers: { kind: "everyone" }, dates } });
    // Nothing would change: the same readers, with or without the dates the document has.
    expect((await edit()).status).toBe(409);
    expect((await edit({ effectiveDate: "2026-01-01", reviewBy: "2027-01-01" })).status).toBe(409);
    expect((await edit({ effectiveDate: "2026-01-01", reviewBy: "2027-02-29" })).status).toBe(400);
    expect((await edit({ effectiveDate: "2026-02-02" })).status).toBe(400);
    expect((await edit(null)).status).toBe(400);
    expect(await count("SELECT COUNT(*) AS n FROM drafts")).toBe(0);

    const dates = { effectiveDate: "2026-02-02", reviewBy: null };
    const response = await edit(dates);
    expect(response.status).toBe(200);
    const { actionId } = (await response.json()) as DocumentChangeResponse;
    const action = await env.CORPUS_DB.prepare("SELECT kind, access_scope, sets_dates, effective_date, review_by FROM draft_actions WHERE id = ?")
      .bind(actionId)
      .first();
    expect(action).toEqual({ kind: "readers", access_scope: "public", sets_dates: 1, effective_date: "2026-02-02", review_by: null });
    const [audit] = await auditRows(response.headers.get("x-request-id")!);
    expect(JSON.parse(audit.before_json!)).toMatchObject({ effectiveDate: "2026-01-01", reviewBy: "2027-01-01" });
    expect(JSON.parse(audit.after_json!)).toMatchObject({ readers: { accessScope: "public" }, dates });

    expect(((await (await edit(dates)).json()) as DocumentChangeResponse).actionId).toBe(actionId);
    expect((await edit({ effectiveDate: null, reviewBy: null })).status).toBe(409);
    expect(await count("SELECT COUNT(*) AS n FROM draft_actions")).toBe(1);
  });

  it("Still correct moves an overdue document's Review by a year on, in the draft, and changes nothing else about it", async () => {
    const reviewed = (id: string) => call(`/admin/documents/${id}/reviewed`, admin(), { method: "POST" });
    const setReviewBy = (id: string, date: string | null) =>
      env.CORPUS_DB.prepare("UPDATE document_catalog SET review_by = ? WHERE document_id = ? AND generation_id = ?").bind(date, id, activeId).run();
    // Not due yet, then due today: nothing to say.
    stopClock();
    await setReviewBy("doc-public-handbook", new Date(Date.now() + 86_400_000).toISOString().slice(0, 10));
    expect((await reviewed("doc-public-handbook")).status).toBe(400);
    const today = new Date().toISOString().slice(0, 10);
    await setReviewBy("doc-public-handbook", today);
    expect((await reviewed("doc-public-handbook")).status).toBe(400);
    // Overdue, but this admin can't read them.
    for (const id of ["doc-finance-policy", "doc-private-maya", "doc-no-such-document"]) {
      await setReviewBy(id, "2020-01-01");
      expect((await reviewed(id)).status, id).toBe(404);
      await setReviewBy(id, null);
    }
    expect(await count("SELECT COUNT(*) AS n FROM drafts")).toBe(0);

    await setReviewBy("doc-public-handbook", "2020-01-01");
    try {
      const response = await reviewed("doc-public-handbook");
      expect(response.status).toBe(200);
      const body = (await response.json()) as DocumentChangeResponse;
      const year = Number(today.slice(0, 4)) + 1;
      expect(body.dates).toEqual({ effectiveDate: "2026-01-01", reviewBy: expect.stringMatching(new RegExp(`^${year}-`)) });
      const action = await env.CORPUS_DB.prepare(
        "SELECT kind, access_scope, sets_dates, effective_date, review_by FROM draft_actions WHERE id = ?",
      )
        .bind(body.actionId)
        .first();
      expect(action).toEqual({ kind: "readers", access_scope: "public", sets_dates: 1, effective_date: "2026-01-01", review_by: body.dates!.reviewBy });
      // A second click is the same change.
      expect(((await (await reviewed("doc-public-handbook")).json()) as DocumentChangeResponse).actionId).toBe(body.actionId);
    } finally {
      await setReviewBy("doc-public-handbook", "2027-01-01");
    }
  });

  it.each([
    ["while it was read", /FROM document_catalog k WHERE/],
    ["while the draft opened", /INSERT INTO corpus_generations/],
  ])("Still correct is refused when another version went live %s, so old readers never come back", async (_label, statement) => {
    await env.CORPUS_DB.prepare("UPDATE document_catalog SET review_by = '2020-01-01' WHERE document_id = 'doc-public-handbook' AND generation_id = ?").bind(activeId).run();
    try {
      await ensureDraftGeneration(env.CORPUS_DB as never, "g-newer");
      beforeStatement = async (sql) => {
        if (statement.test(sql)) {
          beforeStatement = null;
          await env.CORPUS_DB.prepare("UPDATE corpus_state SET active_generation_id = 'g-newer' WHERE singleton = 1").run();
        }
      };
      const response = await call("/admin/documents/doc-public-handbook/reviewed", admin(), { method: "POST" });
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ message: "The live documents changed just now. Try again." });
      expect(await count("SELECT COUNT(*) AS n FROM draft_actions")).toBe(0);
      // The draft it left open starts from what's live, never from what was.
      expect(await env.CORPUS_DB.prepare("SELECT base_generation_id AS base FROM drafts WHERE closed_at IS NULL").all()).toMatchObject({ results: [{ base: "g-newer" }] });
    } finally {
      await env.CORPUS_DB.prepare("UPDATE document_catalog SET review_by = '2027-01-01' WHERE document_id = 'doc-public-handbook' AND generation_id = ?").bind(activeId).run();
    }
  });

  it("refuses what it can't change, and writes nothing when it refuses", async () => {
    const before = await totalAudits();
    expect((await setReaders("doc-finance-policy", { kind: "roles", names: ["finance_manager"] })).status).toBe(409); // same readers
    expect((await setReaders("doc-finance-policy", { kind: "roles", names: ["admin"] })).status).toBe(400); // admin is never a reader
    expect((await setReaders("doc-finance-policy", { kind: "nobody" })).status).toBe(400);
    expect((await remove("doc-private-maya")).status).toBe(409);
    expect((await remove("doc-no-such-document")).status).toBe(404);
    expect(await count("SELECT COUNT(*) AS n FROM drafts")).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM draft_actions")).toBe(0);
    expect(await totalAudits()).toBe(before);
    expect(sent).toEqual([]);
  });

  it("refuses a synced document: its readers come from the connector", async () => {
    const { sourceId } = await githubConnector();
    const original = await env.CORPUS_DB.prepare("SELECT source_id FROM documents WHERE id = 'doc-eng-runbook'").first<{ source_id: string }>();
    await env.CORPUS_DB.prepare("UPDATE documents SET source_id = ? WHERE id = 'doc-eng-runbook'").bind(sourceId).run();
    try {
      const response = await remove("doc-eng-runbook");
      expect(response.status).toBe(409);
      expect(((await response.json()) as { message: string }).message).toBe("This document is synced. Change the original, then sync.");
      const view = (await (await call("/admin/sources", admin())).json()) as SourcesResponse;
      expect(view.documents.find((document) => document.id === "doc-eng-runbook")?.changeable).toBe(false);
      expect(view.documents.find((document) => document.id === "doc-ops-vendors")?.changeable).toBe(true);
      expect(view.documents.find((document) => document.id === "doc-private-maya")?.changeable).toBe(false);
    } finally {
      await env.CORPUS_DB.prepare("UPDATE documents SET source_id = ? WHERE id = 'doc-eng-runbook'").bind(original!.source_id).run();
    }
  });

  it("links a Drive document to its original, and lets it be changed here once its folder is disconnected", async () => {
    const id = "doc-eng-runbook";
    const url = "https://drive.google.com/open?id=1RunbookDocument";
    const original = await env.CORPUS_DB.prepare("SELECT source_id FROM documents WHERE id = ?").bind(id).first<{ source_id: string }>();
    await env.CORPUS_DB.batch([
      env.CORPUS_DB.prepare("INSERT INTO sources (id, kind, display_name, config_json, created_at) VALUES ('source-df-1', 'http', 'Runbooks', '{}', 1)"),
      env.CORPUS_DB.prepare(
        `INSERT INTO drive_folders (id, source_id, folder_id, name, access_scope, allowed_roles, allowed_departments,
           state, next_sync_at, created_by, updated_by, created_at, updated_at)
         VALUES ('df-1', 'source-df-1', '1RunbooksFolder', 'Runbooks', 'department', '[]', '["engineering"]', 'paused', 1, 'a', 'a', 1, 1)`,
      ),
      env.CORPUS_DB.prepare("UPDATE documents SET source_id = 'source-df-1' WHERE id = ?").bind(id),
      env.CORPUS_DB.prepare(
        `UPDATE document_catalog SET metadata = json_set(metadata, '$.source_url', ?)
         WHERE document_id = ? AND generation_id = (SELECT active_generation_id FROM corpus_state WHERE singleton = 1)`,
      ).bind(url, id),
    ]);
    const shown = async () =>
      ((await (await call("/admin/sources", admin())).json()) as SourcesResponse).documents.find((document) => document.id === id);
    try {
      expect(await shown()).toMatchObject({ source: "Runbooks", sourceUrl: url, changeable: false });
      expect((await remove(id)).status).toBe(409);
      await env.CORPUS_DB.prepare("UPDATE drive_folders SET state = 'disconnected'").run();
      expect(await shown()).toMatchObject({ source: "Runbooks", sourceUrl: url, changeable: true });
      expect((await remove(id)).status).toBe(200);
    } finally {
      await env.CORPUS_DB.batch([
        env.CORPUS_DB.prepare("UPDATE documents SET source_id = ? WHERE id = ?").bind(original!.source_id, id),
        env.CORPUS_DB.prepare("DELETE FROM drive_folders"),
        env.CORPUS_DB.prepare("DELETE FROM sources WHERE id = 'source-df-1'"),
      ]);
    }
  });

  it("joins an upload draft still building, refuses a second change to one document, and reopens one that passed its checks", async () => {
    await createBatch();
    expect((await remove("doc-ops-vendors")).status).toBe(200);
    // A different change to the same document in the same draft is refused.
    const conflict = await setReaders("doc-ops-vendors", { kind: "everyone" });
    expect(conflict.status).toBe(409);
    expect(((await conflict.json()) as { message: string }).message).toMatch(/already changes this document/);
    const draft = (await env.CORPUS_DB.prepare("SELECT generation_id FROM drafts WHERE closed_at IS NULL").first<{ generation_id: string }>())!.generation_id;
    await checkedDraft(draft, "ready");
    // The refused change doesn't send the draft back to building.
    expect((await setReaders("doc-ops-vendors", { kind: "everyone" })).status).toBe(409);
    expect(await draftNow(draft)).toEqual({ state: "ready", finalize_owner: "upf-checker", checks: 1 });
    expect((await remove("doc-support-playbook")).status).toBe(200);
    expect(await draftNow(draft)).toEqual({ state: "indexing", finalize_owner: null, checks: 0 });
    expect(await count("SELECT COUNT(*) AS n FROM draft_actions WHERE generation_id = ? AND kind = 'remove'", draft)).toBe(2);
    // The run the change ended is kept for the day's count, and asks for nothing.
    expect(
      await env.CORPUS_DB.prepare("SELECT status, requested_by, created_at FROM draft_actions WHERE generation_id = ? AND kind = 'recheck'")
        .bind(draft)
        .all()
        .then(({ results }) => results),
    ).toEqual([{ status: "done", requested_by: "member-jordan", created_at: 1 }]);
  });

  it("shows the change on the active document it changes", async () => {
    await remove("doc-ops-vendors");
    await setReaders("doc-support-playbook", { kind: "everyone" });
    const view = (await (await call("/admin/sources", admin())).json()) as SourcesResponse;
    expect(view.documents.find((document) => document.id === "doc-ops-vendors")).toMatchObject({ status: "active", pendingChange: "remove" });
    expect(view.documents.find((document) => document.id === "doc-support-playbook")).toMatchObject({ status: "active", pendingChange: "readers" });
    expect(view.documents.find((document) => document.id === "doc-public-handbook")?.pendingChange).toBeUndefined();
  });

  it("discarding the draft ends a change that was still waiting", async () => {
    const { actionId, generationId } = (await (await remove("doc-ops-vendors")).json()) as DocumentChangeResponse;
    expect((await draftStep(generationId, "discard")).status).toBe(200);
    const action = await env.CORPUS_DB.prepare("SELECT status, error_code FROM draft_actions WHERE id = ?").bind(actionId).first();
    expect(action).toEqual({ status: "failed", error_code: "DISCARDED" });
  });
});

describe("re-running a draft's checks", () => {
  /** An open upload draft whose checks failed on the search index lagging. */
  async function laggedDraft(errorCode = "RECONCILIATION_FAILED"): Promise<string> {
    await createBatch();
    const id = (await env.CORPUS_DB.prepare("SELECT generation_id FROM drafts").first<{ generation_id: string }>())!.generation_id;
    await env.CORPUS_DB.batch([
      env.CORPUS_DB.prepare("UPDATE corpus_generations SET state = 'reconciling' WHERE id = ?").bind(id),
      env.CORPUS_DB.prepare(
        "INSERT INTO draft_checks (generation_id, status, reconciled, error_code, started_at, finished_at) VALUES (?, 'failed', 0, ?, 1, 2)",
      ).bind(id, errorCode),
    ]);
    sent = [];
    return id;
  }
  const recheck = (id: string) => call(`/admin/drafts/${id}/recheck`, admin(), { method: "POST" });

  it.each([
    ["the index hadn't caught up", "RECONCILIATION_FAILED"],
    ["search couldn't be tested", "RETRIEVAL_UNAVAILABLE"],
  ])("when %s, sets the checks running again, queues only the re-run and audits it once", async (_, errorCode) => {
    const id = await laggedDraft(errorCode);
    const before = (await (await call("/admin/sources", admin())).json()) as SourcesResponse;
    expect(before.draft).toMatchObject({ state: "checks_failed", canRerunChecks: true });
    const chunks = await count("SELECT COUNT(*) AS n FROM chunks WHERE generation_id = ?", id);
    const response = await recheck(id);
    expect(response.status).toBe(200);
    const checks = await env.CORPUS_DB.prepare("SELECT status, error_code, finished_at FROM draft_checks WHERE generation_id = ?").bind(id).first();
    expect(checks).toEqual({ status: "running", error_code: null, finished_at: null });
    const action = await env.CORPUS_DB.prepare("SELECT id, kind, status FROM draft_actions WHERE generation_id = ?").bind(id).first<{ id: string; kind: string; status: string }>();
    expect(action).toMatchObject({ kind: "recheck", status: "pending" });
    expect(sent.map((message) => message.jobId)).toEqual([action!.id]);
    expect(await count("SELECT COUNT(*) AS n FROM chunks WHERE generation_id = ?", id)).toBe(chunks);
    expect(await auditRows(response.headers.get("x-request-id")!)).toEqual([
      expect.objectContaining({ action: "draft.recheck", target_type: "draft", target_id: id }),
    ]);
    const audit = await env.CORPUS_DB.prepare("SELECT before_json FROM admin_audit WHERE action = 'draft.recheck' AND target_id = ?").bind(id).first<{ before_json: string }>();
    expect(JSON.parse(audit!.before_json)).toEqual({ errorCode });
    const after = (await (await call("/admin/sources", admin())).json()) as SourcesResponse;
    expect(after.draft?.canRerunChecks).toBe(false);
    // A second click while it runs answers with the same re-run.
    const audits = await totalAudits();
    expect((await recheck(id)).status).toBe(200);
    expect(await count("SELECT COUNT(*) AS n FROM draft_actions WHERE generation_id = ?", id)).toBe(1);
    expect(await totalAudits()).toBe(audits);
  });

  it("two clicks that race both answer with the one re-run, with one action and one audit row", async () => {
    const id = await laggedDraft();
    const budget = { since: 0, limit: DRAFT_CHECKS_PER_DAY };
    const first = { adminPrincipalId: "admin-a", requestId: "req-race-1" };
    const second = { adminPrincipalId: "admin-a", requestId: "req-race-2" };
    let other: Awaited<ReturnType<typeof requestRecheck>> | null = null;
    // The first click has read "no re-run pending"; the second lands in full before its batch runs.
    const racing = {
      prepare: (sql: string) => env.CORPUS_DB.prepare(sql),
      batch: async (statements: Parameters<D1Database["batch"]>[0]) => {
        other = await requestRecheck(env.CORPUS_DB as unknown as SqlExecutor, { generationId: id, by: second, budget });
        return env.CORPUS_DB.batch(statements);
      },
    } as unknown as SqlExecutor;
    const mine = await requestRecheck(racing, { generationId: id, by: first, budget });
    expect(other).toMatchObject({ status: "requested" });
    expect(mine).toEqual({ status: "already_requested", actionId: (other as unknown as { actionId: string }).actionId });
    expect(await count("SELECT COUNT(*) AS n FROM draft_actions WHERE generation_id = ?", id)).toBe(1);
    expect(await count("SELECT COUNT(*) AS n FROM admin_audit WHERE action = 'draft.recheck' AND target_id = ?", id)).toBe(1);
  });

  it.each([
    // The first run and nine re-runs are the day's ten.
    ["today", () => Date.now(), DRAFT_CHECKS_PER_DAY - 1],
    // Each re-run counts once, so ten are left.
    ["on an earlier day", () => 1, DRAFT_CHECKS_PER_DAY],
  ])("counts every re-run once toward the day's checks when the draft's first run was %s", async (_day, firstRun, allowed) => {
    stopClock();
    const id = await laggedDraft();
    await env.CORPUS_DB.prepare("UPDATE draft_checks SET started_at = ? WHERE generation_id = ?").bind(firstRun(), id).run();
    const statuses: number[] = [];
    for (let run = 0; run <= allowed; run += 1) {
      statuses.push((await recheck(id)).status);
      // The re-run ends the way the first one did: the index still lagging.
      await env.CORPUS_DB.batch([
        env.CORPUS_DB.prepare("UPDATE draft_actions SET status = 'done', finished_at = 3 WHERE generation_id = ?").bind(id),
        env.CORPUS_DB.prepare("UPDATE draft_checks SET status = 'failed', error_code = 'RECONCILIATION_FAILED' WHERE generation_id = ?").bind(id),
      ]);
    }
    expect(statuses).toEqual([...Array<number>(allowed).fill(200), 409]);
    expect(await count("SELECT COUNT(*) AS n FROM admin_audit WHERE action = 'draft.recheck' AND target_id = ?", id)).toBe(allowed);
  });

  it("refuses checks that failed for another reason, and when today's checks are used up", async () => {
    const leak = await laggedDraft("ACL_LEAK");
    const before = await totalAudits();
    expect((await recheck(leak)).status).toBe(409);
    expect(await totalAudits()).toBe(before);
    await resetPipeline();
    const id = await laggedDraft();
    stopClock();
    const today = Date.now();
    for (let index = 0; index < DRAFT_CHECKS_PER_DAY; index += 1) {
      await ensureDraftGeneration(env.CORPUS_DB as never, `g-budget-${index}-${crypto.randomUUID().slice(0, 6)}`).then(({ generationId }) =>
        env.CORPUS_DB.prepare("INSERT INTO draft_checks (generation_id, status, started_at) VALUES (?, 'failed', ?)").bind(generationId, today).run(),
      );
    }
    const response = await recheck(id);
    expect(response.status).toBe(409);
    expect(((await response.json()) as { message: string }).message).toMatch(/used up/);
    expect((await env.CORPUS_DB.prepare("SELECT status FROM draft_checks WHERE generation_id = ?").bind(id).first<{ status: string }>())?.status).toBe("failed");
    expect(sent).toEqual([]);
    // A company's own install has more in a day.
    const settings = sessionEnv as unknown as Record<string, unknown>;
    const { RUNTIME_ENV, RESOURCES_PROVISIONED } = settings;
    Object.assign(settings, { RUNTIME_ENV: "production", RESOURCES_PROVISIONED: "true", MODELS: {} });
    try {
      expect((await recheck(id)).status).toBe(200);
    } finally {
      Object.assign(settings, { RUNTIME_ENV, RESOURCES_PROVISIONED });
      delete settings.MODELS;
    }
  });
});

describe("rolling back to a past generation", () => {
  /** Promotes a fresh generation over the seeded one, so the seeded one is a retained past generation. */
  async function promoteNewer(): Promise<string> {
    const { generationId } = await ensureDraftGeneration(env.CORPUS_DB as never, `g-newer-${crypto.randomUUID().slice(0, 8)}`);
    await env.CORPUS_DB.prepare("UPDATE corpus_generations SET state = 'ready' WHERE id = ?").bind(generationId).run();
    await promoteGeneration(env.CORPUS_DB as never, generationId);
    return generationId;
  }
  const rollback = (id: string) => call(`/admin/generations/${id}/rollback`, admin(), { method: "POST" });

  it("counts the documents deleted and readers changed since each past generation", async () => {
    const newer = await promoteNewer();
    const [deleted, changed, ...kept] = CORPUS_DOCUMENT_IDS;
    // The live generation: every document but the deleted one, one of them with other readers.
    const columns = `title, department, access_scope, allowed_roles, allowed_departments, chunk_count, file_name, updated_at`;
    for (const id of [changed!, ...kept]) {
      await env.CORPUS_DB.prepare(
        `INSERT INTO document_catalog (document_id, generation_id, ${columns})
         SELECT document_id, ?, ${columns} FROM document_catalog WHERE generation_id = ? AND document_id = ?`,
      )
        .bind(newer, activeId, id)
        .run();
    }
    await env.CORPUS_DB.prepare(
      `UPDATE document_catalog SET access_scope = 'role', allowed_roles = '["executive"]'
       WHERE generation_id = ? AND document_id = ?`,
    )
      .bind(newer, changed)
      .run();
    const view = (await (await call("/admin/sources", admin())).json()) as SourcesResponse;
    expect(deleted).toBeDefined();
    expect(view.pastGenerations.find((generation) => generation.id === activeId)).toMatchObject({
      comesBack: 1,
      readersChanged: 1,
    });
  });

  it("points readers back at the retained generation, archives the newer one and audits it once", async () => {
    const newer = await promoteNewer();
    const view = (await (await call("/admin/sources", admin())).json()) as SourcesResponse;
    const past = view.pastGenerations.find((generation) => generation.id === activeId);
    expect(past).toMatchObject({ documents: CORPUS_DOCUMENT_IDS.length });
    expect(past!.chunks).toBeGreaterThan(0);
    const response = await rollback(activeId);
    expect(response.status).toBe(200);
    expect((await response.json()) as RollbackResponse).toEqual({ ok: true, generationId: activeId });
    expect(await activeGenerationId(env.CORPUS_DB as never)).toBe(activeId);
    const states = await env.CORPUS_DB.prepare("SELECT id, state, promoted_by FROM corpus_generations WHERE id IN (?, ?)").bind(activeId, newer).all<{ id: string; state: string; promoted_by: string | null }>();
    expect(Object.fromEntries(states.results.map((row) => [row.id, row.state]))).toEqual({ [activeId]: "active", [newer]: "archived" });
    expect(states.results.find((row) => row.id === activeId)?.promoted_by).toBe("member-jordan");
    const audits = await auditRows(response.headers.get("x-request-id")!);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ action: "generation.rollback", target_id: activeId });
    expect(JSON.parse(audits[0].before_json!)).toEqual({ generationId: newer });
    // The newer one is now the past generation, with who promoted it by name once an admin did.
    const after = (await (await call("/admin/sources", admin())).json()) as SourcesResponse;
    expect(after.pastGenerations[0]).toMatchObject({ id: newer, promotedBy: null });
    expect((await rollback(newer)).status).toBe(200);
    const named = (await (await call("/admin/sources", admin())).json()) as SourcesResponse;
    expect(named.pastGenerations[0]).toMatchObject({ id: activeId, promotedBy: "Jordan Ellis" });
  });

  it("says why a generation from another embedding model can't go live again, and never to try again", async () => {
    const newer = await promoteNewer();
    const relabel = (model: string) => env.CORPUS_DB.prepare("UPDATE corpus_generations SET embedding_model = ? WHERE id = ?").bind(model, activeId).run();
    await relabel("some/older-model");
    try {
      const refused = await rollback(activeId);
      expect(refused.status).toBe(409);
      expect(((await refused.json()) as { message: string }).message).toBe(
        "This generation was indexed with a search model the app no longer uses, so it can't go live again. To bring a document back, upload it again.",
      );
      expect(await activeGenerationId(env.CORPUS_DB as never)).toBe(newer);
    } finally {
      await relabel(MODELS.embedding.id);
    }
  });

  it("refuses the live generation, a generation that was never live, an unknown one and any while a draft is open", async () => {
    const newer = await promoteNewer();
    const before = await totalAudits();
    expect((await rollback(newer)).status).toBe(409); // already live
    const { generationId: neverLive } = await ensureDraftGeneration(env.CORPUS_DB as never, `g-never-${crypto.randomUUID().slice(0, 8)}`);
    await env.CORPUS_DB.prepare("UPDATE corpus_generations SET state = 'ready' WHERE id = ?").bind(neverLive).run();
    expect((await rollback(neverLive)).status).toBe(409); // a ready draft is not a past generation
    expect((await rollback("g-unknown")).status).toBe(404);
    await createBatch();
    const open = await rollback(activeId);
    expect(open.status).toBe(409);
    expect(((await open.json()) as { message: string }).message).toMatch(/draft is open/);
    expect(await activeGenerationId(env.CORPUS_DB as never)).toBe(newer);
    // The upload's own row, and none for a rollback.
    expect(await totalAudits()).toBe(before + 1);
  });

  it("refuses a generation whose vectors are gone from the index, and allows it once they are there", async () => {
    await promoteNewer();
    const sample = await env.CORPUS_DB.prepare("SELECT vector_id FROM chunks WHERE generation_id = ? ORDER BY id LIMIT 20").bind(activeId).all<{ vector_id: string }>();
    await env.CORPUS_DB.prepare("INSERT INTO vector_mutations (generation_id, mutation_id, recorded_at) VALUES (?, 'm-rollback-test', 1) ON CONFLICT DO NOTHING").bind(activeId).run();
    try {
      const purged = await rollback(activeId);
      expect(purged.status).toBe(409);
      expect(((await purged.json()) as { message: string }).message).toMatch(/search index is gone/);
      const namespace = await generationNamespace(activeId);
      for (const row of sample.results) {
        indexVectors.set(row.vector_id, { id: row.vector_id, namespace, values: [] });
      }
      expect((await rollback(activeId)).status).toBe(200);
    } finally {
      await env.CORPUS_DB.prepare("DELETE FROM vector_mutations WHERE mutation_id = 'm-rollback-test'").run();
    }
  });
});

describe("a generation too old to keep", () => {
  it("is emptied by the scheduled job, keeps its line in the history and is refused as a rollback target", async () => {
    const old = `g-old-${crypto.randomUUID().slice(0, 8)}`;
    const oldId = (column: string) => `${column} || '-${old}'`;
    await env.CORPUS_DB.batch([
      env.CORPUS_DB.prepare("INSERT INTO corpus_generations (id, state, promoted_at, promoted_by, created_at, updated_at) VALUES (?, 'archived', 5, 'member-jordan', 1, 10)").bind(old),
      env.CORPUS_DB.prepare(
        `INSERT INTO chunks (chunk_id, document_id, document_version_id, generation_id, heading, chunk_index, content,
           start_offset, end_offset, content_digest, vector_id, acl_group, access_scope, allowed_roles, allowed_departments, metadata, created_at)
         SELECT ${oldId("chunk_id")}, document_id, 'v', ?, heading, chunk_index, content,
           start_offset, end_offset, content_digest, ${oldId("vector_id")}, acl_group, access_scope, allowed_roles, allowed_departments, metadata, created_at
         FROM chunks WHERE generation_id = ?`,
      ).bind(old, activeId),
      env.CORPUS_DB.prepare(
        `INSERT INTO document_catalog (document_id, generation_id, title, access_scope, chunk_count, file_name, updated_at)
         SELECT document_id, ?, title, access_scope, chunk_count, file_name, updated_at FROM document_catalog WHERE generation_id = ?`,
      ).bind(old, activeId),
      ...Array.from({ length: KEPT_GENERATIONS }, (_, n) =>
        env.CORPUS_DB.prepare("INSERT INTO corpus_generations (id, state, created_at, updated_at) VALUES (?, 'archived', 2, ?)").bind(`${old}-newer-${n}`, 20 + n),
      ),
    ]);
    const line = async () =>
      ((await (await call("/admin/sources", admin())).json()) as SourcesResponse).pastGenerations.find((generation) => generation.id === old);
    try {
      const before = await line();
      expect(before).toMatchObject({ emptied: false, documents: CORPUS_DOCUMENT_IDS.length, promotedBy: "Jordan Ellis" });
      const live = await count("SELECT COUNT(*) AS n FROM chunks WHERE generation_id = ?", activeId);
      const vectors = (await env.CORPUS_DB.prepare("SELECT vector_id FROM chunks WHERE generation_id = ?").bind(old).all<{ vector_id: string }>()).results;
      deletedVectors = [];
      await runSourcesMaintenance(sessionEnv as never, Date.now());
      expect(await count("SELECT COUNT(*) AS n FROM chunks WHERE generation_id = ?", old)).toBe(0);
      expect(await count("SELECT COUNT(*) AS n FROM chunks WHERE generation_id = ?", activeId)).toBe(live);
      expect(deletedVectors).toEqual(expect.arrayContaining(vectors.map((row) => row.vector_id)));
      // Who, when and how many documents. Nothing about what a rollback would do.
      expect(await line()).toEqual({ ...before, emptied: true, chunks: 0, comesBack: 0, readersChanged: 0 });
      const refused = await call(`/admin/generations/${old}/rollback`, admin(), { method: "POST" });
      expect(refused.status).toBe(409);
      expect(((await refused.json()) as { message: string }).message).toMatch(/too old/);
      expect(await activeGenerationId(env.CORPUS_DB as never)).toBe(activeId);
    } finally {
      await env.CORPUS_DB.prepare("DELETE FROM corpus_generations WHERE id LIKE ?").bind(`${old}%`).run();
    }
  });
});

describe("audit rows for draft changes", () => {
  it("an upload writes one row with its files; a replay and a refused upload write none", async () => {
    const json = baseBody({ files: [{ name: "Leave Policy.md", size: 20 }, { name: "Travel.md", size: 5 }] });
    const created = await call("/admin/uploads", admin(), { json });
    const { batchId } = (await created.json()) as UploadCreated;
    const files = await env.CORPUS_DB.prepare("SELECT document_id, file_name FROM upload_files WHERE batch_id = ? ORDER BY file_name")
      .bind(batchId)
      .all<{ document_id: string; file_name: string }>();
    const [row, ...others] = await auditRows(created.headers.get("x-request-id")!);
    expect(others).toEqual([]);
    expect(row).toMatchObject({ action: "upload.create", target_type: "upload", target_id: batchId, admin_principal_id: "member-jordan" });
    expect((JSON.parse(row.after_json!) as { files: unknown }).files).toEqual(
      files.results.map((file) => ({ documentId: file.document_id, name: file.file_name })),
    );

    const before = await totalAudits();
    expect((await call("/admin/uploads", admin(), { json })).status).toBe(200);
    expect((await call("/admin/uploads", admin(), { json: baseBody({ files: [{ name: "travel.md", size: 9 }] }) })).status).toBe(400);
    expect(await totalAudits()).toBe(before);
  });

  it("promote, discard and re-index each write one row in the batch that makes the change", async () => {
    await createBatch();
    const draft = (await env.CORPUS_DB.prepare("SELECT generation_id FROM drafts").first<{ generation_id: string }>())!.generation_id;
    await env.CORPUS_DB.prepare("UPDATE corpus_generations SET state = 'ready' WHERE id = ?").bind(draft).run();
    await env.CORPUS_DB.prepare("INSERT INTO draft_checks (generation_id, status, reconciled, acl_leaks, started_at) VALUES (?, 'passed', 1, 0, 1)").bind(draft).run();
    const promoted = await draftStep(draft, "promote");
    expect(promoted.status).toBe(200);
    expect(await auditRows(promoted.headers.get("x-request-id")!)).toEqual([
      expect.objectContaining({ action: "generation.promote", target_id: draft, admin_principal_id: "member-jordan" }),
    ]);

    const reindexed = await call("/admin/reindex", admin(), { method: "POST" });
    expect(reindexed.status).toBe(200);
    const reindexDraft = ((await reindexed.json()) as ReindexResponse).generationId;
    expect(await auditRows(reindexed.headers.get("x-request-id")!)).toEqual([
      expect.objectContaining({ action: "draft.reindex", target_id: reindexDraft }),
    ]);
    // A refused re-index (a draft is open) writes nothing.
    const refused = await call("/admin/reindex", admin(), { method: "POST" });
    expect(refused.status).toBe(409);
    expect(await auditRows(refused.headers.get("x-request-id")!)).toEqual([]);

    const discarded = await draftStep(reindexDraft, "discard");
    expect(discarded.status).toBe(200);
    expect(await auditRows(discarded.headers.get("x-request-id")!)).toEqual([
      expect.objectContaining({ action: "draft.discard", target_id: reindexDraft }),
    ]);
    // A promote the checks refuse writes no row.
    await createBatch();
    const building = (await env.CORPUS_DB.prepare("SELECT generation_id FROM drafts WHERE closed_at IS NULL").first<{ generation_id: string }>())!.generation_id;
    const refusedPromote = await draftStep(building, "promote");
    expect(refusedPromote.status).toBe(400);
    expect(await auditRows(refusedPromote.headers.get("x-request-id")!)).toEqual([]);
    // Restore the seeded generation for the following tests.
    await env.CORPUS_DB.prepare("UPDATE corpus_generations SET state = 'archived' WHERE id = ?").bind(draft).run();
  });
});

describe("Sources history", () => {
  it("keeps closed drafts with how they ended and their check codes, and connector syncs with their errors", async () => {
    await createBatch();
    const discarded = (await env.CORPUS_DB.prepare("SELECT generation_id FROM drafts").first<{ generation_id: string }>())!.generation_id;
    await env.CORPUS_DB.prepare(
      "INSERT INTO draft_checks (generation_id, status, reconciled, error_code, started_at, finished_at) VALUES (?, 'failed', 0, 'RECONCILIATION_FAILED', 1, 2)",
    ).bind(discarded).run();
    await draftStep(discarded, "discard");
    const { connectorId } = await githubConnector();
    await env.CORPUS_DB.prepare(
      `INSERT INTO connector_syncs (id, connector_id, idempotency_key, status, owner, repo, branch, path_prefix, access_scope,
         error_code, requested_by, deadline_at, created_at, updated_at, finished_at)
       VALUES ('cs-history', ?, 'k-history', 'failed', 'brightwell', 'handbook', 'main', '', 'public',
         'TOKEN_REJECTED', 'member-jordan', 9, 5, 6, 6)`,
    ).bind(connectorId).run();
    try {
      const view = (await (await call("/admin/sources", admin())).json()) as SourcesResponse;
      expect(view.history.drafts[0]).toMatchObject({
        id: discarded,
        kind: "upload",
        outcome: "discarded",
        errorCode: "DISCARDED",
        checksErrorCode: "RECONCILIATION_FAILED",
      });
      expect(view.history.syncs).toContainEqual(
        expect.objectContaining({ id: "cs-history", provider: "github", name: "brightwell/handbook", status: "failed", errorCode: "TOKEN_REJECTED" }),
      );
    } finally {
      await env.CORPUS_DB.prepare("DELETE FROM connector_syncs WHERE id = 'cs-history'").run();
    }
  });

  it("lists Google Drive syncs with GitHub's, newest first, each naming its folder", async () => {
    const { connectorId } = await githubConnector();
    await env.CORPUS_DB.batch([
      env.CORPUS_DB.prepare(
        `INSERT INTO connector_syncs (id, connector_id, idempotency_key, status, owner, repo, branch, path_prefix, access_scope,
           requested_by, deadline_at, created_at, updated_at, finished_at)
         VALUES ('cs-older', ?, 'k-older', 'no_changes', 'brightwell', 'handbook', 'main', '', 'public', 'member-jordan', 9, 5, 6, 6)`,
      ).bind(connectorId),
      env.CORPUS_DB.prepare(
        `INSERT INTO sources (id, kind, display_name, config_json, created_at) VALUES ('source-df-history', 'http', 'Policies', '{}', 1)`,
      ),
      env.CORPUS_DB.prepare(
        `INSERT INTO drive_folders (id, source_id, folder_id, name, access_scope, state, next_sync_at, created_by, updated_by, created_at, updated_at)
         VALUES ('df-history', 'source-df-history', 'folder-history', 'Policies', 'public', 'connected', 9, 'member-jordan', 'member-jordan', 1, 1)`,
      ),
      env.CORPUS_DB.prepare(
        `INSERT INTO drive_syncs (id, drive_folder_id, idempotency_key, trigger_kind, status, access_scope, error_code, error_item,
           requested_by, deadline_at, created_at, updated_at, finished_at)
         VALUES ('ds-newer', 'df-history', 'k-drive', 'manual', 'failed', 'public', 'SUBFOLDER_CLOSED', 'Archive', 'member-jordan', 9, 7, 8, 8)`,
      ),
    ]);
    try {
      const view = (await (await call("/admin/sources", admin())).json()) as SourcesResponse;
      expect(view.history.syncs.filter((sync) => sync.id === "cs-older" || sync.id === "ds-newer")).toEqual([
        { id: "ds-newer", provider: "drive", name: "Policies", status: "failed", errorCode: "SUBFOLDER_CLOSED", errorItem: "Archive", skipped: 0, createdAt: 7, finishedAt: 8 },
        { id: "cs-older", provider: "github", name: "brightwell/handbook", status: "no_changes", errorCode: null, errorItem: null, skipped: 0, createdAt: 5, finishedAt: 6 },
      ]);
      // Only a folder's newest finished sync still knows which files it left out.
      const finished = (id: string, at: number) =>
        env.CORPUS_DB.prepare(
          `INSERT INTO drive_syncs (id, drive_folder_id, idempotency_key, trigger_kind, status, access_scope, requested_by, deadline_at, created_at, updated_at, finished_at)
           VALUES (?, 'df-history', ?, 'manual', 'succeeded', 'public', 'member-jordan', 99, ?, ?, ?)`,
        ).bind(id, id, at, at, at);
      await env.CORPUS_DB.batch([
        finished("ds-past", 5),
        finished("ds-last", 6),
        env.CORPUS_DB.prepare(
          `INSERT INTO drive_file_issues (drive_folder_id, file_id, version, name, error_code, updated_at) VALUES ('df-history', 'f-1', '1', 'Recording.mp4', 'UNSUPPORTED_TYPE', 6)`,
        ),
      ]);
      const after = (await (await call("/admin/sources", admin())).json()) as SourcesResponse;
      expect(Object.fromEntries(after.history.syncs.filter(({ id }) => id.startsWith("ds-")).map(({ id, skipped }) => [id, skipped]))).toEqual({
        "ds-newer": 0,
        "ds-last": 1,
        "ds-past": 0,
      });
    } finally {
      await env.CORPUS_DB.batch(
        [
          "DELETE FROM drive_file_issues WHERE drive_folder_id = 'df-history'",
          "DELETE FROM drive_syncs WHERE drive_folder_id = 'df-history'",
          "DELETE FROM drive_folders WHERE id = 'df-history'",
          "DELETE FROM sources WHERE id = 'source-df-history'",
          "DELETE FROM connector_syncs WHERE id = 'cs-older'",
        ].map((sql) => env.CORPUS_DB.prepare(sql)),
      );
    }
  });
});
