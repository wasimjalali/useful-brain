import { introspectWorkflowInstance } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { aclFilterFor, aclSqlAndParams, canAccessChunk, readableDocumentPredicate, type Principal } from "../../../src/lib/acl/access";
import { sealToken } from "../../../src/lib/connectors/token-envelope";
import { sha256Hex } from "../../../src/lib/ingest/digests";
import { decideChecks } from "../../../src/lib/ingest/draft-checks";
import {
  copyBaseChunkPage,
  copyBaseDocuments,
  finalizeDocument,
  UPLOADS_SOURCE_ID,
  writeDocumentChunks,
  type DocumentToIndex,
} from "../../../src/lib/ingest/draft-index";
import { draftChanges, syncedSourceAclCheck } from "../../../src/lib/ingest/synced-source-checks";
import { readersToAcl, type UploadAcl } from "../../../src/lib/ingest/upload-validation";
import { CloudflareKnowledgePipeline, type CorpusSql } from "../../../src/lib/retrieve/cloudflare-pipeline";
import { WorkersAiReranker } from "../../../src/lib/retrieve/workers-ai-reranker";
import { promoteGeneration } from "../../../src/lib/store/corpus-d1";
import { seedCorpusDocuments } from "../../../src/lib/store/corpus-seed";
import { listLibrary } from "../../../src/lib/store/library-queries";
import { endSyncNothingChanged, linkSyncToDraft, syncDocumentId, syncFileId } from "../../../src/lib/store/connector-syncs";
import { createGithubConnector } from "../../../src/lib/store/connectors";
import { claimDiscard, ensureOpenDraft } from "../../../src/lib/store/drafts";
import { seededRandom, type SeededRandom } from "../../../src/test/seeded-random";
import { ACTIVE_DOCUMENTS, db, fakeAi, resetPipeline } from "./helpers";

// A synthetic canary token for the made-up Brightwell repository. The key pair is generated per run, never committed.
const CANARY = "github_pat_CANARYbrightwellSYNC000000000000000000000000001";
const CONNECTOR = "conn-gh-sync";
const SOURCE = "source-gh-sync";
const OWNER = "brightwell-synthetic";
const REPO = "handbook";
const COMMIT = "0c1d2e3f405162738495a6b7c8d9e0f1a2b3c4d5";
const ENGINEERING = readersToAcl({ kind: "departments", names: ["engineering"] });
const HR = readersToAcl({ kind: "departments", names: ["hr"] });

type RepoFile = { path: string; content: string; mode?: string; size?: number };
const REPOSITORY: RepoFile[] = [
  { path: "README.md", content: "# Handbook repo\n\nOutside the synced prefix." },
  { path: "docs/engineering/onboarding.md", content: "# Engineering Onboarding\n\nNew engineers pair with a buddy for two weeks." },
  { path: "docs/engineering/deploys.md", content: "# Deploys\n\nDeploys go out on Tuesdays after the change review." },
  { path: "docs/notes.txt", content: "Release notes live in the engineering wiki." },
  { path: "docs/link.md", content: "docs/notes.txt", mode: "120000" },
];

const shaOf = async (content: string) => (await sha256Hex(`blob:${content}`)).slice(0, 40);
const enc = (text: string) => new TextEncoder().encode(text);

let publicJwk: JsonWebKey;
let privateKey: string;

/** What the fake GitHub serves. `override` answers a request before the recorded routes do. */
let repoFiles: RepoFile[] = REPOSITORY;
let truncated = false;
let override: ((url: URL) => Response | null) | null = null;
let fetchSpy: ReturnType<typeof vi.spyOn>;
const consoleLines: string[] = [];

