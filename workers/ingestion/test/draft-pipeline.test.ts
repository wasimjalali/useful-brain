import { env } from "cloudflare:workers";
import { RECONCILE_MAX_WAIT_MS, RECONCILE_WAITS_S, reconcileWithFinalRecord, withIndexWait } from "../src/workflow";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  aclParityProbe,
  DRAFT_CHECKS_PER_DAY,
  DRAFT_LIVE_RECALL_FLOOR,
  decideChecks,
  finishCheckRun,
  MutationPendingError,
  reconcileDraft,
  reserveCheckRun,
  aggregateRecall,
  runRetrievalBatch,
  type EvalFixture,
} from "../../../src/lib/ingest/draft-checks";
import {
  copyBaseChunkPage,
  copyBaseDocuments,
  DISCARD_GRACE_MS,
  embedChunkRange,
  finalizeDocument,
  indexPort,
  purgeDiscardedDraft,
  repairDraftVectorReaders,
  setDocumentReadersInDraft,
  UPLOADS_SOURCE_ID,
  writeDocumentChunks,
  type DocumentToIndex,
} from "../../../src/lib/ingest/draft-index";
import { EMBEDDING_DIMENSIONS, EMBEDDING_MODEL } from "../../../src/lib/embeddings/instructions";
import { generationNamespace, vectorIdForChunk } from "../../../src/lib/ingest/digests";
import { inventoryFromSettings, VectorInventoryError, type VectorInventory } from "../../../src/lib/ingest/vector-inventory";
import { ensureDraftGeneration } from "../../../src/lib/store/corpus-d1";
import { claimDiscard, closeDraft, ensureOpenDraft, failDraft, getOpenDraft, markBaseCopied } from "../../../src/lib/store/drafts";
import { checksOwner, claimFinalize, markDraftReady, startIndexing } from "../../../src/lib/store/draft-state";
import {
  failSync,
  finishSync,
  insertSyncedFile,
  linkSyncToDraft,
  reapExpiredSyncs,
} from "../../../src/lib/store/connector-syncs";
import { createUploadBatch, expireUndeliveredFiles, failUploadFile, recordUploadedObject } from "../../../src/lib/store/uploads";
import { readersToAcl } from "../../../src/lib/ingest/upload-validation";
import { UploadFailure } from "../../../src/lib/ingest/error-codes";
import { aclGroupKey } from "../../../src/lib/acl/acl-group";
import { ACTIVE_DOCUMENTS, db, fakeAi, fakeVectors, resetPipeline, seedActive, vectorFor } from "./helpers";

beforeEach(resetPipeline);

function deptDoc(documentId: string, departments: string[]): DocumentToIndex {
  return {
    documentId,
    title: documentId,
    sourcePath: `uploads/${documentId}.md`,
    sourceName: `${documentId}.md`,
    accessScope: "department",
    allowedRoles: [],
    allowedDepartments: departments,
    metadata: {},
    r2Key: `uploads/test/${documentId}`,
  };
}

async function newDraft(kind: "upload" | "reindex" = "upload") {
  const { draft } = await ensureOpenDraft(db(), { kind, createdBy: "admin-test" });
  return draft;
}

describe("single open draft", () => {
  it("reuses the open draft and creates a new one only after it closes", async () => {
    await seedActive();
    const first = await newDraft();
    const again = await ensureOpenDraft(db(), { kind: "upload", createdBy: "someone-else" });
    expect(again.created).toBe(false);
    expect(again.draft.generationId).toBe(first.generationId);
    await failDraft(db(), first.generationId, "TEST");
    expect(await getOpenDraft(db())).toBeNull();
    const next = await newDraft();
    expect(next.generationId).not.toBe(first.generationId);
  });

  it("the database refuses a second open draft even if the app check is bypassed", async () => {
    const first = await newDraft();
    await ensureDraftGeneration(db(), "g-bypass");
    await expect(
      env.CORPUS_DB.prepare(
        "INSERT INTO drafts (generation_id, kind, created_by, created_at) VALUES ('g-bypass', 'upload', 'x', 1)",
      ).run(),
    ).rejects.toThrow();
    await closeDraft(db(), first.generationId);
  });
});

describe("copy-on-write base copy", () => {
  it("copies every base document and chunk with new ids and reuses base embeddings", async () => {
    const vectors = fakeVectors();
    const ai = fakeAi();
    const active = await seedActive({ ai, vectors });
    const draft = await newDraft();
    expect(draft.baseGenerationId).toBe(active.generationId);
    await copyBaseDocuments(db(), {
      draftGenerationId: draft.generationId,
      baseGenerationId: active.generationId,
    });
    const embedsBefore = ai.embedded.length;
    let after = 0;
    let copied = 0;
    for (;;) {
      const page = await copyBaseChunkPage(
        { db: db(), ai, vectors: vectors.port },
        { draftGenerationId: draft.generationId, baseGenerationId: active.generationId, afterId: after },
      );
      copied += page.copied;
      expect(page.baseVectorsMissing).toBe(0);
      if (page.nextAfterId === null) break;
      after = page.nextAfterId;
    }
    expect(copied).toBe(active.chunkCount);
    // No embedding call: the base vectors were fetched and reused.
    expect(ai.embedded.length).toBe(embedsBefore);
    const rows = await env.CORPUS_DB.prepare(
      "SELECT chunk_id, vector_id, generation_id FROM chunks WHERE generation_id = ?",
    )
      .bind(draft.generationId)
      .all<{ chunk_id: string; vector_id: string }>();
    expect(rows.results).toHaveLength(active.chunkCount);
    const namespace = await generationNamespace(draft.generationId);
    for (const row of rows.results) {
      expect(row.chunk_id.endsWith(`--${draft.generationId}`)).toBe(true);
      expect(row.vector_id).toBe(await vectorIdForChunk(row.chunk_id));
      expect(vectors.store.get(row.vector_id)?.namespace).toBe(namespace);
    }
    const catalog = await env.CORPUS_DB.prepare(
      "SELECT COUNT(*) AS n FROM document_catalog WHERE generation_id = ?",
    )
      .bind(draft.generationId)
      .first<{ n: number }>();
    expect(catalog?.n).toBe(ACTIVE_DOCUMENTS.length);
  });

  it("is idempotent: running a page twice leaves the same rows", async () => {
    const active = await seedActive();
    const draft = await newDraft();
    const run = async () => {
      await copyBaseDocuments(db(), {
        draftGenerationId: draft.generationId,
        baseGenerationId: active.generationId,
      });
      await copyBaseChunkPage(
        { db: db(), ai: null, vectors: null },
        { draftGenerationId: draft.generationId, baseGenerationId: active.generationId, afterId: 0 },
      );
    };
    await run();
    await run();
    const n = await env.CORPUS_DB.prepare("SELECT COUNT(*) AS n FROM chunks WHERE generation_id = ?")
      .bind(draft.generationId)
      .first<{ n: number }>();
    expect(n?.n).toBe(active.chunkCount);
  });

  /** A live library whose index doesn't return one of its vectors, and an open draft on it. */
  async function baseMissingOne() {
    const vectors = fakeVectors();
    const ai = fakeAi();
    const active = await seedActive({ ai, vectors });
    const lost = await env.CORPUS_DB.prepare("SELECT vector_id FROM chunks WHERE generation_id = ? LIMIT 1")
      .bind(active.generationId)
      .first<{ vector_id: string }>();
    vectors.drop(lost!.vector_id);
    const draft = await newDraft();
    await copyBaseDocuments(db(), { draftGenerationId: draft.generationId, baseGenerationId: active.generationId });
    const input = { draftGenerationId: draft.generationId, baseGenerationId: active.generationId, afterId: 0 };
    return { vectors, ai, draft, input };
  }

  it("embeds a base vector the index doesn't return again, so the draft can still reconcile", async () => {
    const { vectors, ai, draft, input } = await baseMissingOne();
    const before = ai.embedded.length;
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const page = await copyBaseChunkPage({ db: db(), ai, vectors: vectors.port }, input);
    expect(page.baseVectorsMissing).toBe(1);
    expect(logged).toHaveBeenCalledWith(expect.any(String), 1);
    logged.mockRestore();
    expect(ai.embedded.length - before).toBe(1);
    const rows = await env.CORPUS_DB.prepare("SELECT vector_id, content FROM chunks WHERE generation_id = ?")
      .bind(draft.generationId)
      .all<{ vector_id: string; content: string }>();
    for (const row of rows.results) {
      expect(Array.from(vectors.store.get(row.vector_id)!.values)).toEqual(vectorFor(row.content));
    }
    const outcome = await reconcileDraft({ db: db(), vectors: vectors.port, generationId: draft.generationId });
    expect(outcome).toMatchObject({ reconciled: true, missing: 0 });
  });

  it("fails the copy instead of leaving a chunk without its vector when nothing can embed it", async () => {
    const { vectors, input } = await baseMissingOne();
    await expect(copyBaseChunkPage({ db: db(), ai: null, vectors: vectors.port }, input)).rejects.toThrow(/INDEX_UNAVAILABLE/);
  });
});

describe("base copy embedding compatibility", () => {
  async function incompatibleBase() {
    const vectors = fakeVectors();
    const ai = fakeAi();
    const active = await seedActive({ ai, vectors });
    // The base was embedded by another model that also happens to be 1024 wide.
    await env.CORPUS_DB.prepare("UPDATE corpus_generations SET embedding_model = ? WHERE id = ?")
      .bind("@cf/other/embedding-1024", active.generationId)
      .run();
    const draft = await newDraft();
    await copyBaseDocuments(db(), { draftGenerationId: draft.generationId, baseGenerationId: active.generationId });
    return { vectors, ai, active, draft };
  }

  it("records the current embedding model on a new draft generation, so Qwen-era rows never match", async () => {
    const draft = await newDraft();
    const row = await env.CORPUS_DB.prepare(
      "SELECT embedding_model, embedding_dimensions FROM corpus_generations WHERE id = ?",
    )
      .bind(draft.generationId)
      .first<{ embedding_model: string; embedding_dimensions: number }>();
    expect(row).toEqual({ embedding_model: EMBEDDING_MODEL, embedding_dimensions: EMBEDDING_DIMENSIONS });
    expect(EMBEDDING_MODEL).not.toBe("@cf/qwen/qwen3-embedding-0.6b");
  });

  it("re-embeds base chunks instead of copying vectors from another embedding model", async () => {
    const { vectors, ai, active, draft } = await incompatibleBase();
    const before = ai.embedded.length;
    const baseValues = new Map([...vectors.store].map(([id, record]) => [id, record.values]));
    let after = 0;
    for (;;) {
      const page = await copyBaseChunkPage(
        { db: db(), ai, vectors: vectors.port },
        { draftGenerationId: draft.generationId, baseGenerationId: active.generationId, afterId: after },
      );
      if (page.nextAfterId === null) break;
      after = page.nextAfterId;
    }
    expect(ai.embedded.length - before).toBe(active.chunkCount);
    const copied = await env.CORPUS_DB.prepare("SELECT vector_id, content FROM chunks WHERE generation_id = ?")
      .bind(draft.generationId)
      .all<{ vector_id: string; content: string }>();
    expect(copied.results).toHaveLength(active.chunkCount);
    for (const row of copied.results) {
      const stored = vectors.store.get(row.vector_id);
      expect(stored).toBeDefined();
      expect(Array.from(stored!.values)).toEqual(vectorFor(row.content));
    }
    expect(baseValues.size).toBe(active.chunkCount);
  });

  it("fails explicitly when the base is incompatible and nothing can re-embed", async () => {
    const { vectors, active, draft } = await incompatibleBase();
    await expect(
      copyBaseChunkPage(
        { db: db(), ai: null, vectors: vectors.port },
        { draftGenerationId: draft.generationId, baseGenerationId: active.generationId, afterId: 0 },
      ),
    ).rejects.toThrow(/INDEX_UNAVAILABLE/);
    expect([...vectors.store.keys()].filter((id) => id.length > 0).length).toBe(active.chunkCount);
  });

  it("still reuses a compatible base's vectors without calling the model", async () => {
    const vectors = fakeVectors();
    const ai = fakeAi();
    const active = await seedActive({ ai, vectors });
    const draft = await newDraft();
    await copyBaseDocuments(db(), { draftGenerationId: draft.generationId, baseGenerationId: active.generationId });
    const before = ai.embedded.length;
    await copyBaseChunkPage(
      { db: db(), ai, vectors: vectors.port },
      { draftGenerationId: draft.generationId, baseGenerationId: active.generationId, afterId: 0 },
    );
    expect(ai.embedded.length).toBe(before);
  });
});