function rateHeaders(remaining = 4999): Record<string, string> {
  return { "x-ratelimit-remaining": String(remaining), "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 3600) };
}

async function fakeGithub(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const request = input instanceof Request ? input : new Request(input, init);
  const url = new URL(request.url);
  const early = override?.(url);
  if (early) {
    return early;
  }
  const json = (body: unknown) => Response.json(body, { headers: rateHeaders() });
  const base = `/repos/${OWNER}/${REPO}`;
  if (url.pathname === base) {
    return json({ full_name: `${OWNER}/${REPO}`, default_branch: "main" });
  }
  if (url.pathname === `${base}/branches/main`) {
    return json({ name: "main", commit: { sha: COMMIT } });
  }
  if (url.pathname === `${base}/git/trees/${COMMIT}`) {
    const tree = await Promise.all(
      repoFiles.map(async (file) => ({
        path: file.path,
        mode: file.mode ?? "100644",
        type: "blob",
        sha: await shaOf(file.content),
        size: file.size ?? enc(file.content).byteLength,
      })),
    );
    return json({ sha: COMMIT, truncated, tree });
  }
  for (const file of repoFiles) {
    if (url.pathname === `${base}/git/blobs/${await shaOf(file.content)}`) {
      return new Response(enc(file.content), { headers: rateHeaders() });
    }
  }
  return new Response("not found", { status: 404 });
}

const githubCalls = () => fetchSpy.mock.calls.length;

beforeAll(async () => {
  const pair = (await crypto.subtle.generateKey(
    { name: "RSA-OAEP", modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["wrapKey", "unwrapKey"],
  )) as CryptoKeyPair;
  publicJwk = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as JsonWebKey;
  privateKey = JSON.stringify(await crypto.subtle.exportKey("jwk", pair.privateKey));
  await env.CORPUS_DB.prepare("DELETE FROM connector_syncs").run();
  await createGithubConnector(db(), {
    id: CONNECTOR,
    sourceId: SOURCE,
    target: { owner: OWNER, repo: REPO, branch: "main", pathPrefix: "docs", acl: ENGINEERING },
    sealed: await sealToken(CANARY, CONNECTOR, publicJwk),
    createdBy: "admin-test",
  });
}, 60_000);

beforeEach(async () => {
  await resetPipeline();
  await env.CORPUS_DB.prepare("DELETE FROM connector_syncs").run();
  const sealed = await sealToken(CANARY, CONNECTOR, publicJwk);
  await env.CORPUS_DB.prepare(
    `UPDATE connectors SET status = 'connected', revoked_at = NULL, token_ciphertext = ?, token_iv = ?,
       token_wrapped_key = ?, token_key_id = ?, path_prefix = 'docs', access_scope = 'department',
       allowed_roles = '[]', allowed_departments = '["engineering"]' WHERE id = ?`,
  )
    .bind(sealed.ciphertext, sealed.iv, sealed.wrappedKey, sealed.keyId, CONNECTOR)
    .run();
  (env as unknown as Record<string, unknown>).CONNECTOR_TOKEN_PRIVATE_KEY = privateKey;
  repoFiles = REPOSITORY;
  truncated = false;
  override = null;
  fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(fakeGithub);
  consoleLines.length = 0;
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      consoleLines.push(args.map((arg) => (arg instanceof Error ? `${arg.name}: ${arg.message}` : String(arg))).join(" "));
    });
  }
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function queueSync(options: { acl?: UploadAcl; prefix?: string; deadlineAt?: number } = {}): Promise<string> {
  const id = `cs-${crypto.randomUUID()}`;
  const acl = options.acl ?? ENGINEERING;
  const now = Date.now();
  await env.CORPUS_DB.prepare(
    `INSERT INTO connector_syncs (id, connector_id, idempotency_key, status, owner, repo, branch, path_prefix,
       access_scope, allowed_roles, allowed_departments, requested_by, deadline_at, job_enqueued_at, created_at, updated_at)
     VALUES (?, ?, ?, 'queued', ?, ?, 'main', ?, ?, ?, ?, 'admin-test', ?, ?, ?, ?)`,
  )
    .bind(
      id,
      CONNECTOR,
      id,
      OWNER,
      REPO,
      options.prefix ?? "docs",
      acl.accessScope,
      JSON.stringify(acl.allowedRoles),
      JSON.stringify(acl.allowedDepartments),
      options.deadlineAt ?? now + 2 * 60 * 60 * 1000,
      now,
      now,
      now,
    )
    .run();
  return id;
}

/**
 * Swaps the corpus binding for one whose statements matching `when` first run
 * `before`, so a test can land a promotion or a discard at an exact point of a
 * step. Restored by the returned function.
 */
function interleave(when: (sql: string) => boolean, before: () => Promise<void>): () => void {
  const real = env.CORPUS_DB;
  type Statement = ReturnType<typeof real.prepare>;
  const wrap = (statement: Statement, sql: string): Statement =>
    new Proxy(statement, {
      get(target, key) {
        if (key === "bind") {
          return (...values: unknown[]) => wrap(target.bind(...values), sql);
        }
        if (key === "run" || key === "first" || key === "all") {
          return async (...args: unknown[]) => {
            if (when(sql)) {
              await before();
            }
            return (target[key] as (...a: unknown[]) => Promise<unknown>).apply(target, args);
          };
        }
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  const statements = new WeakMap<object, Statement>();
  const proxied = new Proxy(real, {
    get(target, key) {
      if (key === "prepare") {
        return (sql: string) => {
          const realStatement = target.prepare(sql);
          const wrapped = wrap(realStatement, sql);
          statements.set(wrapped, realStatement);
          return wrapped;
        };
      }
      if (key === "batch") {
        return (list: Statement[]) => target.batch(list.map((statement) => statements.get(statement) ?? statement));
      }
      const value = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  (env as unknown as Record<string, unknown>).CORPUS_DB = proxied;
  return () => {
    (env as unknown as Record<string, unknown>).CORPUS_DB = real;
  };
}

function recordCreates(): string[] {
  const created: string[] = [];
  const realCreate = env.INGESTION_WORKFLOW.create.bind(env.INGESTION_WORKFLOW);
  vi.spyOn(env.INGESTION_WORKFLOW, "create").mockImplementation(async (options) => {
    created.push(options!.id!);
    return realCreate(options);
  });
  return created;
}

type Instance = Awaited<ReturnType<typeof introspectWorkflowInstance>>;
type Modify = Parameters<Instance["modify"]>[0];

/**
 * Runs one sync instance to the end. Its draft and file jobs run beside it, as
 * they do in production. A file job that starts before the base copy is done
 * sleeps before it looks again, so the file instances (their ids are derived
 * from the sync id and path) get their sleeps disabled too.
 */
async function runSync(id: string, options: { modify?: Modify; inspect?: (instance: Instance) => Promise<void> } = {}) {
  await using children = new AsyncDisposableStack();
  for (const file of repoFiles) {
    const child = children.use(await introspectWorkflowInstance(env.INGESTION_WORKFLOW, await syncFileId(id, file.path)));
    await child.modify(async (m) => {
      await m.disableSleeps();
      await m.disableRetryDelays();
    });
  }
  await using instance = await introspectWorkflowInstance(env.INGESTION_WORKFLOW, id);
  await instance.modify(async (m) => {
    await m.disableSleeps();
    await m.disableRetryDelays();
    await options.modify?.(m);
  });
  await env.INGESTION_WORKFLOW.create({ id, params: { jobId: id, idempotencyKey: id } });
  await instance.waitForStatus("complete");
  await options.inspect?.(instance);
  return (await instance.getOutput()) as { outcome: string; sync?: string };
}

async function syncRow(id: string) {
  return env.CORPUS_DB.prepare("SELECT status, error_code, generation_id, commit_sha FROM connector_syncs WHERE id = ?")
    .bind(id)
    .first<{ status: string; error_code: string | null; generation_id: string | null; commit_sha: string | null }>();
}

async function generationState(id: string) {
  return env.CORPUS_DB.prepare(
    "SELECT g.state, g.error_code, d.closed_at FROM corpus_generations g LEFT JOIN drafts d ON d.generation_id = g.id WHERE g.id = ?",
  )
    .bind(id)
    .first<{ state: string; error_code: string | null; closed_at: number | null }>();
}

async function count(sql: string, ...values: unknown[]): Promise<number> {
  const row = await env.CORPUS_DB.prepare(sql).bind(...values).first<{ n: number }>();
  return row?.n ?? 0;
}

async function draftCatalog(generationId: string) {
  const rows = await env.CORPUS_DB.prepare(
    `SELECT k.document_id, k.file_name, k.metadata, k.allowed_departments, d.source_id, d.path
     FROM document_catalog k JOIN documents d ON d.id = k.document_id WHERE k.generation_id = ? AND d.source_id = ?
     ORDER BY k.file_name`,
  )
    .bind(generationId, SOURCE)
    .all<{ document_id: string; file_name: string; metadata: string; allowed_departments: string; source_id: string; path: string }>();
  return rows.results;
}

/** An active generation holding the Brightwell base plus these synced documents, as an earlier promoted sync left them. */
async function seedSynced(files: Array<{ path: string; content: string; acl: UploadAcl; sha?: string }>) {
  const synced = await Promise.all(
    files.map(async (file) => ({
      documentId: await syncDocumentId(SOURCE, file.path),
      title: file.path,
      sourceName: file.path,
      sourcePath: `${OWNER}/${REPO}/${file.path}`,
      accessScope: file.acl.accessScope,
      allowedRoles: file.acl.allowedRoles,
      allowedDepartments: file.acl.allowedDepartments,
      body: file.content,
      metadata: { source_path: file.path, source_sha: file.sha ?? (await shaOf(file.content)) },
    })),
  );
  const result = await seedCorpusDocuments({ db: db(), documents: [...ACTIVE_DOCUMENTS, ...synced] });
  for (const doc of synced) {
    await env.CORPUS_DB.prepare("UPDATE documents SET source_id = ? WHERE id = ?").bind(SOURCE, doc.documentId).run();
    await env.CORPUS_DB.prepare("UPDATE document_catalog SET file_name = ? WHERE document_id = ? AND generation_id = ?")
      .bind(doc.sourceName, doc.documentId, result.generationId)
      .run();
  }
  await promoteGeneration(db(), result.generationId);
  return result.generationId;
}

async function seedBase() {
  const result = await seedCorpusDocuments({ db: db(), documents: ACTIVE_DOCUMENTS });
  await promoteGeneration(db(), result.generationId);
  return result.generationId;
}

describe("a sync into its own draft", () => {
  it("syncs the regular text files under the prefix with the snapshot ACL and the connector source", async () => {
    await seedBase();
    const id = await queueSync();
    const output = await runSync(id);
    expect(output).toMatchObject({ outcome: "sync", sync: "succeeded" });
    const sync = await syncRow(id);
    expect(sync).toMatchObject({ status: "succeeded", error_code: null, commit_sha: COMMIT });
    const catalog = await draftCatalog(sync!.generation_id!);
    // README is outside the prefix and the symlink is skipped by its mode.
    expect(catalog.map((row) => row.file_name)).toEqual([
      "docs/engineering/deploys.md",
      "docs/engineering/onboarding.md",
      "docs/notes.txt",
    ]);
    for (const row of catalog) {
      const path = row.file_name;
      expect(row.document_id).toBe(await syncDocumentId(SOURCE, path));
      expect(row.path).toBe(`${OWNER}/${REPO}/${path}`);
      expect(JSON.parse(row.allowed_departments)).toEqual(["engineering"]);
      const content = REPOSITORY.find((file) => file.path === path)!.content;
      expect(JSON.parse(row.metadata)).toMatchObject({ source_path: path, source_sha: await shaOf(content) });
      const chunkAcl = await env.CORPUS_DB.prepare(
        "SELECT DISTINCT access_scope, allowed_departments FROM chunks WHERE generation_id = ? AND document_id = ?",
      )
        .bind(sync!.generation_id, row.document_id)
        .all();
      expect(chunkAcl.results).toEqual([{ access_scope: "department", allowed_departments: '["engineering"]' }]);
      // Content-addressed, so a re-run writes the same key.
      expect(await env.SOURCES.head(`connectors/${CONNECTOR}/${await shaOf(content)}`)).not.toBeNull();
    }
    // The Library reads the sync's draft through its ACL'd catalog query: a synced file carries no
    // effective date, and the seeded base document keeps its own.
    const library = await listLibrary(db(), sync!.generation_id!, { userId: "u-eng", roles: [], departments: ["engineering"] });
    const syncedIds = await Promise.all(catalog.map((row) => syncDocumentId(SOURCE, row.file_name)));
    expect(library.filter((doc) => syncedIds.includes(doc.id)).map((doc) => doc.effectiveDate)).toEqual([null, null, null]);
    expect(library.find((doc) => doc.id === "base-handbook")?.effectiveDate).toBe("2026-02-01");
    // The base documents were copied in; the sync's draft finalized and ran its checks.
    expect(await count("SELECT COUNT(*) AS n FROM document_catalog WHERE generation_id = ?", sync!.generation_id)).toBe(
      ACTIVE_DOCUMENTS.length + 3,
    );
    expect(await generationState(sync!.generation_id!)).toMatchObject({ state: "reconciling", closed_at: null });
    // repository + branch + tree + three blobs, one at a time.
    expect(githubCalls()).toBe(6);
  });

  it("reads only its snapshot, so an edit to the connector mid-sync changes nothing it lists or writes", async () => {
    await seedBase();
    const id = await queueSync();
    await env.CORPUS_DB.prepare("UPDATE connectors SET path_prefix = '', access_scope = 'public', allowed_departments = '[]' WHERE id = ?")
      .bind(CONNECTOR)
      .run();
    await runSync(id);
    const catalog = await draftCatalog((await syncRow(id))!.generation_id!);
    expect(catalog).toHaveLength(3);
    expect(catalog.every((row) => row.allowed_departments === '["engineering"]')).toBe(true);
  });

  it("ends no_changes without opening a draft when the active generation already holds every file", async () => {
    const content = REPOSITORY.filter((file) => file.path.startsWith("docs/") && !file.mode);
    await seedSynced(content.map((file) => ({ ...file, acl: ENGINEERING })));
    const id = await queueSync();
    expect(await runSync(id)).toMatchObject({ sync: "no_changes" });
    expect(await syncRow(id)).toMatchObject({ status: "no_changes", generation_id: null });
    expect(await count("SELECT COUNT(*) AS n FROM drafts")).toBe(0);
  });
});

describe("resync, removal and failures", () => {
  it("re-ingests a changed file, keeps an unchanged one and removes a stale one, all after a complete listing", async () => {
    const onboarding = REPOSITORY[1];
    await seedSynced([
      { ...onboarding, acl: ENGINEERING },
      { path: "docs/engineering/deploys.md", content: "# Deploys\n\nOld deploy day was Friday.", acl: ENGINEERING },
      { path: "docs/retired.md", content: "# Retired\n\nThis page was deleted upstream.", acl: ENGINEERING },
    ]);
    const id = await queueSync();
    await runSync(id);
    const generationId = (await syncRow(id))!.generation_id!;
    const files = await env.CORPUS_DB.prepare("SELECT source_path FROM upload_files ORDER BY source_path").all<{ source_path: string }>();
    // Only the changed and added files were fetched; the unchanged one stayed as copied from the base.
    expect(files.results.map((row) => row.source_path)).toEqual(["docs/engineering/deploys.md", "docs/notes.txt"]);
    expect((await draftCatalog(generationId)).map((row) => row.file_name)).toEqual([
      "docs/engineering/deploys.md",
      "docs/engineering/onboarding.md",
      "docs/notes.txt",
    ]);
    const deploys = await env.CORPUS_DB.prepare("SELECT body FROM document_bodies WHERE generation_id = ? AND document_id = ?")
      .bind(generationId, await syncDocumentId(SOURCE, "docs/engineering/deploys.md"))
      .first<{ body: string }>();
    expect(deploys?.body).toContain("Tuesdays");
  });

  it.each([
    ["a truncated tree", "TREE_TRUNCATED", () => (truncated = true)],
    ["a listing over the file cap", "SYNC_TOO_LARGE", () => (repoFiles = [...REPOSITORY, { path: "docs/huge.txt", content: "x", size: 26 * 1024 * 1024 }])],
    ["a matching blob without a size", "LISTING_INVALID", () => (repoFiles = [...REPOSITORY, { path: "docs/odd.md", content: "x", size: Number.NaN }])],
  ])("fails %s without opening a draft or removing anything", async (_name, code, arrange) => {
    await seedSynced([{ path: "docs/retired.md", content: "# Retired\n\nStill here.", acl: ENGINEERING }]);
    arrange();
    const id = await queueSync();
    await runSync(id);
    expect(await syncRow(id)).toMatchObject({ status: "failed", error_code: code, generation_id: null });
    expect(await count("SELECT COUNT(*) AS n FROM drafts")).toBe(0);
  });

  it("removes the previous version of a file emptied on GitHub", async () => {
    const previous = { path: "docs/engineering/deploys.md", content: "# Deploys\n\nPrevious wording.", acl: ENGINEERING };
    repoFiles = [{ path: "docs/engineering/deploys.md", content: "" }];
    await seedSynced([previous]);
    const id = await queueSync({ acl: ENGINEERING });
    await runSync(id);
    const row = await syncRow(id);
    expect(row).toMatchObject({ status: "succeeded" });
    expect(await env.CORPUS_DB.prepare("SELECT stage, error_code FROM upload_files").first()).toEqual({ stage: "failed", error_code: "EMPTY_FILE" });
    const documentId = await syncDocumentId(SOURCE, previous.path);
    expect(await count("SELECT COUNT(*) AS n FROM document_catalog WHERE generation_id = ? AND document_id = ?", row!.generation_id, documentId)).toBe(0);
  });

  it("ends no_changes and discards its draft when every fetched file failed permanently and nothing goes", async () => {
    // An empty file is fetched and fails EMPTY_FILE on every sync.
    const content = REPOSITORY.filter((file) => file.path.startsWith("docs/") && !file.mode);
    await seedSynced(content.map((file) => ({ ...file, acl: ENGINEERING })));
    repoFiles = [...REPOSITORY, { path: "docs/engineering/blank.md", content: "" }];
    const id = await queueSync({ acl: ENGINEERING });
    expect(await runSync(id)).toMatchObject({ sync: "no_changes" });
    const row = await syncRow(id);
    expect(row).toMatchObject({ status: "no_changes" });
    expect(await generationState(row!.generation_id!)).toMatchObject({ state: "failed", error_code: "DISCARDED" });
    expect(await count("SELECT COUNT(*) AS n FROM drafts WHERE closed_at IS NULL")).toBe(0);
  });

  it("keeps a draft an upload or an admin's change joined, even when every synced file failed", async () => {
    await seedBase();
    const id = await queueSync();
    const { draft } = await ensureOpenDraft(env.CORPUS_DB, { kind: "upload", createdBy: "admin" });
    expect(await linkSyncToDraft(env.CORPUS_DB, { syncId: id, generationId: draft.generationId })).toBe(true);
    await env.CORPUS_DB.prepare(
      `INSERT INTO upload_batches (id, generation_id, created_by, access_scope, idempotency_key, created_at)
       VALUES ('admin-batch', ?, 'admin', 'public', 'admin-batch', 1)`,
    )
      .bind(draft.generationId)
      .run();
    expect(await endSyncNothingChanged(env.CORPUS_DB, { syncId: id, generationId: draft.generationId })).toBe(false);
    expect(await syncRow(id)).toMatchObject({ status: "running" });
    expect(await generationState(draft.generationId)).toMatchObject({ state: "draft", closed_at: null });

    await env.CORPUS_DB.batch([
      env.CORPUS_DB.prepare("DELETE FROM upload_batches WHERE id = 'admin-batch'"),
      env.CORPUS_DB.prepare(
        `INSERT INTO draft_actions (id, generation_id, kind, document_id, status, requested_by, created_at)
         VALUES ('admin-change', ?, 'remove', 'base-salary', 'pending', 'admin', 1)`,
      ).bind(draft.generationId),
    ]);
    expect(await endSyncNothingChanged(env.CORPUS_DB, { syncId: id, generationId: draft.generationId })).toBe(false);
    expect(await generationState(draft.generationId)).toMatchObject({ state: "draft", closed_at: null });

    await env.CORPUS_DB.prepare("DELETE FROM draft_actions WHERE id = 'admin-change'").run();
    for (let run = 0; run < 2; run += 1) {
      expect(await endSyncNothingChanged(env.CORPUS_DB, { syncId: id, generationId: draft.generationId })).toBe(true);
    }
    expect(await syncRow(id)).toMatchObject({ status: "no_changes" });
    expect(await generationState(draft.generationId)).toMatchObject({ state: "failed", error_code: "DISCARDED" });
  });

  it("keeps a permanently failed file's previous version only while its ACL equals the snapshot", async () => {
    const previous = { path: "docs/engineering/deploys.md", content: "# Deploys\n\nPrevious wording.", acl: ENGINEERING };
    // Changed on GitHub but now over the per-file cap, so it fails FILE_TOO_LARGE without a fetch.
    const oversized = { path: previous.path, content: "# Deploys\n\nNew wording.", size: 2 * 1024 * 1024 };
    const documentId = await syncDocumentId(SOURCE, previous.path);

    // On its own, the oversized file has nothing to add or remove: no draft opens.
    repoFiles = [oversized];
    await seedSynced([previous]);
    const alone = await queueSync({ acl: ENGINEERING });
    expect(await runSync(alone)).toMatchObject({ sync: "no_changes" });
    expect(await syncRow(alone)).toMatchObject({ status: "no_changes", generation_id: null });
    expect(await count("SELECT COUNT(*) AS n FROM drafts")).toBe(0);

    await resetPipeline();
    repoFiles = [oversized, { path: "docs/engineering/oncall.md", content: "# On-call\n\nRotates weekly." }];
    await seedSynced([previous]);
    const same = await queueSync({ acl: ENGINEERING });
    await runSync(same);
    const kept = await syncRow(same);
    expect(kept).toMatchObject({ status: "succeeded" });
    expect(await env.CORPUS_DB.prepare("SELECT error_code FROM upload_files WHERE stage = 'failed'").all()).toMatchObject({ results: [{ error_code: "FILE_TOO_LARGE" }] });
    expect(await count("SELECT COUNT(*) AS n FROM document_catalog WHERE generation_id = ? AND document_id = ?", kept!.generation_id, documentId)).toBe(1);
    // The kept version carries the snapshot ACL, so the source check finds no leak.
    expect(await count("SELECT acl_leaks AS n FROM draft_checks WHERE generation_id = ?", kept!.generation_id)).toBe(0);

    await resetPipeline();
    await seedSynced([previous]);
    const changedReaders = await queueSync({ acl: HR });
    await runSync(changedReaders);
    const removed = await syncRow(changedReaders);
    expect(removed).toMatchObject({ status: "succeeded" });
    expect(await count("SELECT COUNT(*) AS n FROM document_catalog WHERE generation_id = ? AND document_id = ?", removed!.generation_id, documentId)).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM chunks WHERE generation_id = ? AND document_id = ?", removed!.generation_id, documentId)).toBe(0);
    expect(await count("SELECT acl_leaks AS n FROM draft_checks WHERE generation_id = ?", removed!.generation_id)).toBe(0);
  });

  it("fails the sync and its draft on a transient fetch failure, so a mix of commits never finalizes", async () => {
    await seedBase();
    override = (url) => (url.pathname.includes("/git/blobs/") ? new Response("busy", { status: 502 }) : null);
    const id = await queueSync();
    await runSync(id);
    const sync = await syncRow(id);
    expect(sync).toMatchObject({ status: "failed", error_code: "GITHUB_UNAVAILABLE" });
    expect(await generationState(sync!.generation_id!)).toMatchObject({ state: "failed", error_code: "GITHUB_UNAVAILABLE" });
    expect(await count("SELECT COUNT(*) AS n FROM draft_checks WHERE generation_id = ?", sync!.generation_id)).toBe(0);
  });

  it("fails the sync and its draft when a file fails in a way a retry could fix", async () => {
    await seedBase();
    // The synced objects vanish before their file jobs read them, so those fail INTERNAL.
    const restore = interleave(
      (sql) => sql.includes("INSERT INTO upload_files"),
      async () => {
        const objects = await env.SOURCES.list({ prefix: `connectors/${CONNECTOR}/` });
        await env.SOURCES.delete(objects.objects.map((object) => object.key));
      },
    );
    onTestFinished(restore);
    const id = await queueSync();
    await runSync(id);
    const sync = await syncRow(id);
    expect(sync).toMatchObject({ status: "failed", error_code: "INTERNAL" });
    expect(await generationState(sync!.generation_id!)).toMatchObject({ state: "failed", error_code: "INTERNAL" });
  });

  it("flags the connector on a rejected token and deletes nothing", async () => {
    await seedSynced([{ path: "docs/retired.md", content: "# Retired\n\nStill here.", acl: ENGINEERING }]);
    override = (url) => (url.pathname.includes("/git/trees/") ? new Response('{"message":"Bad credentials"}', { status: 401 }) : null);
    const id = await queueSync();
    await runSync(id);
    expect(await syncRow(id)).toMatchObject({ status: "failed", error_code: "TOKEN_REJECTED", generation_id: null });
    const connector = await env.CORPUS_DB.prepare("SELECT status FROM connectors WHERE id = ?").bind(CONNECTOR).first();
    expect(connector).toEqual({ status: "needs_token" });
  });

  it("fails BRANCH_NOT_FOUND and leaves the connector connected", async () => {
    await seedBase();
    override = (url) => (url.pathname.includes("/branches/") ? new Response("{}", { status: 404 }) : null);
    const id = await queueSync();
    await runSync(id);
    expect(await syncRow(id)).toMatchObject({ status: "failed", error_code: "BRANCH_NOT_FOUND" });
    expect(await env.CORPUS_DB.prepare("SELECT status FROM connectors WHERE id = ?").bind(CONNECTOR).first()).toEqual({ status: "connected" });
  });
});

describe("fail closed before any GitHub call", () => {
  it.each([
    ["a revoked connector", "CONNECTOR_REVOKED", async () => {
      await env.CORPUS_DB.prepare(
        `UPDATE connectors SET status = 'revoked', revoked_at = 1, token_ciphertext = NULL, token_iv = NULL,
           token_wrapped_key = NULL, token_key_id = NULL WHERE id = ?`,
      ).bind(CONNECTOR).run();
    }],
    ["a missing private key", "KEY_UNAVAILABLE", async () => {
      (env as unknown as Record<string, unknown>).CONNECTOR_TOKEN_PRIVATE_KEY = undefined;
    }],
    ["an unknown key id", "KEY_UNAVAILABLE", async () => {
      await env.CORPUS_DB.prepare("UPDATE connectors SET token_key_id = 'another-key' WHERE id = ?").bind(CONNECTOR).run();
    }],
    ["a sync past its deadline", "TIMED_OUT", async () => {
      await env.CORPUS_DB.prepare("UPDATE connector_syncs SET deadline_at = 1").run();
    }],
  ])("%s stops the sync with %s", async (_name, code, arrange) => {
    await seedBase();
    const id = await queueSync();
    await arrange();
    await runSync(id);
    expect(await syncRow(id)).toMatchObject({ status: "failed", error_code: code });
    expect(githubCalls()).toBe(0);
  });

  it("a sync that is no longer queued does nothing", async () => {
    await seedBase();
    const id = await queueSync();
    await env.CORPUS_DB.prepare("UPDATE connector_syncs SET status = 'failed', error_code = 'TIMED_OUT', finished_at = 1 WHERE id = ?").bind(id).run();
    await runSync(id);
    expect(await syncRow(id)).toMatchObject({ status: "failed", error_code: "TIMED_OUT" });
    expect(githubCalls()).toBe(0);
  });
});

describe("a sync writes only into a draft it opened", () => {
  it("fails DRAFT_BUSY with nothing written while another draft is open", async () => {
    await seedBase();
    const { draft } = await ensureOpenDraft(db(), { kind: "upload", createdBy: "admin-test" });
    const id = await queueSync();
    await runSync(id);
    expect(await syncRow(id)).toMatchObject({ status: "failed", error_code: "DRAFT_BUSY", generation_id: null });
    expect(await count("SELECT COUNT(*) AS n FROM upload_batches")).toBe(0);
    expect(await generationState(draft.generationId)).toMatchObject({ state: "draft", closed_at: null });
  });

  it("fails BASE_CHANGED before opening anything when a promotion landed after the listing", async () => {
    await seedBase();
    const id = await queueSync();
    const file = { path: "docs/notes.txt", sha: await shaOf(REPOSITORY[3].content), size: 10 };
    const plan = { ok: true, files: [], add: [file], change: [], unchanged: [], remove: [], fetch: [file], tooLarge: [] };
    await runSync(id, {
      modify: async (m) => {
        // The listing diffed against a generation that is no longer active.
        await m.mockStepResult(
          { name: "sync-list" },
          { activeGenerationId: "g-superseded", connectorId: CONNECTOR, sourceId: SOURCE, plan, rate: { remaining: null, resetAtMs: null }, nowMs: Date.now() },
        );
      },
    });
    expect(await syncRow(id)).toMatchObject({ status: "failed", error_code: "BASE_CHANGED", generation_id: null });
    expect(await count("SELECT COUNT(*) AS n FROM drafts")).toBe(0);
  });

  it("fails BASE_CHANGED with nothing written when a promotion lands while it opens the draft, and that draft still gets its job", async () => {
    await seedBase();
    const created = recordCreates();
    const next = await seedCorpusDocuments({ db: db(), documents: ACTIVE_DOCUMENTS });
    // Reads of the active pointer: the listing's, the open step's check, then the draft's own base.
    let reads = 0;
    const restore = interleave(
      (sql) => sql.includes("FROM corpus_state") && (reads += 1) === 3,
      () => promoteGeneration(db(), next.generationId),
    );
    try {
      const id = await queueSync();
      await runSync(id);
      expect(await syncRow(id)).toMatchObject({ status: "failed", error_code: "BASE_CHANGED", generation_id: null });
    } finally {
      restore();
    }
    const draft = await env.CORPUS_DB.prepare("SELECT generation_id, base_generation_id, job_enqueued_at FROM drafts")
      .first<{ generation_id: string; base_generation_id: string; job_enqueued_at: number | null }>();
    expect(draft?.base_generation_id).toBe(next.generationId);
    expect(created).toContain(draft!.generation_id);
    expect(draft!.job_enqueued_at).not.toBeNull();
    expect(await count("SELECT COUNT(*) AS n FROM upload_batches")).toBe(0);
  });

  it("inserts no file row and starts no file job once a discard lands mid-sync", async () => {
    await seedBase();
    const created = recordCreates();
    const restore = interleave(
      (sql) => sql.includes("INSERT INTO upload_files"),
      async () => {
        const open = await env.CORPUS_DB.prepare("SELECT generation_id FROM drafts WHERE closed_at IS NULL").first<{ generation_id: string }>();
        if (open) {
          await claimDiscard(db(), open.generation_id);
        }
      },
    );
    const id = await queueSync();
    try {
      await runSync(id);
    } finally {
      restore();
    }
    expect(await syncRow(id)).toMatchObject({ status: "failed", error_code: "DISCARDED" });
    expect(await count("SELECT COUNT(*) AS n FROM upload_files")).toBe(0);
    const fileIds = await Promise.all(REPOSITORY.map((file) => syncFileId(id, file.path)));
    expect(created.filter((instance) => fileIds.includes(instance))).toEqual([]);
  });
});

describe("rate limits", () => {
  it("waits until GitHub's reset inside the deadline, then carries on", async () => {
    await seedBase();
    const resetSeconds = Math.floor(Date.now() / 1000) + 600;
    let limited = 1;
    override = (url) =>
      url.pathname.includes("/git/trees/") && limited-- > 0
        ? new Response("{}", { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(resetSeconds) } })
        : null;
    const id = await queueSync();
    await runSync(id, {
      inspect: async (instance) => {
        const wait = (await instance.waitForStepResult({ name: "rate-limit-wait-1" })) as { untilMs: number };
        expect(wait.untilMs).toBe(resetSeconds * 1000);
      },
    });
    expect(await syncRow(id)).toMatchObject({ status: "succeeded" });
  });

  it("fails RATE_LIMITED at once instead of starting a wait that would end after the deadline", async () => {
    await seedBase();
    const deadlineAt = Date.now() + 5 * 60 * 1000;
    override = (url) =>
      url.pathname.includes("/git/trees/") ? new Response("{}", { status: 429, headers: { "retry-after": "3600" } }) : null;
    const id = await queueSync({ deadlineAt });
    await runSync(id);
    expect(await syncRow(id)).toMatchObject({ status: "failed", error_code: "RATE_LIMITED" });
    // repository, branch and tree once: no retry ran before the time GitHub gave.
    expect(githubCalls()).toBe(3);
  });

  it("fails RATE_LIMITED after three waits", async () => {
    await seedBase();
    override = (url) => (url.pathname.includes("/branches/") ? new Response("{}", { status: 429 }) : null);
    const id = await queueSync();
    await runSync(id, {
      inspect: async (instance) => {
        for (const n of [1, 2, 3]) {
          const wait = (await instance.waitForStepResult({ name: `rate-limit-wait-${n}` })) as { sleepMs: number };
          // A bare 429 is a one-minute limit.
          expect(wait.sleepMs).toBe(60_000);
        }
      },
    });
    expect(await syncRow(id)).toMatchObject({ status: "failed", error_code: "RATE_LIMITED" });
    // repository, then the branch four times: three waits and the refusal.
    expect(githubCalls()).toBe(8);
  });
});

describe("no token outside the four encrypted columns", () => {
  it("never writes the token to logs, step outputs, D1 text, R2 keys or errors across a sync, a 401 and a 429", async () => {
    await seedBase();
    const outputs: unknown[] = [];
    const collect = (names: string[]) => async (instance: Instance) => {
      outputs.push(await instance.getOutput());
      for (const name of names) {
        outputs.push(await instance.waitForStepResult({ name }).catch((error: unknown) => String(error)));
      }
    };
    const ok = await queueSync();
    await runSync(ok, { inspect: collect(["sync-deadline", "sync-list", "sync-open", "sync-fetch-0", "sync-wait-0", "sync-succeed"]) });
    await resetPipeline();
    override = (url) => (url.pathname.includes("/git/trees/") ? new Response("{}", { status: 429 }) : null);
    const limited = await queueSync({ deadlineAt: Date.now() + 30_000 });
    await runSync(limited, { inspect: collect(["sync-list", "sync-fail"]) });
    override = (url) => (url.pathname.includes("/branches/") ? new Response("{}", { status: 401 }) : null);
    const rejected = await queueSync();
    await runSync(rejected, { inspect: collect(["sync-list", "sync-fail"]) });

    const haystack: string[] = [JSON.stringify(outputs), ...consoleLines];
    const tables = await env.CORPUS_DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '%fts%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'sqlite_%'").all<{ name: string }>();
    for (const { name } of tables.results) {
      const rows = await env.CORPUS_DB.prepare(`SELECT * FROM "${name}"`).all();
      haystack.push(JSON.stringify(rows.results));
    }
    const objects = await env.SOURCES.list({ prefix: "connectors/" });
    haystack.push(...objects.objects.map((object) => object.key));
    const base64 = btoa(CANARY);
    for (const text of haystack) {
      expect(text).not.toContain(CANARY);
      expect(text).not.toContain(base64);
      expect(text).not.toContain("CANARYbrightwell");
    }
    // The token did reach GitHub, only there.
    const sent = fetchSpy.mock.calls.map(([request]) => (request as Request).headers.get("authorization"));
    expect(sent.every((value) => value === `Bearer ${CANARY}`)).toBe(true);
  });
});

describe("ACL over synced documents", () => {
  const DEPARTMENTS = ["engineering", "finance", "hr", "legal"];
  const ROLES = ["director", "hr_manager", "manager"];
  const ctx = () => ({ db: db(), ai: null, vectors: null });

  function randomAcl(random: SeededRandom): UploadAcl {
    const kind = random.pick(["everyone", "departments", "roles"] as const);
    if (kind === "everyone") {
      return readersToAcl({ kind });
    }
    const pool = kind === "departments" ? DEPARTMENTS : ROLES;
    const names = pool.filter(() => random.chance(0.4));
    return readersToAcl({ kind, names: names.length > 0 ? names : [random.pick(pool)] });
  }

  function randomPrincipal(random: SeededRandom, id: number): Principal {
    return {
      userId: `brightwell-user-${id}`,
      roles: ["standard", ...ROLES.filter(() => random.chance(0.3)), ...(random.chance(0.3) ? ["admin"] : [])],
      departments: DEPARTMENTS.filter(() => random.chance(0.3)),
    };
  }

  /** Who the snapshot names as a reader, without the ACL code under test. */
  function named(acl: UploadAcl, principal: Principal): boolean {
    if (acl.accessScope === "public") return true;
    if (acl.accessScope === "department") return acl.allowedDepartments.some((name) => principal.departments.includes(name));
    return acl.allowedRoles.some((name) => principal.roles.includes(name));
  }

  /** Writes one document into the draft as a synced file job (or an upload) does. */
  async function writeDoc(generationId: string, input: { path: string; acl: UploadAcl; sourceId: string; body?: string }) {
    const body = input.body ?? `# ${input.path}\n\nSynthetic Brightwell notes about ${input.path}.`;
    const sha = await shaOf(body);
    const doc: DocumentToIndex = {
      documentId: input.sourceId === SOURCE ? await syncDocumentId(SOURCE, input.path) : `upl-${sha.slice(0, 12)}`,
      title: input.path,
      sourcePath: `${OWNER}/${REPO}/${input.path}`,
      sourceName: input.path,
      ...input.acl,
      metadata: { source_path: input.path, source_sha: sha },
      r2Key: `connectors/${CONNECTOR}/${sha}`,
      fileName: input.path,
    };
    await writeDocumentChunks(ctx(), { generationId, doc, body, documentSourceId: input.sourceId });
    await finalizeDocument(ctx(), { generationId, doc, body, department: null });
    return doc.documentId;
  }

  /** The synced documents a principal can read, by each path retrieval and the oracle take. */
  async function readableBy(generationId: string, principal: Principal, ids: string[]) {
    const marks = ids.map(() => "?").join(",");
    const chunkAcl = aclSqlAndParams(aclFilterFor(principal));
    const viaChunks = await env.CORPUS_DB.prepare(
      `SELECT DISTINCT c.document_id FROM chunks c WHERE c.generation_id = ? AND c.document_id IN (${marks}) AND ${chunkAcl.sql}`,
    )
      .bind(generationId, ...ids, ...chunkAcl.params)
      .all<{ document_id: string }>();
    const catalog = readableDocumentPredicate(generationId, principal);
    const viaCatalog = await env.CORPUS_DB.prepare(
      `SELECT c.document_id FROM document_catalog c WHERE ${catalog.sql} AND c.document_id IN (${marks})`,
    )
      .bind(...catalog.params, ...ids)
      .all<{ document_id: string }>();
    const rows = await env.CORPUS_DB.prepare(
      `SELECT document_id, access_scope, allowed_roles, allowed_departments FROM chunks WHERE generation_id = ? AND document_id IN (${marks})`,
    )
      .bind(generationId, ...ids)
      .all<{ document_id: string; access_scope: string; allowed_roles: string; allowed_departments: string }>();
    const viaOracle = rows.results.filter(
      (row) =>
        canAccessChunk(principal, {
          accessScope: row.access_scope,
          allowedRoles: JSON.parse(row.allowed_roles) as string[],
          allowedDepartments: JSON.parse(row.allowed_departments) as string[],
        }).allowed,
    );
    const sorted = (list: Array<{ document_id: string }>) => [...new Set(list.map((row) => row.document_id))].sort();
    return { chunks: sorted(viaChunks.results), catalog: sorted(viaCatalog.results), oracle: sorted(viaOracle) };
  }

  /** Keyword retrieval through the real pipeline (no index bound), as a member asks. */
  async function retrieved(generationId: string, principal: Principal, query: string): Promise<string[]> {
    const ai = fakeAi();
    const pipeline = new CloudflareKnowledgePipeline({
      db: db() as unknown as CorpusSql,
      vectorize: null,
      ai,
      reranker: new WorkersAiReranker(ai),
      generationId,
    });
    const response = await pipeline.search({ query, principal, topK: 8, candidateLimit: 24 });
    return response.hits.map((hit) => hit.citation.documentId);
  }

  async function checksOf(generationId: string) {
    return env.CORPUS_DB.prepare("SELECT status, error_code, acl_leaks FROM draft_checks WHERE generation_id = ?")
      .bind(generationId)
      .first<{ status: string; error_code: string | null; acl_leaks: number }>();
  }

  const FLIP_SCOPE = "access_scope = CASE access_scope WHEN 'public' THEN 'department' ELSE 'public' END";
  const DRIFTS = [
    "reingest",
    `UPDATE chunks SET ${FLIP_SCOPE} WHERE generation_id = ? AND document_id = ?`,
    // The two list drifts keep the chunk's acl_group, so only the lists give them away.
    `UPDATE chunks SET allowed_departments = '["sales"]' WHERE generation_id = ? AND document_id = ?`,
    `UPDATE chunks SET allowed_roles = '["sales_manager"]' WHERE generation_id = ? AND document_id = ?`,
    "UPDATE chunks SET acl_group = '00000000000000000000000000000000' WHERE chunk_id = (SELECT MIN(chunk_id) FROM chunks WHERE generation_id = ? AND document_id = ?)",
    `UPDATE document_catalog SET ${FLIP_SCOPE} WHERE generation_id = ? AND document_id = ?`,
  ];

  it("a reader outside the snapshot never reads a synced document, and any drift from the snapshot is a leak", async () => {
    await seedBase();
    for (let seed = 1; seed <= 12; seed += 1) {
      const random = seededRandom(seed);
      const snapshot = randomAcl(random);
      const syncId = await queueSync({ acl: snapshot });
      const { draft } = await ensureOpenDraft(db(), { kind: "upload", createdBy: "admin-test" });
      expect(await linkSyncToDraft(db(), { syncId, generationId: draft.generationId })).toBe(true);
      const paths = Array.from({ length: random.int(1, 4) }, (_, n) => `docs/seed-${seed}/file-${n}.md`);
      const synced: string[] = [];
      for (const path of paths) {
        synced.push(await writeDoc(draft.generationId, { path, acl: snapshot, sourceId: SOURCE }));
      }
      // Uploads join the same draft under their own readers; the check leaves them alone.
      for (let n = random.int(0, 2); n > 0; n -= 1) {
        await writeDoc(draft.generationId, { path: `upload-${seed}-${n}.md`, acl: randomAcl(random), sourceId: UPLOADS_SOURCE_ID });
      }
      expect(await syncedSourceAclCheck(db(), draft.generationId), `seed ${seed}`).toEqual({
        syncs: 1,
        documentsChecked: synced.length,
        aclMismatches: 0,
      });
      for (let id = 0; id < 6; id += 1) {
        const principal = randomPrincipal(random, id);
        const expected = named(snapshot, principal) ? [...synced].sort() : [];
        expect(await readableBy(draft.generationId, principal, synced), `seed ${seed} principal ${id}`).toEqual({
          chunks: expected,
          catalog: expected,
          oracle: expected,
        });
      }
      // Drift one synced document's stored ACL the way a bug could. Every kind runs across the seeds.
      const victim = random.int(0, synced.length - 1);
      const kind = seed % DRIFTS.length;
      if (DRIFTS[kind] === "reingest") {
        // Written whole under other readers of the same scope (say the connector's live readers, not the snapshot).
        const other: UploadAcl =
          snapshot.accessScope === "role"
            ? { ...snapshot, allowedRoles: ["sales_manager"] }
            : { accessScope: "department", allowedRoles: [], allowedDepartments: ["sales"] };
        await writeDoc(draft.generationId, { path: paths[victim], acl: other, sourceId: SOURCE });
      } else {
        await env.CORPUS_DB.prepare(DRIFTS[kind]).bind(draft.generationId, synced[victim]).run();
      }
      const leaked = await syncedSourceAclCheck(db(), draft.generationId);
      expect(leaked.aclMismatches, `seed ${seed}: ${DRIFTS[kind]}`).toBe(1);
      expect(
        decideChecks({ reconciled: true, aclLeaks: leaked.aclMismatches, parityErrors: 0, liveRecall: 1, retrievalAvailable: true, documentsAdded: synced.length, documentsRemoved: 0 }).errorCode,
      ).toBe("ACL_LEAK");
      await claimDiscard(db(), draft.generationId);
    }
  });

  it("checks only a sync's draft: an upload-only draft keeps base ACLs, a sync's draft holds copied documents to its snapshot", async () => {
    const files = REPOSITORY.filter((file) => file.path.startsWith("docs/") && !file.mode);
    const active = await seedSynced(files.map((file) => ({ ...file, acl: ENGINEERING })));
    const { draft } = await ensureOpenDraft(db(), { kind: "upload", createdBy: "admin-test" });
    await copyBaseDocuments(db(), { draftGenerationId: draft.generationId, baseGenerationId: active });
    await copyBaseChunkPage(ctx(), { draftGenerationId: draft.generationId, baseGenerationId: active, afterId: 0 });
    expect(await syncedSourceAclCheck(db(), draft.generationId)).toEqual({ syncs: 0, documentsChecked: 0, aclMismatches: 0 });
    // The same copied documents under a sync whose readers changed are a leak until the sync re-ingests them.
    const syncId = await queueSync({ acl: HR });
    expect(await linkSyncToDraft(db(), { syncId, generationId: draft.generationId })).toBe(true);
    expect(await syncedSourceAclCheck(db(), draft.generationId)).toEqual({ syncs: 1, documentsChecked: 3, aclMismatches: 3 });
  });

  it("a reader change applies only after the next promoted sync", async () => {
    const files = REPOSITORY.filter((file) => file.path.startsWith("docs/") && !file.mode);
    const active = await seedSynced(files.map((file) => ({ ...file, acl: ENGINEERING })));
    const deploys = await syncDocumentId(SOURCE, "docs/engineering/deploys.md");
    const engineer: Principal = { userId: "eng-user", roles: ["standard"], departments: ["engineering"] };
    const hrReader: Principal = { userId: "hr-user", roles: ["standard"], departments: ["hr"] };
    const query = "deploys tuesdays change review";
    expect(await retrieved(active, engineer, query)).toContain(deploys);
    expect(await retrieved(active, hrReader, query)).not.toContain(deploys);

    // The readers change to HR. The sync re-ingests every file under the new snapshot.
    const id = await queueSync({ acl: HR });
    await runSync(id);
    const generationId = (await syncRow(id))!.generation_id!;
    expect(await count("SELECT COUNT(*) AS n FROM upload_files WHERE stage = 'ready'")).toBe(3);
    expect(await syncedSourceAclCheck(db(), generationId)).toEqual({ syncs: 1, documentsChecked: 3, aclMismatches: 0 });
    expect(await checksOf(generationId)).toMatchObject({ acl_leaks: 0 });
    // Until the draft is promoted, members still read the active generation under the old readers.
    expect(await retrieved(active, engineer, query)).toContain(deploys);
    expect(await retrieved(active, hrReader, query)).not.toContain(deploys);

    // With a model bound the checks would pass; this test has none, so the draft is marked ready by hand.
    await env.CORPUS_DB.prepare("UPDATE corpus_generations SET state = 'ready' WHERE id = ?").bind(generationId).run();
    await promoteGeneration(db(), generationId);
    expect(await retrieved(generationId, hrReader, query)).toContain(deploys);
    expect(await retrieved(generationId, engineer, query)).not.toContain(deploys);
  });

  it("a removal the sync skipped leaves an old-ACL version behind, and the check fails the draft ACL_LEAK", async () => {
    const previous = { path: "docs/engineering/deploys.md", content: "# Deploys\n\nPrevious wording.", acl: ENGINEERING };
    repoFiles = [{ path: previous.path, content: "" }];
    await seedSynced([previous]);
    const id = await queueSync({ acl: HR });
    // Break the permanent-failure rule on purpose: the removal step reports success without removing.
    await runSync(id, { modify: (m) => m.mockStepResult({ name: "sync-remove-0" }, { removed: 1 }) });
    const generationId = (await syncRow(id))!.generation_id!;
    expect(await syncedSourceAclCheck(db(), generationId)).toEqual({ syncs: 1, documentsChecked: 1, aclMismatches: 1 });
    expect(await checksOf(generationId)).toEqual({ status: "failed", error_code: "ACL_LEAK", acl_leaks: 1 });
  });

  it("a sync that only removes files counts its removals, so its draft isn't NOTHING_ADDED", async () => {
    const files = REPOSITORY.filter((file) => file.path.startsWith("docs/") && !file.mode);
    const active = await seedSynced([
      ...files.map((file) => ({ ...file, acl: ENGINEERING })),
      { path: "docs/retired.md", content: "# Retired\n\nDeleted upstream.", acl: ENGINEERING },
    ]);
    const id = await queueSync();
    await runSync(id);
    expect(await syncRow(id)).toMatchObject({ status: "succeeded" });
    const generationId = (await syncRow(id))!.generation_id!;
    expect(await count("SELECT COUNT(*) AS n FROM upload_files")).toBe(0);
    const changes = await draftChanges(db(), { generationId, baseGenerationId: active });
    expect(changes).toEqual({ added: 0, removed: 1, readersChanged: 0 });
    const passing = { reconciled: true, aclLeaks: 0, parityErrors: 0, liveRecall: 1, retrievalAvailable: true };
    expect(decideChecks({ ...passing, documentsAdded: changes.added, documentsRemoved: changes.removed })).toEqual({ status: "passed", errorCode: null });

    // An upload draft that changed nothing still fails NOTHING_ADDED: a removal counts only when a sync or an admin made it.
    await claimDiscard(db(), generationId);
    const { draft } = await ensureOpenDraft(db(), { kind: "upload", createdBy: "admin-test" });
    await copyBaseDocuments(db(), { draftGenerationId: draft.generationId, baseGenerationId: active });
    await env.CORPUS_DB.prepare("DELETE FROM document_catalog WHERE generation_id = ? AND document_id = ?")
      .bind(draft.generationId, await syncDocumentId(SOURCE, "docs/retired.md"))
      .run();
    const none = await draftChanges(db(), { generationId: draft.generationId, baseGenerationId: active });
    expect(none).toEqual({ added: 0, removed: 0, readersChanged: 0 });
    expect(decideChecks({ ...passing, documentsAdded: none.added, documentsRemoved: none.removed }).errorCode).toBe("NOTHING_ADDED");
  });
});