describe("finalization claim", () => {
  async function readyToFinalize() {
    await seedActive();
    const draft = await newDraft();
    await startIndexing(db(), draft.generationId);
    await markBaseCopied(db(), draft.generationId);
    return draft;
  }

  it("lets the owner resume a claim it already committed and refuses any other instance", async () => {
    const draft = await readyToFinalize();
    expect(await claimFinalize(db(), draft.generationId, "instance-a")).toBe(true);
    // The step result was lost and the step ran again.
    expect(await claimFinalize(db(), draft.generationId, "instance-a")).toBe(true);
    expect(await claimFinalize(db(), draft.generationId, "instance-b")).toBe(false);
    const state = await env.CORPUS_DB.prepare("SELECT state FROM corpus_generations WHERE id = ?")
      .bind(draft.generationId)
      .first<{ state: string }>();
    expect(state?.state).toBe("reconciling");
  });

  it("a change that lands while the checks run takes the claim away, and their verdict is dropped", async () => {
    const draft = await readyToFinalize();
    expect(await claimFinalize(db(), draft.generationId, "instance-a")).toBe(true);
    await reserveCheckRun(db(), draft.generationId, "instance-a");
    const batch = await createUploadBatch(db(), {
      generationId: draft.generationId,
      createdBy: "admin-test",
      acl: readersToAcl({ kind: "everyone" }),
      idempotencyKey: `claim-${crypto.randomUUID()}`,
      files: [{ name: "late.md", size: 4 }],
    });
    expect(await checksOwner(db(), draft.generationId)).toBeNull();
    const verdict = {
      status: "passed" as const,
      reconciled: true,
      mode: "keyword_only" as const,
      inventoryChecked: false,
      orphanVectors: null,
      orphanVectorsInDraft: null,
      aclLeaks: 0,
      liveRecall: 1,
      questionsRun: 1,
      titleSearch: null,
      errorCode: null,
    };
    const row = () =>
      env.CORPUS_DB.prepare(
        "SELECT g.state, c.status FROM corpus_generations g LEFT JOIN draft_checks c ON c.generation_id = g.id WHERE g.id = ?",
      )
        .bind(draft.generationId)
        .first();
    // The first run finishes late: with no new claim, then under the claim the new file's job took.
    expect(await finishCheckRun(db(), draft.generationId, "instance-a", verdict)).toBe(false);
    expect(await row()).toEqual({ state: "indexing", status: null });
    await failUploadFile(db(), batch.files[0].id, "INTERNAL");
    expect(await claimFinalize(db(), draft.generationId, "instance-b")).toBe(true);
    // It wakes from a wait for budget: the draft isn't its to check any more.
    expect(await reserveCheckRun(db(), draft.generationId, "instance-a")).toBe("superseded");
    await reserveCheckRun(db(), draft.generationId, "instance-b");
    expect(await reserveCheckRun(db(), draft.generationId, "instance-a")).toBe("superseded");
    await reconcileDraft({ db: db(), vectors: null, generationId: draft.generationId, owner: "instance-b" });
    // Its reconcile ends late too, with the index unreadable: that's not written over the clean audit.
    await reconcileDraft({ db: db(), vectors: fakeVectors().port, inventoryPartlyConfigured: true, generationId: draft.generationId, owner: "instance-a" });
    expect(await finishCheckRun(db(), draft.generationId, "instance-a", verdict)).toBe(false);
    await markDraftReady(db(), draft.generationId, "instance-a");
    expect(await row()).toEqual({ state: "reconciling", status: "running" });
    expect(await finishCheckRun(db(), draft.generationId, "instance-b", verdict)).toBe(true);
    await markDraftReady(db(), draft.generationId, "instance-b");
    expect(await row()).toEqual({ state: "ready", status: "passed" });
  });

  it("is refused while a file is still open, and again after the draft closed", async () => {
    const draft = await readyToFinalize();
    const batch = await createUploadBatch(db(), {
      generationId: draft.generationId,
      createdBy: "admin-test",
      acl: readersToAcl({ kind: "everyone" }),
      idempotencyKey: `claim-${crypto.randomUUID()}`,
      files: [{ name: "open.md", size: 4 }],
    });
    expect(await claimFinalize(db(), draft.generationId, "instance-a")).toBe(false);
    await failUploadFile(db(), batch.files[0].id, "INTERNAL");
    expect(await claimFinalize(db(), draft.generationId, "instance-a")).toBe(true);
    await failDraft(db(), draft.generationId, "TEST");
    expect(await claimFinalize(db(), draft.generationId, "instance-a")).toBe(false);
  });
});

describe("a connector sync and its draft", () => {
  async function connectorWithSync(): Promise<string> {
    await env.CORPUS_DB.prepare(
      "INSERT INTO sources (id, kind, display_name, config_json, created_at) VALUES ('src-gh-race', 'github', 'brightwell-synthetic/handbook', '{}', 1) ON CONFLICT(id) DO NOTHING",
    ).run();
    await env.CORPUS_DB.prepare(
      `INSERT INTO connectors (id, kind, source_id, owner, repo, branch, path_prefix, access_scope, allowed_departments, status,
         token_ciphertext, token_iv, token_wrapped_key, token_key_id, created_by, updated_by, created_at, updated_at)
       VALUES ('conn-gh-race', 'github', 'src-gh-race', 'brightwell-synthetic', 'handbook', 'main', 'docs', 'department',
         '["engineering"]', 'connected', 'c', 'i', 'w', 'k', 'admin-test', 'admin-test', 1, 1) ON CONFLICT(id) DO NOTHING`,
    ).run();
    await env.CORPUS_DB.prepare("DELETE FROM connector_syncs").run();
    const id = `cs-${crypto.randomUUID()}`;
    await env.CORPUS_DB.prepare(
      `INSERT INTO connector_syncs (id, connector_id, idempotency_key, status, owner, repo, branch, path_prefix, access_scope,
         allowed_departments, requested_by, deadline_at, created_at, updated_at)
       VALUES (?, 'conn-gh-race', ?, 'queued', 'brightwell-synthetic', 'handbook', 'main', 'docs', 'department', '["engineering"]',
         'admin-test', ?, 1, 1)`,
    )
      .bind(id, id, Date.now() + 3_600_000)
      .run();
    return id;
  }

  async function building() {
    await seedActive();
    const draft = await newDraft();
    await startIndexing(db(), draft.generationId);
    await markBaseCopied(db(), draft.generationId);
    return draft;
  }

  const syncStatus = async (id: string) =>
    env.CORPUS_DB.prepare("SELECT status, error_code, generation_id FROM connector_syncs WHERE id = ?")
      .bind(id)
      .first<{ status: string; error_code: string | null; generation_id: string | null }>();
  const file = (syncId: string, generationId: string, n: number) => ({
    syncId,
    generationId,
    fileId: `sf-race-${n}-${crypto.randomUUID().slice(0, 8)}`,
    path: `docs/page-${n}.md`,
    size: 10,
    documentId: `gh-race-${n}`,
    r2Key: null,
    failedCode: null,
  });
  const fileRows = async () => (await env.CORPUS_DB.prepare("SELECT COUNT(*) AS n FROM upload_files").first<{ n: number }>())?.n;

  it("an upload PUT can't repoint a synced file's object", async () => {
    const draft = await building();
    const syncId = await connectorWithSync();
    expect(await linkSyncToDraft(db(), { syncId, generationId: draft.generationId })).toBe(true);
    const synced = { ...file(syncId, draft.generationId, 1), r2Key: "connectors/conn-gh-race/abc" };
    expect(await insertSyncedFile(db(), synced)).toBe("parsing");
    expect(await recordUploadedObject(db(), synced.fileId, "uploads/x/other")).toBe(false);
    const row = await env.CORPUS_DB.prepare("SELECT r2_key FROM upload_files WHERE id = ?").bind(synced.fileId).first<{ r2_key: string }>();
    expect(row?.r2_key).toBe("connectors/conn-gh-race/abc");
  });

  it("a sync that loses the race to claimFinalize links nothing and writes no batch", async () => {
    const draft = await building();
    const syncId = await connectorWithSync();
    expect(await claimFinalize(db(), draft.generationId, "draft-instance")).toBe(true);
    expect(await linkSyncToDraft(db(), { syncId, generationId: draft.generationId })).toBe(false);
    expect(await syncStatus(syncId)).toEqual({ status: "queued", error_code: null, generation_id: null });
    expect((await env.CORPUS_DB.prepare("SELECT COUNT(*) AS n FROM upload_batches").first<{ n: number }>())?.n).toBe(0);
    expect(await insertSyncedFile(db(), file(syncId, draft.generationId, 1))).toBeNull();
    expect(await fileRows()).toBe(0);
  });

  it("a sync that wins makes claimFinalize wait until it ends, and a re-run of the link is success", async () => {
    const draft = await building();
    const syncId = await connectorWithSync();
    expect(await linkSyncToDraft(db(), { syncId, generationId: draft.generationId })).toBe(true);
    expect(await linkSyncToDraft(db(), { syncId, generationId: draft.generationId })).toBe(true);
    const batch = await env.CORPUS_DB.prepare("SELECT source_id, access_scope, allowed_departments FROM upload_batches WHERE generation_id = ?")
      .bind(draft.generationId)
      .all();
    expect(batch.results).toEqual([{ source_id: "src-gh-race", access_scope: "department", allowed_departments: '["engineering"]' }]);
    expect(await claimFinalize(db(), draft.generationId, "draft-instance")).toBe(false);
    expect(await finishSync(db(), syncId, "succeeded")).toBe(true);
    expect(await claimFinalize(db(), draft.generationId, "draft-instance")).toBe(true);
  });

  it.each([
    ["a discard", async (_syncId: string, generationId: string) => void (await claimDiscard(db(), generationId)), "DISCARDED"],
    ["the reaper", async (syncId: string) => {
      await env.CORPUS_DB.prepare("UPDATE connector_syncs SET deadline_at = 5 WHERE id = ?").bind(syncId).run();
      expect(await reapExpiredSyncs(db(), 10)).toEqual([syncId]);
    }, "TIMED_OUT"],
  ])("refuses every file row once %s ended the sync, and fails its draft in the same batch", async (_name, end, code) => {
    const draft = await building();
    const syncId = await connectorWithSync();
    expect(await linkSyncToDraft(db(), { syncId, generationId: draft.generationId })).toBe(true);
    expect(await insertSyncedFile(db(), file(syncId, draft.generationId, 1))).toBe("parsing");
    await end(syncId, draft.generationId);
    expect(await syncStatus(syncId)).toMatchObject({ status: "failed", error_code: code });
    const generation = await env.CORPUS_DB.prepare(
      "SELECT g.state, g.error_code, d.closed_at FROM corpus_generations g JOIN drafts d ON d.generation_id = g.id WHERE g.id = ?",
    )
      .bind(draft.generationId)
      .first<{ state: string; error_code: string; closed_at: number | null }>();
    expect(generation).toMatchObject({ state: "failed", error_code: code });
    expect(generation?.closed_at).not.toBeNull();
    expect(await insertSyncedFile(db(), file(syncId, draft.generationId, 2))).toBeNull();
    expect(await fileRows()).toBe(1);
    // A late step can't move the ended sync again.
    expect(await finishSync(db(), syncId, "succeeded")).toBe(false);
    expect(await failSync(db(), syncId, "INTERNAL")).toBe(false);
    expect(await syncStatus(syncId)).toMatchObject({ status: "failed", error_code: code });
  });
});

describe("undelivered files", () => {
  it("expires only files whose bytes never arrived, and refuses a late object record", async () => {
    await seedActive();
    const draft = await newDraft();
    const batch = await createUploadBatch(db(), {
      generationId: draft.generationId,
      createdBy: "admin-test",
      acl: readersToAcl({ kind: "everyone" }),
      idempotencyKey: `expire-${crypto.randomUUID()}`,
      files: [
        { name: "arrived.md", size: 4 },
        { name: "never.md", size: 4 },
      ],
    });
    expect(await recordUploadedObject(db(), batch.files[0].id, "uploads/x/arrived")).toBe(true);
    expect(await expireUndeliveredFiles(db(), batch.batchId)).toBe(1);
    const rows = await env.CORPUS_DB.prepare("SELECT id, stage, error_code FROM upload_files WHERE batch_id = ? ORDER BY rowid")
      .bind(batch.batchId)
      .all<{ id: string; stage: string; error_code: string | null }>();
    expect(rows.results).toEqual([
      { id: batch.files[0].id, stage: "parsing", error_code: null },
      { id: batch.files[1].id, stage: "failed", error_code: "NOT_RECEIVED" },
    ]);
    // A PUT that was still streaming when the file expired cannot attach its object.
    expect(await recordUploadedObject(db(), batch.files[1].id, "uploads/x/never")).toBe(false);
    expect(await expireUndeliveredFiles(db(), batch.batchId)).toBe(0);
  });
});

describe("document write, replace and embedding reuse", () => {
  it("replaces a document: old chunks and vectors go, new ones are written", async () => {
    const vectors = fakeVectors();
    const ai = fakeAi();
    const draft = await newDraft();
    const ctx = { db: db(), ai, vectors: vectors.port };
    const doc = deptDoc("upl-replace", ["hr"]);
    const long = Array.from({ length: 40 }, (_, i) => `Sentence number ${i} about onboarding paperwork and forms.`).join(" ");
    const first = await writeDocumentChunks(ctx, {
      generationId: draft.generationId,
      doc,
      body: `# Onboarding\n\n${long}`,
      documentSourceId: UPLOADS_SOURCE_ID,
    });
    await embedChunkRange(ctx, { generationId: draft.generationId, documentId: doc.documentId, from: 0, to: first.chunkCount, reuseFromGenerationId: null });
    const idsBefore = [...vectors.store.keys()];
    expect(idsBefore.length).toBe(first.chunkCount);
    const second = await writeDocumentChunks(ctx, {
      generationId: draft.generationId,
      doc,
      body: "# Onboarding\n\nShort now.",
      documentSourceId: UPLOADS_SOURCE_ID,
    });
    expect(second.chunkCount).toBe(1);
    const rows = await env.CORPUS_DB.prepare(
      "SELECT COUNT(*) AS n FROM chunks WHERE generation_id = ? AND document_id = ?",
    )
      .bind(draft.generationId, doc.documentId)
      .first<{ n: number }>();
    expect(rows?.n).toBe(1);
    // Every old vector was deleted before the new rows were written.
    expect(vectors.deleted.sort()).toEqual(idsBefore.sort());
  });

  it("embeds only new chunks and reuses embeddings for unchanged text", async () => {
    const vectors = fakeVectors();
    const ai = fakeAi();
    const active = await seedActive({ ai, vectors });
    const draft = await newDraft();
    const ctx = { db: db(), ai, vectors: vectors.port };
    const unchanged = ACTIVE_DOCUMENTS[0].body;
    const before = ai.embedded.length;
    const doc = deptDoc("upl-reuse", ["hr"]);
    // The same text as an existing active document, plus nothing new.
    const written = await writeDocumentChunks(ctx, {
      generationId: draft.generationId,
      doc,
      body: unchanged,
      documentSourceId: UPLOADS_SOURCE_ID,
    });
    const result = await embedChunkRange(ctx, {
      generationId: draft.generationId,
      documentId: doc.documentId,
      from: 0,
      to: written.chunkCount,
      reuseFromGenerationId: active.generationId,
    });
    expect(result.reused).toBe(written.chunkCount);
    expect(result.embedded).toBe(0);
    expect(ai.embedded.length).toBe(before);
    // A genuinely new document does call the model.
    const fresh = deptDoc("upl-fresh", ["hr"]);
    const w2 = await writeDocumentChunks(ctx, {
      generationId: draft.generationId,
      doc: fresh,
      body: "# Fresh\n\nBrand new words nobody has embedded.",
      documentSourceId: UPLOADS_SOURCE_ID,
    });
    const r2 = await embedChunkRange(ctx, { generationId: draft.generationId, documentId: fresh.documentId, from: 0, to: w2.chunkCount, reuseFromGenerationId: active.generationId });
    expect(r2.embedded).toBe(w2.chunkCount);
    expect(ai.embedded.length).toBe(before + w2.chunkCount);
  });

  it("tells the index's own errors from the model's", async () => {
    const draft = await newDraft();
    const down = async () => { throw new Error("refused"); };
    const { port } = fakeVectors();
    const ctx = { db: db(), ai: fakeAi(), vectors: indexPort({ ...port, upsert: down }) };
    const doc = deptDoc("upl-down", ["hr"]);
    const { chunkCount } = await writeDocumentChunks(ctx, { generationId: draft.generationId, doc, body: "# K\n\nwords", documentSourceId: UPLOADS_SOURCE_ID });
    const range = { generationId: draft.generationId, documentId: doc.documentId, from: 0, to: chunkCount, reuseFromGenerationId: null };
    await expect(embedChunkRange(ctx, range)).rejects.toThrow("INDEX_UNAVAILABLE: Error");
    await expect(embedChunkRange({ ...ctx, vectors: indexPort({ ...port, upsert: async () => {} }) }, range)).rejects.toThrow(/^INDEX_UNAVAILABLE: .*no mutation identifier/);
    await expect(embedChunkRange({ ...ctx, ai: { run: down } }, range)).rejects.toThrow(/^refused$/);
  });

  it("with no AI or index bound it writes no vectors and says so", async () => {
    const draft = await newDraft();
    const ctx = { db: db(), ai: null, vectors: null };
    const doc = deptDoc("upl-kw", ["hr"]);
    const written = await writeDocumentChunks(ctx, { generationId: draft.generationId, doc, body: "# K\n\nwords", documentSourceId: UPLOADS_SOURCE_ID });
    const result = await embedChunkRange(ctx, { generationId: draft.generationId, documentId: doc.documentId, from: 0, to: written.chunkCount, reuseFromGenerationId: null });
    expect(result).toEqual({ embedded: 0, reused: 0, skipped: written.chunkCount });
    await finalizeDocument(ctx, { generationId: draft.generationId, doc, body: "# K\n\nwords", department: null });
  });
});

describe("discard fences writers that were already in flight", () => {
  async function projectionCounts(generationId: string) {
    const out: Record<string, number> = {};
    for (const table of ["chunks", "document_catalog", "document_bodies", "document_versions"]) {
      const row = await env.CORPUS_DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE generation_id = ?`)
        .bind(generationId)
        .first<{ n: number }>();
      out[table] = row?.n ?? 0;
    }
    return out;
  }
  const empty = { chunks: 0, document_catalog: 0, document_bodies: 0, document_versions: 0 };

  it("refuses every projection write a step makes after the discard, so nothing is recreated", async () => {
    const vectors = fakeVectors();
    const ai = fakeAi();
    const active = await seedActive({ ai, vectors });
    const draft = await newDraft();
    const ctx = { db: db(), ai, vectors: vectors.port };
    const doc = deptDoc("upl-late", ["hr"]);
    await writeDocumentChunks(ctx, { generationId: draft.generationId, doc, body: "# Late\n\nEarly words.", documentSourceId: UPLOADS_SOURCE_ID });
    // The step passed its open check, then the admin discarded the draft.
    expect(await claimDiscard(db(), draft.generationId)).toBe(true);
    await purgeDiscardedDraft(ctx, draft.generationId, { deleteVectorsNow: true });
    expect(await projectionCounts(draft.generationId)).toEqual(empty);
    // The step resumes. Every write it attempts is refused by the database.
    await expect(
      writeDocumentChunks(ctx, { generationId: draft.generationId, doc, body: "# Late\n\nLate words.", documentSourceId: UPLOADS_SOURCE_ID }),
    ).rejects.toThrow(/DRAFT_CLOSED/);
    await expect(
      finalizeDocument(ctx, { generationId: draft.generationId, doc, body: "# Late\n\nLate words.", department: null }),
    ).rejects.toThrow(/DRAFT_CLOSED/);
    await expect(
      copyBaseDocuments(db(), { draftGenerationId: draft.generationId, baseGenerationId: active.generationId }),
    ).rejects.toThrow(/DRAFT_CLOSED/);
    const upsertsBefore = vectors.store.size;
    await expect(
      copyBaseChunkPage(ctx, { draftGenerationId: draft.generationId, baseGenerationId: active.generationId, afterId: 0 }),
    ).rejects.toThrow(/DRAFT_CLOSED/);
    expect(vectors.store.size).toBe(upsertsBefore);
    expect(await projectionCounts(draft.generationId)).toEqual(empty);
  });

  it("purges more than 100 tombstones without exceeding the D1 parameter limit", async () => {
    const vectors = fakeVectors();
    const draft = await newDraft();
    expect(await claimDiscard(db(), draft.generationId)).toBe(true);
    const ids = Array.from({ length: 150 }, (_, i) => `vec-${String(i).padStart(3, "0")}`);
    await env.CORPUS_DB.batch(
      ids.map((id) =>
        env.CORPUS_DB.prepare("INSERT INTO discarded_vectors (generation_id, vector_id) VALUES (?, ?)").bind(draft.generationId, id),
      ),
    );
    // D1 rejects statements binding more than 100 parameters; enforce that here.
    const raw = db();
    const limited = new Proxy(raw, {
      get(target, key, receiver) {
        if (key !== "prepare") {
          const value = Reflect.get(target, key, receiver);
          return typeof value === "function" ? value.bind(target) : value;
        }
        return (sql: string) => {
          const statement = target.prepare(sql);
          return new Proxy(statement, {
            get(st, k, r) {
              if (k === "bind") {
                return (...values: unknown[]) => {
                  if (values.length > 100) throw new Error(`too many SQL variables: ${values.length}`);
                  return st.bind(...values);
                };
              }
              const v = Reflect.get(st, k, r);
              return typeof v === "function" ? v.bind(st) : v;
            },
          });
        };
      },
    });
    const closedAt = (await env.CORPUS_DB.prepare("SELECT closed_at FROM drafts WHERE generation_id = ?")
      .bind(draft.generationId)
      .first<{ closed_at: number }>())!.closed_at;
    const result = await purgeDiscardedDraft(
      { db: limited, ai: fakeAi(), vectors: vectors.port },
      draft.generationId,
      { now: closedAt + DISCARD_GRACE_MS + 1 },
    );
    expect(result).toEqual({ purged: true });
    const left = await env.CORPUS_DB.prepare("SELECT COUNT(*) AS n FROM discarded_vectors WHERE generation_id = ?")
      .bind(draft.generationId)
      .first<{ n: number }>();
    expect(left?.n).toBe(0);
  });

  it("deletes a vector upsert that lands after the discard once in-flight writers can no longer run", async () => {
    const vectors = fakeVectors();
    const ai = fakeAi();
    const draft = await newDraft();
    const doc = deptDoc("upl-straggler", ["hr"]);
    const plain = { db: db(), ai, vectors: vectors.port };
    const written = await writeDocumentChunks(plain, {
      generationId: draft.generationId,
      doc,
      body: "# Straggler\n\nWords embedded while the draft is discarded.",
      documentSourceId: UPLOADS_SOURCE_ID,
    });
    const namespace = await generationNamespace(draft.generationId);
    const inDraft = () => [...vectors.store.values()].filter((vector) => vector.namespace === namespace).length;
    // The embedding step read its chunk rows before the discard; its upsert reaches the index after it.
    let discarded = false;
    const racing = {
      ...vectors.port,
      async upsert(records: Parameters<typeof vectors.port.upsert>[0]) {
        if (!discarded) {
          discarded = true;
          expect(await claimDiscard(db(), draft.generationId)).toBe(true);
          await purgeDiscardedDraft(plain, draft.generationId, { deleteVectorsNow: true });
        }
        return vectors.port.upsert(records);
      },
    };
    await embedChunkRange(
      { db: db(), ai, vectors: racing },
      { generationId: draft.generationId, documentId: doc.documentId, from: 0, to: written.chunkCount, reuseFromGenerationId: null },
    );
    expect(discarded).toBe(true);
    expect(inDraft()).toBe(written.chunkCount);
    const closedAt = (await env.CORPUS_DB.prepare("SELECT closed_at FROM drafts WHERE generation_id = ?")
      .bind(draft.generationId)
      .first<{ closed_at: number }>())!.closed_at;
    const purgedAt = async () =>
      (await env.CORPUS_DB.prepare("SELECT purged_at FROM drafts WHERE generation_id = ?")
        .bind(draft.generationId)
        .first<{ purged_at: number | null }>())?.purged_at ?? null;
    // Still inside the grace window: nothing is forgotten yet.
    expect(await purgeDiscardedDraft(plain, draft.generationId, { now: closedAt + 60_000 })).toEqual({ purged: false });
    expect(await purgedAt()).toBeNull();
    // Afterwards the straggler is deleted and the draft converges to empty.
    expect(await purgeDiscardedDraft(plain, draft.generationId, { now: closedAt + DISCARD_GRACE_MS + 1 })).toEqual({ purged: true });
    expect(inDraft()).toBe(0);
    expect(await purgedAt()).not.toBeNull();
    expect(await projectionCounts(draft.generationId)).toEqual(empty);
    const tombstones = await env.CORPUS_DB.prepare("SELECT COUNT(*) AS n FROM discarded_vectors WHERE generation_id = ?")
      .bind(draft.generationId)
      .first<{ n: number }>();
    expect(tombstones?.n).toBe(0);
  });

  it("never touches a generation that was not discarded", async () => {
    const vectors = fakeVectors();
    const ai = fakeAi();
    const active = await seedActive({ ai, vectors });
    const draft = await newDraft();
    const ctx = { db: db(), ai, vectors: vectors.port };
    await writeDocumentChunks(ctx, { generationId: draft.generationId, doc: deptDoc("upl-keep", ["hr"]), body: "# Keep\n\nwords", documentSourceId: UPLOADS_SOURCE_ID });
    const before = { draft: await projectionCounts(draft.generationId), active: await projectionCounts(active.generationId) };
    const far = Date.now() + DISCARD_GRACE_MS * 10;
    expect(await purgeDiscardedDraft(ctx, draft.generationId, { now: far, deleteVectorsNow: true })).toEqual({ purged: false });
    expect(await purgeDiscardedDraft(ctx, active.generationId, { now: far, deleteVectorsNow: true })).toEqual({ purged: false });
    // A draft that failed for another reason is not a discard either.
    await failDraft(db(), draft.generationId, "INDEX_UNAVAILABLE");
    expect(await purgeDiscardedDraft(ctx, draft.generationId, { now: far, deleteVectorsNow: true })).toEqual({ purged: false });
    expect({ draft: await projectionCounts(draft.generationId), active: await projectionCounts(active.generationId) }).toEqual(before);
    expect(vectors.deleted).toEqual([]);
  });
});

describe("reconciliation", () => {
  async function draftWithVectors(options: { lag?: boolean } = {}) {
    const vectors = fakeVectors(options);
    const ai = fakeAi();
    const draft = await newDraft();
    const ctx = { db: db(), ai, vectors: vectors.port };
    const doc = deptDoc(`upl-rec-${crypto.randomUUID().slice(0, 8)}`, ["hr"]);
    const written = await writeDocumentChunks(ctx, { generationId: draft.generationId, doc, body: "# R\n\nreconcile me please", documentSourceId: UPLOADS_SOURCE_ID });
    await embedChunkRange(ctx, { generationId: draft.generationId, documentId: doc.documentId, from: 0, to: written.chunkCount, reuseFromGenerationId: null });
    return { vectors, draft, doc };
  }

  it("with no index bound it records keyword_only, a complete clean audit, and reconciles", async () => {
    const draft = await newDraft();
    const outcome = await reconcileDraft({ db: db(), vectors: null, generationId: draft.generationId });
    expect(outcome).toMatchObject({ mode: "keyword_only", reconciled: true, status: "complete", missing: 0 });
    const audit = await env.CORPUS_DB.prepare(
      "SELECT status, missing_count, orphan_count FROM reconciliation_audits WHERE id = ?",
    )
      .bind(draft.generationId)
      .first<Record<string, unknown>>();
    expect(audit).toEqual({ status: "complete", missing_count: 0, orphan_count: 0 });
  });

  it("a lagging watermark does not block: the per-id check decides, and the watermarks are reported", async () => {
    const { vectors, draft } = await draftWithVectors({ lag: true });
    const outcome = await reconcileDraft({ db: db(), vectors: vectors.port, generationId: draft.generationId });
    expect(outcome).toMatchObject({ mode: "ledger_getbyids", reconciled: true, status: "complete", missing: 0 });
    expect(outcome.expected).toBe(1);
    expect(outcome.startWatermark).toBeNull();
  });

  it("lag as missing ids is still retried: pending throws until they appear", async () => {
    const { vectors, draft, doc } = await draftWithVectors({ lag: true });
    const row = await env.CORPUS_DB.prepare("SELECT vector_id FROM chunks WHERE generation_id = ? AND document_id = ?")
      .bind(draft.generationId, doc.documentId)
      .first<{ vector_id: string }>();
    const stored = vectors.store.get(row!.vector_id)!;
    vectors.drop(row!.vector_id);
    const run = () => reconcileDraft({ db: db(), vectors: vectors.port, generationId: draft.generationId, missingIsPending: true });
    await expect(run()).rejects.toBeInstanceOf(MutationPendingError);
    vectors.store.set(row!.vector_id, stored);
    expect(await run()).toMatchObject({ reconciled: true, status: "complete" });
  });

  it("fails reconciliation when a ledger vector is missing from the index", async () => {
    const { vectors, draft, doc } = await draftWithVectors();
    const row = await env.CORPUS_DB.prepare("SELECT vector_id FROM chunks WHERE generation_id = ? AND document_id = ?")
      .bind(draft.generationId, doc.documentId)
      .first<{ vector_id: string }>();
    vectors.drop(row!.vector_id);
    const outcome = await reconcileDraft({ db: db(), vectors: vectors.port, generationId: draft.generationId });
    expect(outcome.mode).toBe("ledger_getbyids");
    expect(outcome.reconciled).toBe(false);
    expect(outcome.missing).toBe(1);
  });

  it("missingIsPending throws instead of recording while vectors are missing, then reconciles once they appear", async () => {
    const { vectors, draft, doc } = await draftWithVectors();
    const row = await env.CORPUS_DB.prepare("SELECT vector_id FROM chunks WHERE generation_id = ? AND document_id = ?")
      .bind(draft.generationId, doc.documentId)
      .first<{ vector_id: string }>();
    const stored = vectors.store.get(row!.vector_id)!;
    vectors.drop(row!.vector_id);
    const run = () => reconcileDraft({ db: db(), vectors: vectors.port, generationId: draft.generationId, missingIsPending: true });
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await expect(run()).rejects.toBeInstanceOf(MutationPendingError);
    }
    const audits = () => env.CORPUS_DB.prepare("SELECT COUNT(*) AS n FROM reconciliation_audits WHERE id = ?").bind(draft.generationId).first<{ n: number }>();
    expect((await audits())!.n).toBe(0);
    vectors.store.set(row!.vector_id, stored);
    expect(await run()).toMatchObject({ reconciled: true, status: "complete", missing: 0 });
  });

  it("a watermark that moves during the scan (other generations mutating the shared index) does not fail a healthy draft", async () => {
    const { vectors, draft } = await draftWithVectors();
    let calls = 0;
    const moving = {
      ...vectors.port,
      describe: async () => (++calls === 1 ? vectors.port.describe() : { processedUpToMutation: "m-999" }),
    };
    const outcome = await reconcileDraft({ db: db(), vectors: moving, generationId: draft.generationId, missingIsPending: true });
    expect(outcome).toMatchObject({ reconciled: true, status: "complete", missing: 0 });
    expect(outcome.startWatermark).not.toBe(outcome.endWatermark);
  });

  it("treats a vector with the wrong ACL metadata or namespace as missing", async () => {
    const { vectors, draft, doc } = await draftWithVectors();
    const row = await env.CORPUS_DB.prepare("SELECT vector_id FROM chunks WHERE generation_id = ? AND document_id = ?")
      .bind(draft.generationId, doc.documentId)
      .first<{ vector_id: string }>();
    const stored = vectors.store.get(row!.vector_id)!;
    vectors.store.set(row!.vector_id, { ...stored, metadata: { acl_group: "f".repeat(32) } });
    expect((await reconcileDraft({ db: db(), vectors: vectors.port, generationId: draft.generationId })).reconciled).toBe(false);
    vectors.store.set(row!.vector_id, { ...stored, namespace: "someone-elses-namespace" });
    expect((await reconcileDraft({ db: db(), vectors: vectors.port, generationId: draft.generationId })).reconciled).toBe(false);
  });

  it("fails when the index returns a vector without its namespace or ACL metadata", async () => {
    const { vectors, draft, doc } = await draftWithVectors();
    const row = await env.CORPUS_DB.prepare("SELECT vector_id FROM chunks WHERE generation_id = ? AND document_id = ?")
      .bind(draft.generationId, doc.documentId)
      .first<{ vector_id: string }>();
    const stored = vectors.store.get(row!.vector_id)!;
    // Namespace absent: isolation between generations cannot be verified.
    vectors.store.set(row!.vector_id, { ...stored, namespace: undefined } as never);
    const noNamespace = await reconcileDraft({ db: db(), vectors: vectors.port, generationId: draft.generationId });
    expect(noNamespace.reconciled).toBe(false);
    expect(noNamespace.missing).toBe(1);
    // ACL metadata absent: the filter field is unverifiable.
    vectors.store.set(row!.vector_id, { ...stored, metadata: undefined } as never);
    expect((await reconcileDraft({ db: db(), vectors: vectors.port, generationId: draft.generationId })).reconciled).toBe(false);
    vectors.store.set(row!.vector_id, { ...stored, metadata: {} });
    expect((await reconcileDraft({ db: db(), vectors: vectors.port, generationId: draft.generationId })).reconciled).toBe(false);
    vectors.store.set(row!.vector_id, stored);
    expect((await reconcileDraft({ db: db(), vectors: vectors.port, generationId: draft.generationId })).reconciled).toBe(true);
  });

  it("later mutations from another generation never make the gate unreachable", async () => {
    const { vectors, draft } = await draftWithVectors();
    // Another draft, or a purge, mutates the shared index after ours.
    await vectors.port.upsert([]);
    await vectors.port.deleteByIds(["someone-elses-vector"]);
    const outcome = await reconcileDraft({ db: db(), vectors: vectors.port, generationId: draft.generationId });
    expect(outcome).toMatchObject({ reconciled: true, status: "complete", missing: 0 });
  });

  it("a watermark that is never reported still reconciles when every vector verifies", async () => {
    const { vectors, draft } = await draftWithVectors();
    const silent = { ...vectors.port, describe: async () => ({ processedUpToMutation: undefined }) };
    const outcome = await reconcileDraft({ db: db(), vectors: silent as never, generationId: draft.generationId });
    expect(outcome).toMatchObject({ reconciled: true, status: "complete" });
  });

  it("a watermark read that throws after a verified scan keeps the verified inventory", async () => {
    const { vectors, draft } = await draftWithVectors();
    let calls = 0;
    const flaky = {
      ...vectors.port,
      describe: async () => {
        calls += 1;
        if (calls === 2) throw new Error("describe down");
        return vectors.port.describe();
      },
    };
    for (const missingIsPending of [true, false]) {
      calls = 0;
      const outcome = await reconcileDraft({ db: db(), vectors: flaky as never, generationId: draft.generationId, missingIsPending });
      expect(outcome).toMatchObject({ reconciled: true, status: "complete", missing: 0 });
    }
  });

  it("final attempt with an unreadable index records a partial audit with the real count and never throws", async () => {
    const { vectors, draft } = await draftWithVectors();
    const broken = { ...vectors.port, getByIds: async () => { throw new Error("index down"); } };
    const outcome = await reconcileDraft({ db: db(), vectors: broken as never, generationId: draft.generationId });
    expect(outcome).toMatchObject({ mode: "ledger_getbyids", reconciled: false, status: "partial", expected: 1 });
    expect(outcome.reason).toMatch(/index scan failed/);
    const audit = await env.CORPUS_DB.prepare("SELECT status, missing_count FROM reconciliation_audits WHERE id = ?")
      .bind(draft.generationId)
      .first<Record<string, unknown>>();
    expect(audit).toEqual({ status: "partial", missing_count: 1 });
  });

  it("a scan failure while pending rethrows so the step retries and records nothing", async () => {
    const { vectors, draft } = await draftWithVectors();
    const broken = { ...vectors.port, getByIds: async () => { throw new Error("boom"); } };
    await expect(
      reconcileDraft({ db: db(), vectors: broken as never, generationId: draft.generationId, missingIsPending: true }),
    ).rejects.toThrow("boom");
    const n = await env.CORPUS_DB.prepare("SELECT COUNT(*) AS n FROM reconciliation_audits WHERE id = ?").bind(draft.generationId).first<{ n: number }>();
    expect(n!.n).toBe(0);
  });

  describe("with a full Vectorize inventory (D20)", () => {
    function listing(store: Map<string, unknown>): VectorInventory {
      return { listAll: async () => ({ ids: [...store.keys()], totalCount: store.size }) };
    }

    function addOrphan(vectors: ReturnType<typeof fakeVectors>, id: string, namespace: string) {
      vectors.store.set(id, { id, values: [], namespace, metadata: { acl_group: "a".repeat(32) } });
    }

    const auditRow = (generationId: string) =>
      env.CORPUS_DB.prepare("SELECT status, missing_count, orphan_count FROM reconciliation_audits WHERE id = ?")
        .bind(generationId)
        .first<Record<string, unknown>>();

    it("with no inventory configured the outcome is binding-only and says so", async () => {
      const { vectors, draft } = await draftWithVectors();
      addOrphan(vectors, "unlisted-orphan", await generationNamespace(draft.generationId));
      const outcome = await reconcileDraft({ db: db(), vectors: vectors.port, generationId: draft.generationId });
      expect(outcome).toMatchObject({
        mode: "ledger_getbyids",
        reconciled: true,
        status: "complete",
        missing: 0,
        inventoryChecked: false,
        orphanVectors: null,
        orphanVectorsInDraft: null,
      });
      expect(await auditRow(draft.generationId)).toEqual({ status: "complete", missing_count: 0, orphan_count: 0 });
    });

    it("a keyword-only draft ignores an inventory: there is no index to list", async () => {
      const draft = await newDraft();
      let listed = 0;
      const inventory: VectorInventory = { listAll: async () => { listed += 1; return { ids: [], totalCount: 0 }; } };
      const outcome = await reconcileDraft({ db: db(), vectors: null, inventory, generationId: draft.generationId });
      expect(outcome).toMatchObject({ mode: "keyword_only", reconciled: true, inventoryChecked: false });
      expect(listed).toBe(0);
    });

    it("an index that holds exactly the ledger reconciles with zero orphans", async () => {
      const { vectors, draft } = await draftWithVectors();
      const outcome = await reconcileDraft({ db: db(), vectors: vectors.port, inventory: listing(vectors.store), generationId: draft.generationId });
      expect(outcome).toMatchObject({
        mode: "ledger_getbyids",
        reconciled: true,
        status: "complete",
        missing: 0,
        inventoryChecked: true,
        orphanVectors: 0,
        orphanVectorsInDraft: 0,
      });
      expect(await auditRow(draft.generationId)).toEqual({ status: "complete", missing_count: 0, orphan_count: 0 });
    });

    it("an orphan in the draft namespace fails the draft; the reason counts it and never names an id", async () => {
      const { vectors, draft } = await draftWithVectors();
      addOrphan(vectors, "stray-draft-vector-1", await generationNamespace(draft.generationId));
      addOrphan(vectors, "stray-draft-vector-2", await generationNamespace(draft.generationId));
      const outcome = await reconcileDraft({ db: db(), vectors: vectors.port, inventory: listing(vectors.store), generationId: draft.generationId });
      expect(outcome).toMatchObject({ reconciled: false, status: "complete", missing: 0, inventoryChecked: true, orphanVectors: 2, orphanVectorsInDraft: 2 });
      expect(outcome.reason).toMatch(/2 /);
      expect(outcome.reason).not.toMatch(/stray-draft/);
      expect(await auditRow(draft.generationId)).toEqual({ status: "complete", missing_count: 0, orphan_count: 2 });
    });

    it("an orphan in another namespace is counted but does not block", async () => {
      const { vectors, draft } = await draftWithVectors();
      addOrphan(vectors, "stray-elsewhere", "some-other-namespace");
      const outcome = await reconcileDraft({ db: db(), vectors: vectors.port, inventory: listing(vectors.store), generationId: draft.generationId });
      expect(outcome).toMatchObject({ reconciled: true, status: "complete", inventoryChecked: true, orphanVectors: 1, orphanVectorsInDraft: 0 });
      expect(await auditRow(draft.generationId)).toEqual({ status: "complete", missing_count: 0, orphan_count: 0 });
    });

    it("a listed id the binding no longer returns is retried while pending, and on the final attempt is no orphan but is counted in the reason", async () => {
      const { vectors, draft } = await draftWithVectors();
      const gone: VectorInventory = {
        listAll: async () => ({ ids: [...vectors.store.keys(), "deleted-after-listing"], totalCount: vectors.store.size + 1 }),
      };
      await expect(
        reconcileDraft({ db: db(), vectors: vectors.port, inventory: gone, generationId: draft.generationId, missingIsPending: true }),
      ).rejects.toBeInstanceOf(MutationPendingError);
      expect(await auditRow(draft.generationId)).toBeNull();
      const outcome = await reconcileDraft({ db: db(), vectors: vectors.port, inventory: gone, generationId: draft.generationId });
      expect(outcome).toMatchObject({ reconciled: true, orphanVectors: 0, orphanVectorsInDraft: 0 });
      expect(outcome.reason).toBe("1 listed vectors could not be resolved");
      expect(outcome.reason).not.toMatch(/deleted-after-listing/);
    });

    it("an in-draft orphan from a delete the index has not processed yet is retried while pending, then clears", async () => {
      const { vectors, draft } = await draftWithVectors();
      const namespace = await generationNamespace(draft.generationId);
      addOrphan(vectors, "removed-document-chunk", namespace);
      // Asynchronous delete: accepted now, applied later (removeDocumentFromDraft behaves this way).
      const pendingDeletes: string[] = [];
      const lagging = {
        ...vectors.port,
        deleteByIds: async (ids: string[]) => {
          pendingDeletes.push(...ids);
        },
      };
      await lagging.deleteByIds(["removed-document-chunk"]);
      const run = (missingIsPending: boolean) =>
        reconcileDraft({ db: db(), vectors: lagging, inventory: listing(vectors.store), generationId: draft.generationId, missingIsPending });
      await expect(run(true)).rejects.toBeInstanceOf(MutationPendingError);
      expect(await auditRow(draft.generationId)).toBeNull();
      // The final attempt still fails closed while the vector is there.
      expect(await run(false)).toMatchObject({ reconciled: false, orphanVectorsInDraft: 1 });
      for (const id of pendingDeletes) vectors.store.delete(id);
      expect(await run(true)).toMatchObject({ reconciled: true, orphanVectors: 0, orphanVectorsInDraft: 0 });
    });

    it("more unknown ids than the cap is retried while pending, and fails closed on the final attempt without resolving any", async () => {
      const { vectors, draft } = await draftWithVectors();
      for (let index = 0; index < 5; index += 1) addOrphan(vectors, `junk-${index}`, "some-other-namespace");
      const calls: string[][] = [];
      const counting = { ...vectors.port, getByIds: async (ids: string[]) => { calls.push(ids); return vectors.port.getByIds(ids); } };
      const run = (missingIsPending: boolean) =>
        reconcileDraft({ db: db(), vectors: counting, inventory: listing(vectors.store), generationId: draft.generationId, orphanResolveCap: 4, missingIsPending });
      // Pending: purge deletes may still be landing, so nothing is decided or recorded.
      await expect(run(true)).rejects.toBeInstanceOf(MutationPendingError);
      expect(await auditRow(draft.generationId)).toBeNull();
      const final = await run(false);
      expect(final).toMatchObject({ reconciled: false, status: "partial", inventoryChecked: true, orphanVectors: 5, orphanVectorsInDraft: null });
      expect(final.reason).toBe("5 unknown vectors exceed the check limit of 4");
      expect(calls).toHaveLength(2); // the ledger fetch of each run only; no unknown id was resolved
      expect(await auditRow(draft.generationId)).toMatchObject({ status: "partial" });
      // Once the surplus clears (deletes processed) the pending run reconciles; at the cap exactly it resolves.
      vectors.store.delete("junk-0");
      expect(await run(true)).toMatchObject({ reconciled: true, orphanVectors: 4 });
    });

    it("the deployed settings shape (index name var only, no secrets) reconciles binding-only", async () => {
      const { vectors, draft } = await draftWithVectors();
      addOrphan(vectors, "ignored-without-a-listing", await generationNamespace(draft.generationId));
      const settings = inventoryFromSettings({ VECTORIZE_INDEX_NAME: "useful-brain-staging" });
      for (const missingIsPending of [true, false]) {
        const outcome = await reconcileDraft({
          db: db(),
          vectors: vectors.port,
          inventory: settings.inventory,
          inventoryPartlyConfigured: settings.partlyConfigured,
          generationId: draft.generationId,
          missingIsPending,
        });
        expect(outcome).toMatchObject({ mode: "ledger_getbyids", reconciled: true, status: "complete", inventoryChecked: false, orphanVectors: null });
      }
    });

    it("resolves more than 20 unknown ids in batches of 20", async () => {
      const { vectors, draft } = await draftWithVectors();
      for (let index = 0; index < 45; index += 1) addOrphan(vectors, `junk-${index}`, "some-other-namespace");
      const batches: number[] = [];
      const counting = {
        ...vectors.port,
        getByIds: async (ids: string[]) => {
          batches.push(ids.length);
          return vectors.port.getByIds(ids);
        },
      };
      const outcome = await reconcileDraft({ db: db(), vectors: counting, inventory: listing(vectors.store), generationId: draft.generationId });
      expect(outcome).toMatchObject({ reconciled: true, orphanVectors: 45, orphanVectorsInDraft: 0 });
      expect(batches).toEqual([1, 20, 20, 5]);
    });

    it("partly configured inventory fails closed at once without listing or fetching, even while pending", async () => {
      const { vectors, draft } = await draftWithVectors();
      let touched = 0;
      const spy = { ...vectors.port, getByIds: async (ids: string[]) => { touched += 1; return vectors.port.getByIds(ids); } };
      for (const missingIsPending of [true, false]) {
        const outcome = await reconcileDraft({
          db: db(),
          vectors: spy,
          inventory: null,
          inventoryPartlyConfigured: true,
          generationId: draft.generationId,
          missingIsPending,
        });
        expect(outcome).toMatchObject({ mode: "ledger_getbyids", reconciled: false, status: "partial", reason: "inventory partly configured", inventoryChecked: false });
      }
      expect(touched).toBe(0);
      expect(await auditRow(draft.generationId)).toMatchObject({ status: "partial" });
    });

    it("fails when the listing lacks a ledger id the binding can still fetch", async () => {
      const { vectors, draft, doc } = await draftWithVectors();
      const row = await env.CORPUS_DB.prepare("SELECT vector_id FROM chunks WHERE generation_id = ? AND document_id = ?")
        .bind(draft.generationId, doc.documentId)
        .first<{ vector_id: string }>();
      const lagging: VectorInventory = {
        listAll: async () => ({ ids: [...vectors.store.keys()].filter((id) => id !== row!.vector_id), totalCount: 0 }),
      };
      const outcome = await reconcileDraft({ db: db(), vectors: vectors.port, inventory: lagging, generationId: draft.generationId });
      expect(outcome).toMatchObject({ reconciled: false, missing: 1 });
      expect(await auditRow(draft.generationId)).toEqual({ status: "complete", missing_count: 1, orphan_count: 0 });
    });

    it("a ledger id missing from the listing is retried while pending, so index lag is absorbed", async () => {
      const { vectors, draft, doc } = await draftWithVectors();
      const row = await env.CORPUS_DB.prepare("SELECT vector_id FROM chunks WHERE generation_id = ? AND document_id = ?")
        .bind(draft.generationId, doc.documentId)
        .first<{ vector_id: string }>();
      let visible = false;
      const eventually: VectorInventory = {
        listAll: async () => {
          const ids = [...vectors.store.keys()].filter((id) => visible || id !== row!.vector_id);
          return { ids, totalCount: ids.length };
        },
      };
      const run = () => reconcileDraft({ db: db(), vectors: vectors.port, inventory: eventually, generationId: draft.generationId, missingIsPending: true });
      await expect(run()).rejects.toBeInstanceOf(MutationPendingError);
      expect((await auditRow(draft.generationId)) ?? null).toBeNull();
      visible = true;
      expect(await run()).toMatchObject({ reconciled: true, inventoryChecked: true });
    });

    it("does not list the index while ledger vectors are still missing from getByIds", async () => {
      const { vectors, draft, doc } = await draftWithVectors();
      const row = await env.CORPUS_DB.prepare("SELECT vector_id FROM chunks WHERE generation_id = ? AND document_id = ?")
        .bind(draft.generationId, doc.documentId)
        .first<{ vector_id: string }>();
      vectors.drop(row!.vector_id);
      let listed = 0;
      const inventory: VectorInventory = { listAll: async () => { listed += 1; return { ids: [], totalCount: 0 }; } };
      await expect(
        reconcileDraft({ db: db(), vectors: vectors.port, inventory, generationId: draft.generationId, missingIsPending: true }),
      ).rejects.toBeInstanceOf(MutationPendingError);
      const final = await reconcileDraft({ db: db(), vectors: vectors.port, inventory, generationId: draft.generationId });
      expect(final).toMatchObject({ reconciled: false, missing: 1, inventoryChecked: false });
      expect(listed).toBe(0);
    });

    it("vectors held by discarded drafts and by other generations are known, read in keyset pages", async () => {
      const { vectors, draft } = await draftWithVectors();
      const namespace = await generationNamespace(draft.generationId);
      // Another generation with its own chunks, seeded here so the test owns its data.
      const active = await seedActive();
      const others = (
        await env.CORPUS_DB.prepare("SELECT vector_id FROM chunks WHERE generation_id = ?").bind(active.generationId).all<{ vector_id: string }>()
      ).results;
      expect(others.length).toBeGreaterThan(2);
      for (const row of others) addOrphan(vectors, row.vector_id, "some-other-namespace");
      for (let index = 0; index < 5; index += 1) {
        const id = `tombstoned-${index}`;
        addOrphan(vectors, id, namespace);
        await env.CORPUS_DB.prepare("INSERT INTO discarded_vectors (generation_id, vector_id) VALUES (?, ?)")
          .bind("some-discarded-generation", id)
          .run();
      }
      const batches: number[] = [];
      const counting = { ...vectors.port, getByIds: async (ids: string[]) => { batches.push(ids.length); return vectors.port.getByIds(ids); } };
      // Page size 2 forces several keyset pages over both tables.
      const outcome = await reconcileDraft({ db: db(), vectors: counting, inventory: listing(vectors.store), generationId: draft.generationId, knownPageSize: 2 });
      expect(outcome).toMatchObject({ reconciled: true, inventoryChecked: true, orphanVectors: 0, orphanVectorsInDraft: 0 });
      expect(batches).toEqual([1]); // only the ledger fetch: nothing known was treated as unknown
    });

    it("a listing error rethrows while pending so the step retries, and records nothing", async () => {
      const { vectors, draft } = await draftWithVectors();
      const broken: VectorInventory = { listAll: async () => { throw new VectorInventoryError("list request failed: HTTP 503"); } };
      await expect(
        reconcileDraft({ db: db(), vectors: vectors.port, inventory: broken, generationId: draft.generationId, missingIsPending: true }),
      ).rejects.toBeInstanceOf(VectorInventoryError);
      expect(await auditRow(draft.generationId)).toBeNull();
    });

    it("on the final attempt a listing error records a partial audit and is not reconciled", async () => {
      const { vectors, draft } = await draftWithVectors();
      const broken: VectorInventory = { listAll: async () => { throw new VectorInventoryError("list request failed: HTTP 503"); } };
      const outcome = await reconcileDraft({ db: db(), vectors: vectors.port, inventory: broken, generationId: draft.generationId });
      expect(outcome).toMatchObject({ mode: "ledger_getbyids", reconciled: false, status: "partial", expected: 1, inventoryChecked: false, orphanVectors: null });
      expect(outcome.reason).toMatch(/index scan failed: VectorInventoryError/);
      expect(await auditRow(draft.generationId)).toEqual({ status: "partial", missing_count: 1, orphan_count: 0 });
    });

    it("records the inventory columns on the draft check and leaves reconcile_mode alone", async () => {
      const { vectors, draft } = await draftWithVectors();
      addOrphan(vectors, "stray-elsewhere", "some-other-namespace");
      await env.CORPUS_DB.prepare("UPDATE drafts SET finalize_owner = 'checker' WHERE generation_id = ?").bind(draft.generationId).run();
      await reserveCheckRun(db(), draft.generationId, "checker");
      const outcome = await reconcileDraft({ db: db(), vectors: vectors.port, inventory: listing(vectors.store), generationId: draft.generationId });
      await finishCheckRun(db(), draft.generationId, "checker", {
        status: "passed",
        reconciled: outcome.reconciled,
        mode: outcome.mode,
        inventoryChecked: outcome.inventoryChecked,
        orphanVectors: outcome.orphanVectors,
        orphanVectorsInDraft: outcome.orphanVectorsInDraft,
        aclLeaks: 0,
        liveRecall: 1,
        questionsRun: 1,
        titleSearch: null,
        errorCode: null,
      });
      const row = await env.CORPUS_DB.prepare(
        "SELECT reconcile_mode, inventory_checked, orphan_vectors, orphan_vectors_in_draft FROM draft_checks WHERE generation_id = ?",
      )
        .bind(draft.generationId)
        .first<Record<string, unknown>>();
      expect(row).toEqual({ reconcile_mode: "ledger_getbyids", inventory_checked: 1, orphan_vectors: 1, orphan_vectors_in_draft: 0 });
      // Binding-only: the columns stay NULL, not zero.
      await finishCheckRun(db(), draft.generationId, "checker", {
        status: "passed",
        reconciled: true,
        mode: "ledger_getbyids",
        inventoryChecked: false,
        orphanVectors: null,
        orphanVectorsInDraft: null,
        aclLeaks: 0,
        liveRecall: 1,
        questionsRun: 1,
        titleSearch: null,
        errorCode: null,
      });
      const bare = await env.CORPUS_DB.prepare(
        "SELECT inventory_checked, orphan_vectors, orphan_vectors_in_draft FROM draft_checks WHERE generation_id = ?",
      )
        .bind(draft.generationId)
        .first<Record<string, unknown>>();
      expect(bare).toEqual({ inventory_checked: 0, orphan_vectors: null, orphan_vectors_in_draft: null });
    });
  });
});

describe("ACL parity probe", () => {
  async function uploaded(scope: "department" | "role" | "public", names: string[]) {
    const draft = await newDraft();
    const ctx = { db: db(), ai: null, vectors: null };
    const doc: DocumentToIndex = {
      ...deptDoc(`upl-acl-${crypto.randomUUID().slice(0, 8)}`, scope === "department" ? names : []),
      accessScope: scope,
      allowedRoles: scope === "role" ? names : [],
    };
    await writeDocumentChunks(ctx, { generationId: draft.generationId, doc, body: "# A\n\nsome restricted words", documentSourceId: UPLOADS_SOURCE_ID });
    return { draft, doc };
  }

  it("passes when stored ACLs match the selection", async () => {
    for (const [scope, names] of [["department", ["hr", "finance"]], ["role", ["hr_manager"]], ["public", []]] as const) {
      const { draft, doc } = await uploaded(scope, [...names]);
      const result = await aclParityProbe(db(), draft.generationId, [
        { documentId: doc.documentId, accessScope: scope, allowedRoles: doc.allowedRoles, allowedDepartments: doc.allowedDepartments },
      ]);
      expect(result).toMatchObject({ leaks: 0, parityErrors: 0 });
      expect(result.probes).toBeGreaterThan(1);
      await failDraft(db(), draft.generationId, "TEST");
    }
  });

  it("counts a chunk stored more widely than the selection as a leak", async () => {
    const { draft, doc } = await uploaded("department", ["hr"]);
    await env.CORPUS_DB.prepare("UPDATE chunks SET access_scope = 'public' WHERE generation_id = ? AND document_id = ?")
      .bind(draft.generationId, doc.documentId)
      .run();
    const result = await aclParityProbe(db(), draft.generationId, [
      { documentId: doc.documentId, accessScope: "department", allowedRoles: [], allowedDepartments: ["hr"] },
    ]);
    expect(result.leaks).toBeGreaterThan(0);
  });

  it("flags a chunk stored more narrowly than the selection", async () => {
    const { draft, doc } = await uploaded("department", ["hr"]);
    await env.CORPUS_DB.prepare("UPDATE chunks SET allowed_departments = '[\"legal\"]' WHERE generation_id = ? AND document_id = ?")
      .bind(draft.generationId, doc.documentId)
      .run();
    const result = await aclParityProbe(db(), draft.generationId, [
      { documentId: doc.documentId, accessScope: "department", allowedRoles: [], allowedDepartments: ["hr"] },
    ]);
    expect(result.parityErrors).toBeGreaterThan(0);
    // The stored list differs from the selection, which is reported as a leak too.
    expect(result.leaks).toBeGreaterThan(0);
  });
});

describe("check budget and decision", () => {
  /** Closed, so several can exist at once: only who claimed it matters here. */
  async function claimedDraft(id: string) {
    await ensureDraftGeneration(db(), id);
    await env.CORPUS_DB.prepare(
      "INSERT INTO drafts (generation_id, kind, created_by, created_at, closed_at, finalize_owner) VALUES (?, 'upload', 'admin-test', 1, 1, 'instance-a')",
    ).bind(id).run();
  }

  it("pauses the eleventh draft in a UTC day and does not count yesterday or paused runs", async () => {
    const now = Date.UTC(2026, 9, 8, 12);
    const yesterday = Date.UTC(2026, 9, 7, 12);
    for (let index = 0; index < DRAFT_CHECKS_PER_DAY; index += 1) {
      const id = `g-budget-${index}`;
      await ensureDraftGeneration(db(), id);
      await env.CORPUS_DB.prepare("INSERT INTO draft_checks (generation_id, status, started_at) VALUES (?, 'passed', ?)")
        .bind(id, index < 2 ? yesterday : now)
        .run();
    }
    await claimedDraft("g-budget-new");
    // 8 today, so the new one is the ninth: allowed.
    expect(await reserveCheckRun(db(), "g-budget-new", "instance-a", now)).toBe("started");
    await claimedDraft("g-budget-new-2");
    // 9 counted today, the tenth is allowed and the eleventh is not.
    expect(await reserveCheckRun(db(), "g-budget-new-2", "instance-a", now)).toBe("started");
    await claimedDraft("g-budget-new-3");
    expect(await reserveCheckRun(db(), "g-budget-new-3", "instance-a", now)).toBe("paused");
    const paused = await env.CORPUS_DB.prepare("SELECT status FROM draft_checks WHERE generation_id = 'g-budget-new-3'").first<{ status: string }>();
    expect(paused?.status).toBe("paused");
    // Replays do not recount.
    expect(await reserveCheckRun(db(), "g-budget-new", "instance-a", now)).toBe("existing");
    await env.CORPUS_DB.prepare("DELETE FROM draft_checks WHERE generation_id LIKE 'g-budget-%'").run();
    await env.CORPUS_DB.prepare("DELETE FROM drafts WHERE generation_id LIKE 'g-budget-%'").run();
  });

  it("counts every run of a draft that keeps changing, and pauses it once the day's runs are used", async () => {
    const now = Date.UTC(2026, 9, 9, 12);
    const { draft } = await ensureOpenDraft(db(), { kind: "upload", createdBy: "admin-test" });
    const id = draft.generationId;
    const outcomes: string[] = [];
    for (let run = 0; run <= DRAFT_CHECKS_PER_DAY; run += 1) {
      await env.CORPUS_DB.batch([
        env.CORPUS_DB.prepare("UPDATE corpus_generations SET state = 'reconciling' WHERE id = ?").bind(id),
        env.CORPUS_DB.prepare("UPDATE drafts SET finalize_owner = ? WHERE generation_id = ?").bind(`run-${run}`, id),
      ]);
      outcomes.push(await reserveCheckRun(db(), id, `run-${run}`, now));
      // Another file joins the draft, which ends that run.
      await createUploadBatch(db(), {
        generationId: id,
        createdBy: "admin-test",
        acl: readersToAcl({ kind: "everyone" }),
        idempotencyKey: `key-change-${run}`,
        files: [{ name: `change-${run}.md`, size: 5 }],
        now,
      });
      expect(await env.CORPUS_DB.prepare("SELECT COUNT(*) AS n FROM draft_checks WHERE generation_id = ?").bind(id).first()).toEqual({ n: 0 });
    }
    expect(outcomes).toEqual([...Array<string>(DRAFT_CHECKS_PER_DAY).fill("started"), "paused"]);
    // The next day starts from none.
    await env.CORPUS_DB.prepare("UPDATE drafts SET finalize_owner = 'next-day' WHERE generation_id = ?").bind(id).run();
    expect(await reserveCheckRun(db(), id, "next-day", now + 24 * 60 * 60 * 1000)).toBe("started");
  });

  it("gives the day's last run to one of two drafts that ask together", async () => {
    const now = Date.UTC(2026, 9, 10, 12);
    for (let index = 1; index < DRAFT_CHECKS_PER_DAY; index += 1) {
      await claimedDraft(`g-together-${index}`);
      expect(await reserveCheckRun(db(), `g-together-${index}`, "instance-a", now)).toBe("started");
    }
    await claimedDraft("g-together-a");
    await claimedDraft("g-together-b");
    let second: string | null = null;
    // The other draft's reservation lands in full just before this one writes its row.
    const racing = {
      prepare: (sql: string) => {
        const wrap = (statement: D1PreparedStatement): D1PreparedStatement =>
          new Proxy(statement, {
            get(target, key) {
              if (key === "bind") return (...values: unknown[]) => wrap(target.bind(...values));
              const value = Reflect.get(target, key) as unknown;
              if ((key !== "run" && key !== "first") || !/INSERT INTO draft_checks/.test(sql)) {
                return typeof value === "function" ? value.bind(target) : value;
              }
              return async () => {
                second = await reserveCheckRun(db(), "g-together-b", "instance-a", now);
                return (value as () => Promise<unknown>).call(target);
              };
            },
          });
        return wrap(env.CORPUS_DB.prepare(sql));
      },
    } as unknown as ReturnType<typeof db>;
    const first = await reserveCheckRun(racing, "g-together-a", "instance-a", now);
    expect([first, second]).toEqual(["paused", "started"]);
  });

  it("decides pass only when every gate holds", () => {
    const ok = { reconciled: true, aclLeaks: 0, parityErrors: 0, liveRecall: 0.995, retrievalAvailable: true, documentsAdded: 2, documentsRemoved: 0 };
    expect(decideChecks(ok)).toEqual({ status: "passed", errorCode: null });
    expect(decideChecks({ ...ok, reconciled: false }).errorCode).toBe("RECONCILIATION_FAILED");
    expect(decideChecks({ ...ok, aclLeaks: 1 }).errorCode).toBe("ACL_LEAK");
    expect(decideChecks({ ...ok, parityErrors: 1 }).errorCode).toBe("ACL_PARITY");
    expect(decideChecks({ ...ok, retrievalAvailable: false }).errorCode).toBe("RETRIEVAL_UNAVAILABLE");
    expect(decideChecks({ ...ok, liveRecall: null }).errorCode).toBe("RETRIEVAL_UNAVAILABLE");
    expect(decideChecks({ ...ok, liveRecall: DRAFT_LIVE_RECALL_FLOOR - 0.01 }).errorCode).toBe("RECALL_BELOW_FLOOR");
    expect(decideChecks({ ...ok, documentsAdded: 0 }).errorCode).toBe("NOTHING_ADDED");
    // A sync that only removed stale documents changed the draft.
    expect(decideChecks({ ...ok, documentsAdded: 0, documentsRemoved: 1 })).toEqual({ status: "passed", errorCode: null });
    expect(decideChecks({ ...ok, documentsAdded: 0, documentsRemoved: null }).errorCode).toBe("NOTHING_ADDED");
    // Removals never hide a leak.
    expect(decideChecks({ ...ok, documentsAdded: 0, documentsRemoved: 1, aclLeaks: 1 }).errorCode).toBe("ACL_LEAK");
    expect(decideChecks({ ...ok, documentsAdded: null, documentsRemoved: null }).status).toBe("passed");
  });
});

describe("the base copy's pages", () => {
  /** A live library of several pages' worth of chunks, and an open draft on it. */
  async function bigBase() {
    const vectors = fakeVectors();
    const prefix = `page-${crypto.randomUUID().slice(0, 8)}-`;
    const active = await seedActive({ ai: fakeAi(), vectors });
    const template = await env.CORPUS_DB.prepare("SELECT id FROM chunks WHERE generation_id = ? LIMIT 1").bind(active.generationId).first<{ id: number }>();
    const columns = (await env.CORPUS_DB.prepare("SELECT name FROM pragma_table_info('chunks') WHERE name NOT IN ('id', 'chunk_id', 'vector_id', 'chunk_index')").all<{ name: string }>())
      .results.map((column) => column.name)
      .join(", ");
    // Enough chunks for several pages.
    await env.CORPUS_DB.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 130)
       INSERT INTO chunks (chunk_id, vector_id, chunk_index, ${columns})
       SELECT ? || i, ? || i, 1000 + i, ${columns} FROM n, chunks WHERE chunks.id = ?`,
    )
      .bind(prefix, prefix, template!.id)
      .run();
    const draft = await newDraft();
    await copyBaseDocuments(db(), { draftGenerationId: draft.generationId, baseGenerationId: active.generationId });
    const values = [...vectors.store.values()][0].values;
    for (let index = 1; index <= 130; index += 1) {
      vectors.store.set(`${prefix}${index}`, { id: `${prefix}${index}`, values, namespace: "base", metadata: {} });
    }
    return { vectors, active, draft, total: active.chunkCount + 130 };
  }

  const held = async (generationId: string) =>
    (await env.CORPUS_DB.prepare("SELECT COUNT(*) AS n FROM chunks WHERE generation_id = ?").bind(generationId).first<{ n: number }>())?.n;

  it("cover every chunk of the base once, whatever other generations hold", async () => {
    const { active, draft, total } = await bigBase();
    const copied: number[] = [];
    for (let afterId: number | null = 0; afterId !== null; ) {
      const page: Awaited<ReturnType<typeof copyBaseChunkPage>> = await copyBaseChunkPage(
        { db: db(), ai: null, vectors: null },
        { draftGenerationId: draft.generationId, baseGenerationId: active.generationId, afterId, pageSize: 40 },
      );
      copied.push(page.copied);
      afterId = page.nextAfterId;
    }
    expect(copied.length).toBeGreaterThan(3);
    expect(copied.reduce((sum, count) => sum + count, 0)).toBe(total);
    expect(await held(draft.generationId)).toBe(total);
  });

  it("send a page's vectors to the index in one request, since it refuses many at once", async () => {
    const { vectors, active, draft, total } = await bigBase();
    const upserts: number[] = [];
    const port = {
      ...vectors.port,
      upsert: async (records: Parameters<typeof vectors.port.upsert>[0]) => {
        upserts.push(records.length);
        return vectors.port.upsert(records);
      },
    };
    const page = await copyBaseChunkPage(
      { db: db(), ai: null, vectors: port },
      { draftGenerationId: draft.generationId, baseGenerationId: active.generationId, afterId: 0 },
    );
    expect(page).toEqual({ nextAfterId: null, copied: total, baseVectorsMissing: 0 });
    expect(upserts).toEqual([total]);
    expect(await reconcileDraft({ db: db(), vectors: vectors.port, generationId: draft.generationId })).toMatchObject({ reconciled: true, missing: 0 });
  });
});

describe("retrieval and ACL guard on a draft", () => {
  const fixture: EvalFixture = {
    principals: {
      hr: { user_id: "hr-user", roles: ["standard"], departments: ["hr"] },
      eng: { user_id: "eng-user", roles: ["standard"], departments: ["engineering"] },
    },
    questions: [
      { id: "q1", category: "factual", query: "core hours ten to four", principal: "hr", expected_document_ids: ["base-handbook"] },
      { id: "q2", category: "factual", query: "band four tops out", principal: "hr", expected_document_ids: ["base-salary"] },
      { id: "q3", category: "permission", query: "band four tops out", principal: "eng", expected_document_ids: [], forbidden_document_ids: ["base-salary"] },
    ],
  };

  // Embeds and reranks without a model: every candidate gets a descending score.
  const ai = {
    run: async (_model: string, input: Record<string, unknown>) => {
      // The reranker takes a `query` beside its contexts; BGE-M3 embedding takes contexts only.
      if (typeof input.query === "string" && Array.isArray(input.contexts)) {
        return { response: (input.contexts as unknown[]).map((_, id) => ({ id, score: 0.9 - id * 0.01 })) };
      }
      const count = Array.isArray(input.contexts) ? input.contexts.length : 1;
      return { data: Array.from({ length: count }, () => Array.from({ length: 1024 }, () => 0.1)) };
    },
  };
  const vectorize = { query: async () => ({ matches: [] }) };

  async function draftWithBase() {
    const active = await seedActive();
    const draft = await newDraft();
    await copyBaseDocuments(db(), { draftGenerationId: draft.generationId, baseGenerationId: active.generationId });
    await copyBaseChunkPage({ db: db(), ai: null, vectors: null }, { draftGenerationId: draft.generationId, baseGenerationId: active.generationId, afterId: 0 });
    return draft;
  }

  it("runs the questions against the draft and reports recall and zero leaks", async () => {
    const draft = await draftWithBase();
    const batch = await runRetrievalBatch({ db: db(), ai, vectorize, generationId: draft.generationId, fixture, from: 0, to: 3 });
    expect(batch).toMatchObject({ run: 3, leaks: 0, rankedCount: 2, recallSum: 2 });
    expect(aggregateRecall([batch])).toEqual({ questionsRun: 3, leaks: 0, liveRecall: 1 });
  });

  it("counts a question that retrieves a forbidden document as a leak", async () => {
    const draft = await draftWithBase();
    // The draft's copy of the HR-only document was widened to public.
    await env.CORPUS_DB.prepare("UPDATE chunks SET access_scope = 'public' WHERE generation_id = ? AND document_id = 'base-salary'")
      .bind(draft.generationId)
      .run();
    const batch = await runRetrievalBatch({ db: db(), ai, vectorize, generationId: draft.generationId, fixture, from: 2, to: 3 });
    expect(batch.leaks).toBe(1);
  });

  it("reports lower recall when the draft lost a document", async () => {
    const draft = await draftWithBase();
    await env.CORPUS_DB.prepare("DELETE FROM chunks WHERE generation_id = ? AND document_id = 'base-handbook'").bind(draft.generationId).run();
    const batch = await runRetrievalBatch({ db: db(), ai, vectorize, generationId: draft.generationId, fixture, from: 0, to: 2 });
    expect(aggregateRecall([batch]).liveRecall).toBe(0.5);
  });

  it("runs the guard on the keyword channel alone when no index is bound, and still catches a leak", async () => {
    const draft = await draftWithBase();
    const clean = await runRetrievalBatch({ db: db(), ai, vectorize: null, generationId: draft.generationId, fixture, from: 0, to: 3 });
    expect(clean.run).toBe(3);
    expect(clean.leaks).toBe(0);
    await env.CORPUS_DB.prepare("UPDATE chunks SET access_scope = 'public' WHERE generation_id = ? AND document_id = 'base-salary'")
      .bind(draft.generationId)
      .run();
    const leaky = await runRetrievalBatch({ db: db(), ai, vectorize: null, generationId: draft.generationId, fixture, from: 2, to: 3 });
    expect(leaky.leaks).toBe(1);
  });

  it("fails loudly on a question naming an unknown principal", async () => {
    const draft = await draftWithBase();
    const bad: EvalFixture = { ...fixture, questions: [{ id: "qx", category: "factual", query: "x y", principal: "nobody" }] };
    await expect(
      runRetrievalBatch({ db: db(), ai, vectorize, generationId: draft.generationId, fixture: bad, from: 0, to: 1 }),
    ).rejects.toThrow(/unknown principal/);
  });
});

describe("reconcileWithFinalRecord", () => {
  // Fake step: runs each step once, as a durable step that succeeded would, and
  // records every wait instead of sleeping. No wall clock anywhere.
  function fakeStep() {
    const names: string[] = [];
    const waitedMs: number[] = [];
    return {
      names,
      waitedMs,
      step: {
        do: async (name: string, _config: unknown, fn: () => Promise<unknown>) => {
          names.push(name);
          return fn();
        },
        sleep: async (name: string, duration: string) => {
          names.push(name);
          const seconds = /^(\d+) seconds$/.exec(duration);
          if (!seconds) {
            throw new Error(`unexpected duration ${duration}`);
          }
          waitedMs.push(Number(seconds[1]) * 1000);
        },
      } as never,
    };
  }

  const attempts = (count: number) => Array.from({ length: count }, (_, index) => `reconcile-${index}`);

  it("waits with backoff inside a stated bound", () => {
    const total = RECONCILE_WAITS_S.reduce((sum, seconds) => sum + seconds * 1000, 0);
    expect(total).toBeLessThanOrEqual(RECONCILE_MAX_WAIT_MS);
    // Long enough for the lag seen in #148 (12 tries at 15 s gave up after 3 minutes).
    expect(total).toBeGreaterThan(15 * 60 * 1000);
    // The index catches up within 4 minutes; until then a ready one is noticed within 15 seconds (#379).
    let waited = 0;
    for (const seconds of RECONCILE_WAITS_S) {
      if (waited < 4 * 60) {
        expect(seconds).toBeLessThanOrEqual(15);
      }
      waited += seconds;
    }
    for (let index = 1; index < RECONCILE_WAITS_S.length; index += 1) {
      expect(RECONCILE_WAITS_S[index]).toBeGreaterThanOrEqual(RECONCILE_WAITS_S[index - 1]);
    }
  });

  it("absorbs lag: vectors that appear after N attempts reconcile with no failure recorded", async () => {
    const vectors = fakeVectors();
    const ai = fakeAi();
    const draft = await newDraft();
    const ctx = { db: db(), ai, vectors: vectors.port };
    const doc = deptDoc(`upl-lag-${crypto.randomUUID().slice(0, 8)}`, ["hr"]);
    const written = await writeDocumentChunks(ctx, { generationId: draft.generationId, doc, body: "# L\n\nlagging", documentSourceId: UPLOADS_SOURCE_ID });
    await embedChunkRange(ctx, { generationId: draft.generationId, documentId: doc.documentId, from: 0, to: written.chunkCount, reuseFromGenerationId: null });
    const row = await env.CORPUS_DB.prepare("SELECT vector_id FROM chunks WHERE generation_id = ?").bind(draft.generationId).first<{ vector_id: string }>();
    const stored = vectors.store.get(row!.vector_id)!;
    vectors.drop(row!.vector_id);
    let runs = 0;
    const { step, names, waitedMs } = fakeStep();
    const outcome = await reconcileWithFinalRecord(step, (pending) => {
      runs += 1;
      if (runs === 4) {
        vectors.store.set(row!.vector_id, stored);
      }
      return reconcileDraft({ db: db(), vectors: vectors.port, generationId: draft.generationId, missingIsPending: pending });
    }, "ledger_getbyids");
    expect(runs).toBe(4);
    expect(names.filter((name) => !name.includes("wait"))).toEqual(attempts(4));
    expect(waitedMs).toEqual([5_000, 10_000, 15_000]);
    expect(outcome).toMatchObject({ reconciled: true, status: "complete" });
  });

  it("vectors that never appear end in a recorded failed audit via reconcile-final, after the whole bounded wait", async () => {
    const vectors = fakeVectors();
    const ai = fakeAi();
    const draft = await newDraft();
    const ctx = { db: db(), ai, vectors: vectors.port };
    const doc = deptDoc(`upl-gap-${crypto.randomUUID().slice(0, 8)}`, ["hr"]);
    const written = await writeDocumentChunks(ctx, { generationId: draft.generationId, doc, body: "# G\n\nnever", documentSourceId: UPLOADS_SOURCE_ID });
    await embedChunkRange(ctx, { generationId: draft.generationId, documentId: doc.documentId, from: 0, to: written.chunkCount, reuseFromGenerationId: null });
    const row = await env.CORPUS_DB.prepare("SELECT vector_id FROM chunks WHERE generation_id = ?").bind(draft.generationId).first<{ vector_id: string }>();
    vectors.drop(row!.vector_id);
    const { step, names, waitedMs } = fakeStep();
    const outcome = await reconcileWithFinalRecord(step, (pending) =>
      reconcileDraft({ db: db(), vectors: vectors.port, generationId: draft.generationId, missingIsPending: pending }),
    "ledger_getbyids");
    expect(names.filter((name) => !name.includes("wait"))).toEqual([...attempts(RECONCILE_WAITS_S.length + 1), "reconcile-final"]);
    expect(waitedMs.reduce((sum, ms) => sum + ms, 0)).toBeLessThanOrEqual(RECONCILE_MAX_WAIT_MS);
    expect(outcome).toMatchObject({ reconciled: false, missing: 1 });
    const audit = await env.CORPUS_DB.prepare("SELECT missing_count FROM reconciliation_audits WHERE id = ?").bind(draft.generationId).first<{ missing_count: number }>();
    expect(audit?.missing_count).toBe(1);
    expect(decideChecks({ reconciled: outcome.reconciled, aclLeaks: 0, parityErrors: 0, liveRecall: 1, retrievalAvailable: true, documentsAdded: 1, documentsRemoved: 0 }).errorCode).toBe("RECONCILIATION_FAILED");
  });

  it("an unexpected error in every attempt still yields a failed outcome, never a thrown workflow", async () => {
    const { step, names } = fakeStep();
    const outcome = await reconcileWithFinalRecord(
      step,
      async () => {
        throw new Error("D1 down");
      },
      "keyword_only",
    );
    expect(names.filter((name) => !name.includes("wait"))).toEqual([...attempts(RECONCILE_WAITS_S.length + 1), "reconcile-final"]);
    expect(outcome).toMatchObject({
      reconciled: false,
      mode: "keyword_only",
      expected: null,
      inventoryChecked: false,
      orphanVectors: null,
      orphanVectorsInDraft: null,
    });
  });
});

describe("reader changes in the draft", () => {
  const FINANCE = { accessScope: "department" as const, allowedRoles: [], allowedDepartments: ["finance"] };

  async function copiedDraft(options: { holdCopy?: boolean } = {}) {
    const vectors = fakeVectors();
    const ai = fakeAi();
    const active = await seedActive({ ai, vectors });
    const draft = await newDraft();
    const ctx = { db: db(), ai, vectors: vectors.port };
    await copyBaseDocuments(db(), { draftGenerationId: draft.generationId, baseGenerationId: active.generationId });
    if (options.holdCopy) {
      // The index takes the copy's upserts but hasn't applied them: getByIds can't see them yet.
      vectors.hold();
    }
    for (let after = 0; ; ) {
      const page = await copyBaseChunkPage(ctx, { draftGenerationId: draft.generationId, baseGenerationId: active.generationId, afterId: after });
      if (page.nextAfterId === null) break;
      after = page.nextAfterId;
    }
    return { vectors, ai, ctx, draft, active };
  }

  async function draftVectorGroups(generationId: string, documentId: string, vectors: ReturnType<typeof fakeVectors>) {
    const rows = await env.CORPUS_DB.prepare("SELECT vector_id FROM chunks WHERE generation_id = ? AND document_id = ?")
      .bind(generationId, documentId)
      .all<{ vector_id: string }>();
    return [...new Set(rows.results.map((row) => vectors.store.get(row.vector_id)?.metadata?.acl_group))];
  }

  const mutations = async (generationId: string) =>
    (await env.CORPUS_DB.prepare("SELECT COUNT(*) AS n FROM vector_mutations WHERE generation_id = ?").bind(generationId).first<{ n: number }>())!.n;

  it("a change made before the index shows the copied vectors still gives them the new readers, so the draft reconciles", async () => {
    const { vectors, ai, ctx, draft } = await copiedDraft({ holdCopy: true });
    const embeds = ai.embedded.length;
    await setDocumentReadersInDraft(ctx, { generationId: draft.generationId, documentId: "base-salary", acl: FINANCE });
    vectors.catchUp();
    const group = await aclGroupKey({ ...FINANCE, ownerUserId: "" });
    expect(await draftVectorGroups(draft.generationId, "base-salary", vectors)).toEqual([group]);
    const outcome = await reconcileDraft({ db: db(), vectors: vectors.port, generationId: draft.generationId });
    expect(outcome).toMatchObject({ reconciled: true, missing: 0 });
    // The values came from the live generation's vectors: nothing was embedded.
    expect(ai.embedded.length).toBe(embeds);
  });

  it("re-running checks repairs a draft vector left with its old readers, and writes nothing once they match", async () => {
    const { vectors, ctx, draft } = await copiedDraft();
    // A draft stuck as an earlier build left it: D1 has the new readers, the vectors the old ones.
    const group = await aclGroupKey({ ...FINANCE, ownerUserId: "" });
    await env.CORPUS_DB.prepare("UPDATE chunks SET acl_group = ? WHERE generation_id = ? AND document_id = 'base-salary'")
      .bind(group, draft.generationId)
      .run();
    expect((await reconcileDraft({ db: db(), vectors: vectors.port, generationId: draft.generationId })).reconciled).toBe(false);

    const repaired = await repairDraftVectorReaders(ctx, { generationId: draft.generationId, documentId: "base-salary" });
    expect(repaired.upserted).toBeGreaterThan(0);
    expect(await draftVectorGroups(draft.generationId, "base-salary", vectors)).toEqual([group]);
    expect((await reconcileDraft({ db: db(), vectors: vectors.port, generationId: draft.generationId })).reconciled).toBe(true);

    const before = await mutations(draft.generationId);
    expect(await repairDraftVectorReaders(ctx, { generationId: draft.generationId, documentId: "base-salary" })).toEqual({ upserted: 0 });
    expect(await mutations(draft.generationId)).toBe(before);
  });

  it("waits while no vector values are visible anywhere, instead of writing a partial change", async () => {
    const { vectors, ctx, draft, active } = await copiedDraft({ holdCopy: true });
    // The live vectors are gone too (another embedding space, say): nothing to take values from yet.
    const live = await env.CORPUS_DB.prepare("SELECT vector_id FROM chunks WHERE generation_id = ? AND document_id = 'base-salary'")
      .bind(active.generationId)
      .all<{ vector_id: string }>();
    for (const row of live.results) vectors.drop(row.vector_id);
    await expect(
      setDocumentReadersInDraft(ctx, { generationId: draft.generationId, documentId: "base-salary", acl: FINANCE }),
    ).rejects.toBeInstanceOf(MutationPendingError);
    vectors.catchUp();
    await setDocumentReadersInDraft(ctx, { generationId: draft.generationId, documentId: "base-salary", acl: FINANCE });
    expect((await reconcileDraft({ db: db(), vectors: vectors.port, generationId: draft.generationId })).reconciled).toBe(true);
  });
});

describe("withIndexWait", () => {
  function fakeStep() {
    const names: string[] = [];
    const waitedMs: number[] = [];
    return {
      names,
      waitedMs,
      step: {
        do: async (name: string, _config: unknown, fn: () => Promise<unknown>) => {
          names.push(name);
          return fn();
        },
        sleep: async (name: string, duration: string) => {
          names.push(name);
          waitedMs.push(Number(/^(\d+) seconds$/.exec(duration)![1]) * 1000);
        },
      } as never,
    };
  }

  it("waits with backoff while the index is behind, then applies once", async () => {
    const fake = fakeStep();
    let calls = 0;
    await withIndexWait(fake.step, "apply-change", async () => {
      calls += 1;
      if (calls < 3) throw new MutationPendingError();
      return {};
    });
    expect(calls).toBe(3);
    expect(fake.waitedMs).toEqual([5_000, 10_000]);
  });

  it("gives up inside the bound with a readable index error", async () => {
    const fake = fakeStep();
    const failure = await withIndexWait(fake.step, "apply-change", async () => {
      throw new MutationPendingError();
    }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(UploadFailure);
    expect((failure as UploadFailure).code).toBe("INDEX_UNAVAILABLE");
    expect(fake.waitedMs.reduce((sum, ms) => sum + ms, 0)).toBeLessThanOrEqual(RECONCILE_MAX_WAIT_MS);
  });

  it("looks once when it's given no waits, as in the checks' later rounds", async () => {
    const fake = fakeStep();
    const failure = await withIndexWait(fake.step, "search-probe", async () => {
      throw new MutationPendingError();
    }, []).catch((error: unknown) => error);
    expect((failure as UploadFailure).code).toBe("INDEX_UNAVAILABLE");
    expect(fake.names).toEqual(["search-probe-0"]);
  });

  it("doesn't wait on any other error", async () => {
    const fake = fakeStep();
    await expect(withIndexWait(fake.step, "apply-change", async () => {
      throw new Error("DRAFT_CLOSED");
    })).rejects.toThrow("DRAFT_CLOSED");
    expect(fake.waitedMs).toEqual([]);
  });
});
