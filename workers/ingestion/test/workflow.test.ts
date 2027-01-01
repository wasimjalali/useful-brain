import {
  createExecutionContext,
  createMessageBatch,
  getQueueResult,
  introspectWorkflowInstance,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import worker from "../src";
import { holdForArrival } from "../src/memory";
import { IndexFailure, ModelFailure } from "../../../src/lib/ingest/error-codes";
import { OpenRouterError } from "../../../src/lib/models/openrouter";
import { readersToAcl } from "../../../src/lib/ingest/upload-validation";
import { activeGenerationId, rollbackGeneration } from "../../../src/lib/store/corpus-d1";
import { ensureDraftGeneration } from "../../../src/lib/store/corpus-d1";
import { DRAFT_CHECKS_PER_DAY } from "../../../src/lib/ingest/draft-checks";
import { seedCorpusDocuments } from "../../../src/lib/store/corpus-seed";
import { listLibrary } from "../../../src/lib/store/library-queries";
import { promoteGeneration } from "../../../src/lib/store/corpus-d1";
import { uploadDocumentId } from "../../../src/lib/ingest/upload-validation";
import { claimDiscard, closeDraft, ensureOpenDraft, failDraft } from "../../../src/lib/store/drafts";
import { purgeDiscardedDraft } from "../../../src/lib/ingest/draft-index";
import { requestDocumentChange, requestRecheck, type DocumentChange } from "../../../src/lib/store/draft-actions";
import { originalKeySql } from "../../../src/lib/store/originals";
import { aclGroupKey } from "../../../src/lib/acl/acl-group";
import {
  advanceStage,
  createUploadBatch,
  getUploadFile,
  recordUploadedObject,
} from "../../../src/lib/store/uploads";
import { ACTIVE_DOCUMENTS, buildZip, db, docxBytes, resetPipeline, seedActive, WORKFLOW_TEST_MS } from "./helpers";

vi.setConfig({ testTimeout: WORKFLOW_TEST_MS });

beforeEach(resetPipeline);

type Modify = Parameters<Awaited<ReturnType<typeof introspectWorkflowInstance>>["modify"]>[0];

async function runWorkflow(id: string, modify?: Modify): Promise<unknown> {
  await using instance = await introspectWorkflowInstance(env.INGESTION_WORKFLOW, id);
  if (modify) {
    await instance.modify(modify);
  }
  await env.INGESTION_WORKFLOW.create({ id, params: { jobId: id, idempotencyKey: id } });
  await instance.waitForStatus("complete");
  return instance.getOutput();
}

const enc = (text: string) => new TextEncoder().encode(text);

type Setup = Awaited<ReturnType<typeof setup>>;

async function setup(
  files: Array<{ name: string; bytes: Uint8Array; skipPut?: boolean }>,
  readers: Parameters<typeof readersToAcl>[0] = { kind: "departments", names: ["hr"] },
  seed: () => ReturnType<typeof seedActive> = seedActive,
  dates: Pick<Parameters<typeof createUploadBatch>[1], "dates" | "replacedDates" | "replaces"> = {},
) {
  const active = await seed();
  const { draft } = await ensureOpenDraft(db(), { kind: "upload", createdBy: "admin-test" });
  const batch = await createUploadBatch(db(), {
    generationId: draft.generationId,
    createdBy: "admin-test",
    acl: readersToAcl(readers),
    idempotencyKey: `batch-${crypto.randomUUID()}`,
    files: files.map((file) => ({ name: file.name, size: file.bytes.byteLength })),
    ...dates,
  });
  for (const [index, created] of batch.files.entries()) {
    if (files[index].skipPut) {
      continue;
    }
    const key = `uploads/${draft.generationId}/${batch.batchId}/${created.id}`;
    await env.SOURCES.put(key, files[index].bytes);
    await recordUploadedObject(db(), created.id, key);
  }
  return { active, draft, batch };
}

async function stageOf(fileId: string) {
  return getUploadFile(db(), fileId);
}

async function chunkCount(generationId: string, documentId?: string): Promise<number> {
  const row = documentId
    ? await env.CORPUS_DB.prepare("SELECT COUNT(*) AS n FROM chunks WHERE generation_id = ? AND document_id = ?")
        .bind(generationId, documentId)
        .first<{ n: number }>()
    : await env.CORPUS_DB.prepare("SELECT COUNT(*) AS n FROM chunks WHERE generation_id = ?")
        .bind(generationId)
        .first<{ n: number }>();
  return row?.n ?? 0;
}

async function runDraftThenFiles(s: Setup, modify?: Modify) {
  await runWorkflow(s.draft.generationId, modify);
  for (const file of s.batch.files) {
    if ((await stageOf(file.id))?.r2_key) {
      await runWorkflow(file.id, modify);
    }
  }
}

async function checksOf(generationId: string) {
  return env.CORPUS_DB.prepare("SELECT status, error_code, reconciled FROM draft_checks WHERE generation_id = ?")
    .bind(generationId)
    .first<{ status: string; error_code: string | null; reconciled: number }>();
}

describe("IngestionWorkflow job resolution", () => {
  it("ends without writing anything for an unknown job id", async () => {
    const output = await runWorkflow("no-such-job");
    expect(output).toMatchObject({ outcome: "unknown" });
    const generations = await env.CORPUS_DB.prepare("SELECT COUNT(*) AS n FROM drafts").first<{ n: number }>();
    expect(generations?.n).toBe(0);
  });

  it("does nothing for a file whose draft was discarded", async () => {
    const s = await setup([{ name: "late.md", bytes: enc("# Late\n\nwords") }]);
    await failDraft(db(), s.draft.generationId, "DISCARDED");
    const output = await runWorkflow(s.batch.files[0].id);
    expect(output).toMatchObject({ outcome: "closed" });
    expect(await chunkCount(s.draft.generationId)).toBe(0);
    expect((await stageOf(s.batch.files[0].id))?.stage).toBe("parsing");
  });
});

describe("upload pipeline", () => {
  it("copies the active generation into the draft, indexes the upload and reconciles keyword-only and stops at the missing retrieval model", async () => {
    const s = await setup([
      { name: "Leave Policy.md", bytes: enc("# Leave Policy\n\n## Parental leave\n\nSixteen weeks of paid leave for new parents.") },
    ]);
    const activeBefore = await activeGenerationId(db());
    const activeChunks = await chunkCount(s.active.generationId);

    await runDraftThenFiles(s);

    const file = await stageOf(s.batch.files[0].id);
    expect(file?.stage).toBe("ready");
    expect(file?.chunks_total).toBeGreaterThan(0);
    expect(file?.chunks_embedded).toBe(file?.chunks_total);

    // The draft holds the base copy plus the new document.
    const draftChunks = await chunkCount(s.draft.generationId);
    expect(draftChunks).toBe(activeChunks + (file?.chunks_total ?? 0));
    const catalog = await env.CORPUS_DB.prepare(
      "SELECT title, access_scope, allowed_departments FROM document_catalog WHERE generation_id = ? AND document_id = ?",
    )
      .bind(s.draft.generationId, file!.document_id)
      .first<{ title: string; access_scope: string; allowed_departments: string }>();
    expect(catalog).toEqual({ title: "Leave Policy", access_scope: "department", allowed_departments: '["hr"]' });

    // The Library reads the draft through its ACL'd catalog query: an upload given no dates carries none,
    // and the seeded document copied from the base keeps its own.
    const library = await listLibrary(db(), s.draft.generationId, { userId: "u-hr", roles: [], departments: ["hr"] });
    expect(library.find((doc) => doc.id === file!.document_id)).toMatchObject({ effectiveDate: null, reviewBy: null });
    expect(library.find((doc) => doc.id === "base-handbook")).toMatchObject({ effectiveDate: "2026-02-01", reviewBy: "2027-02-01" });

    // Nothing leaked into the live generation, and the pointer did not move.
    expect(await activeGenerationId(db())).toBe(activeBefore);
    expect(await chunkCount(s.active.generationId)).toBe(activeChunks);
    const liveCopy = await env.CORPUS_DB.prepare(
      "SELECT COUNT(*) AS n FROM document_catalog WHERE generation_id = ? AND document_id = ?",
    )
      .bind(s.active.generationId, file!.document_id)
      .first<{ n: number }>();
    expect(liveCopy?.n).toBe(0);

    // No Vectorize or AI is bound: reconcile passes as keyword-only, the retrieval guard cannot run, so the check fails closed.
    const checks = await env.CORPUS_DB.prepare(
      "SELECT status, reconciled, reconcile_mode, error_code, acl_leaks FROM draft_checks WHERE generation_id = ?",
    )
      .bind(s.draft.generationId)
      .first<Record<string, unknown>>();
    expect(checks).toMatchObject({
      status: "failed",
      reconciled: 1,
      reconcile_mode: "keyword_only",
      error_code: "RETRIEVAL_UNAVAILABLE",
      acl_leaks: 0,
    });
    const generation = await env.CORPUS_DB.prepare("SELECT state FROM corpus_generations WHERE id = ?")
      .bind(s.draft.generationId)
      .first<{ state: string }>();
    expect(generation?.state).toBe("reconciling");
  });

  it("records a bad file as failed with a closed code and keeps the good one", async () => {
    const bomb = await buildZip([{ name: "word/document.xml", data: new Uint8Array(30 * 1024 * 1024) }]);
    const s = await setup([
      { name: "bomb.docx", bytes: bomb },
      { name: "empty.md", bytes: enc("   ") },
      { name: "fine.md", bytes: enc("# Fine\n\nThis one is fine.") },
    ]);
    await runDraftThenFiles(s);
    const [bombRow, emptyRow, fineRow] = await Promise.all(s.batch.files.map((file) => stageOf(file.id)));
    expect(bombRow).toMatchObject({ stage: "failed", error_code: "ARCHIVE_TOO_LARGE" });
    expect(emptyRow).toMatchObject({ stage: "failed", error_code: "EMPTY_FILE" });
    expect(fineRow?.stage).toBe("ready");
    // A failed file never makes the draft fail: the good document is still in it.
    expect(await chunkCount(s.draft.generationId, fineRow!.document_id)).toBeGreaterThan(0);
    expect(await chunkCount(s.draft.generationId, bombRow!.document_id)).toBe(0);
  });

  it("fails a file that holds nothing but headings, which search could never find", async () => {
    const s = await setup([{ name: "signs.md", bytes: enc("# NO ENTRY\n\n# Emergency number 555-0134\n") }]);
    await runDraftThenFiles(s);
    const row = await stageOf(s.batch.files[0].id);
    expect(row).toMatchObject({ stage: "failed", error_code: "NO_TEXT" });
    const catalog = await env.CORPUS_DB.prepare("SELECT title FROM document_catalog WHERE generation_id = ? AND document_id = ?").bind(s.draft.generationId, row!.document_id).first();
    expect(catalog).toBeNull();
  });

  it("processes a docx with headings", async () => {
    const bytes = await docxBytes([{ heading: 1, text: "Expense Policy" }, "Submit receipts within thirty days."]);
    const s = await setup([{ name: "expenses.docx", bytes }], { kind: "everyone" });
    await runDraftThenFiles(s);
    const row = await stageOf(s.batch.files[0].id);
    expect(row?.stage).toBe("ready");
    const catalog = await env.CORPUS_DB.prepare(
      "SELECT title, access_scope FROM document_catalog WHERE generation_id = ? AND document_id = ?",
    )
      .bind(s.draft.generationId, row!.document_id)
      .first<{ title: string; access_scope: string }>();
    expect(catalog).toEqual({ title: "Expense Policy", access_scope: "public" });
  });

  it("isn't read while a chat's file is in memory", async () => {
    const s = await setup([{ name: "Leave Policy.md", bytes: enc("# Leave Policy\n\nSixteen weeks of paid leave.") }]);
    const leave = await holdForArrival(1, { waitMs: 0, holdMs: 60_000 });
    const run = runDraftThenFiles(s);
    await scheduler.wait(1_000);
    expect((await stageOf(s.batch.files[0].id))?.stage).toBe("parsing");
    leave!();
    await run;
    expect((await stageOf(s.batch.files[0].id))?.stage).toBe("ready");
  });

  it("lets a chat's file in while it waits to ask a busy model again", async () => {
    const settings = env as unknown as Record<string, unknown>;
    let asked = false;
    settings.MODELS = {
      run: async () => {
        asked = true;
        // Only this once: what follows, the draft's checks too, does without a model.
        delete settings.MODELS;
        throw new OpenRouterError("rate_limited", 429, 2);
      },
    };
    try {
      const s = await setup([{ name: "scan.png", bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) }]);
      await runWorkflow(s.draft.generationId);
      const run = runWorkflow(s.batch.files[0].id, (m) => m.disableRetryDelays());
      while (!asked) await scheduler.wait(50);
      const leave = await holdForArrival(1, { waitMs: 1_000, holdMs: 60_000 });
      leave?.();
      expect(leave).not.toBeNull();
      await run;
    } finally {
      delete settings.MODELS;
    }
  });

  it("a missing R2 object fails the file instead of hanging it", async () => {
    const s = await setup([{ name: "ghost.md", bytes: enc("# G\n\nx") }]);
    await env.SOURCES.delete(`uploads/${s.draft.generationId}/${s.batch.batchId}/${s.batch.files[0].id}`);
    await runDraftThenFiles(s);
    expect(await stageOf(s.batch.files[0].id)).toMatchObject({ stage: "failed", error_code: "INTERNAL" });
  });

  it("a duplicate queue delivery of the same file job does not duplicate chunks", async () => {
    const s = await setup([{ name: "dup.md", bytes: enc("# Dup\n\nDuplicate delivery words.") }]);
    await runWorkflow(s.draft.generationId);
    const fileId = s.batch.files[0].id;
    const deliver = async (messageId: string, attempts: number) => {
      const batch = createMessageBatch("useful-brain-ingest-development", [
        { id: messageId, timestamp: new Date(), attempts, body: { jobId: fileId, idempotencyKey: `q-${fileId}` } },
      ]);
      const ctx = createExecutionContext();
      await worker.queue(batch, env, ctx);
      return getQueueResult(batch, ctx);
    };
    await using instance = await introspectWorkflowInstance(env.INGESTION_WORKFLOW, `q-${fileId}`);
    expect((await deliver("dup-1", 1)).explicitAcks).toEqual(["dup-1"]);
    await instance.waitForStatus("complete");
    const first = await chunkCount(s.draft.generationId);
    const second = await deliver("dup-2", 2);
    expect(second.explicitAcks).toEqual(["dup-2"]);
    expect(second.retryMessages).toEqual([]);
    expect(await chunkCount(s.draft.generationId)).toBe(first);
    expect(await getUploadFile(db(), fileId)).toMatchObject({ stage: "ready" });
  });

  it("a file already finished is a no-op for a fresh instance of the same job", async () => {
    const s = await setup([{ name: "again.md", bytes: enc("# Again\n\nSame file twice.") }]);
    await runDraftThenFiles(s);
    const before = await chunkCount(s.draft.generationId);
    // Different instance id, same file: the check step sees it is terminal.
    await using instance = await introspectWorkflowInstance(env.INGESTION_WORKFLOW, "replay-instance");
    await env.INGESTION_WORKFLOW.create({
      id: "replay-instance",
      params: { jobId: s.batch.files[0].id, idempotencyKey: "replay-instance" },
    });
    await instance.waitForStatus("complete");
    expect(await chunkCount(s.draft.generationId)).toBe(before);
  });
});

describe("failed build leaves the active generation unchanged", () => {
  it("a draft that fails keeps the pointer, state and rows of the live generation", async () => {
    const s = await setup([{ name: "doomed.md", bytes: enc("# Doomed\n\nwords words words") }]);
    await runDraftThenFiles(s);
    const pointer = await activeGenerationId(db());
    const liveBefore = await chunkCount(s.active.generationId);
    await failDraft(db(), s.draft.generationId, "TEST_FAILURE");
    expect(await activeGenerationId(db())).toBe(pointer);
    expect(await chunkCount(s.active.generationId)).toBe(liveBefore);
    const states = await env.CORPUS_DB.prepare("SELECT id, state FROM corpus_generations WHERE id IN (?, ?)")
      .bind(s.active.generationId, s.draft.generationId)
      .all<{ id: string; state: string }>();
    expect(Object.fromEntries(states.results.map((row) => [row.id, row.state]))).toEqual({
      [s.active.generationId]: "active",
      [s.draft.generationId]: "failed",
    });
  });
});

describe("stage progress", () => {
  it("only moves forward and ignores replays and stale writers", async () => {
    const s = await setup([{ name: "stages.md", bytes: enc("# S\n\nx") }]);
    const id = s.batch.files[0].id;
    expect(await advanceStage(db(), id, "chunking")).toBe(true);
    expect(await advanceStage(db(), id, "parsing")).toBe(false);
    expect(await advanceStage(db(), id, "chunking")).toBe(false);
    expect(await advanceStage(db(), id, "embedding")).toBe(true);
    expect(await advanceStage(db(), id, "chunking")).toBe(false);
    expect((await stageOf(id))?.stage).toBe("embedding");
  });
});

describe("reindex draft", () => {
  it("re-chunks every base document into a draft and leaves the live generation alone", async () => {
    const active = await seedActive();
    const { draft } = await ensureOpenDraft(db(), { kind: "reindex", createdBy: "admin-test" });
    const output = await runWorkflow(draft.generationId);
    expect(output).toMatchObject({ outcome: "draft" });
    const counts = await env.CORPUS_DB.prepare(
      "SELECT generation_id, COUNT(DISTINCT document_id) AS docs FROM chunks WHERE generation_id IN (?, ?) GROUP BY generation_id",
    )
      .bind(active.generationId, draft.generationId)
      .all<{ generation_id: string; docs: number }>();
    expect(Object.fromEntries(counts.results.map((row) => [row.generation_id, row.docs]))).toEqual({
      [active.generationId]: ACTIVE_DOCUMENTS.length,
      [draft.generationId]: ACTIVE_DOCUMENTS.length,
    });
    expect(await activeGenerationId(db())).toBe(active.generationId);
    const checks = await env.CORPUS_DB.prepare("SELECT status, error_code FROM draft_checks WHERE generation_id = ?")
      .bind(draft.generationId)
      .first<{ status: string; error_code: string }>();
    expect(checks).toEqual({ status: "failed", error_code: "RETRIEVAL_UNAVAILABLE" });
  });
});

describe("reindex of text read from a picture", () => {
  it("writes its bare rows as a table, and leaves a table and typed documents as they are", async () => {
    const rows = "Closures\nDate | Office\n2027-01-01 | Denver\n2027-01-18 | Dublin";
    const table = "Closures\n\n| Date | Office |\n|---|---|\n| 2027-01-01 | Denver |\n| 2027-01-18 | Dublin |";
    const file = (documentId: string, name: string, body: string) => ({
      ...ACTIVE_DOCUMENTS[0],
      documentId,
      sourcePath: `brightwell/hr/${name}`,
      body,
    });
    const seeded = await seedCorpusDocuments({
      db: db(),
      documents: [file("base-closures", "closures.png", rows), file("base-done", "done.jpg", table), file("base-notes", "notes.md", rows)],
    });
    await promoteGeneration(db(), seeded.generationId);
    const { draft } = await ensureOpenDraft(db(), { kind: "reindex", createdBy: "admin-test" });
    await runWorkflow(draft.generationId);
    const bodies = await env.CORPUS_DB.prepare("SELECT document_id, body FROM document_bodies WHERE generation_id = ?")
      .bind(draft.generationId)
      .all<{ document_id: string; body: string }>();
    expect(Object.fromEntries(bodies.results.map((row) => [row.document_id, row.body]))).toEqual({
      "base-closures": table,
      "base-done": table,
      "base-notes": rows,
    });
    const chunk = await env.CORPUS_DB.prepare(
      "SELECT content, start_offset, end_offset FROM chunks WHERE generation_id = ? AND document_id = 'base-closures'",
    )
      .bind(draft.generationId)
      .first<{ content: string; start_offset: number; end_offset: number }>();
    expect(table.slice(chunk!.start_offset, chunk!.end_offset)).toBe(chunk!.content);
  });
});

describe("draft that waits for the daily check budget", () => {
  it("keeps its owner waiting and runs the checks in the next window instead of staying paused", async () => {
    const now = Date.now();
    for (let index = 0; index < DRAFT_CHECKS_PER_DAY; index += 1) {
      const id = `g-spent-${crypto.randomUUID().slice(0, 8)}`;
      await ensureDraftGeneration(db(), id);
      await env.CORPUS_DB.prepare("INSERT INTO draft_checks (generation_id, status, started_at) VALUES (?, 'passed', ?)")
        .bind(id, now)
        .run();
    }
    try {
      const s = await setup([{ name: "late.md", bytes: enc("# Late\n\nChecks wait for tomorrow.") }]);
      await runDraftThenFiles(s, async (m) => {
        await m.disableSleeps();
      });
      // Not left as "paused": the owner woke up in the next window and ran the checks.
      const checks = await checksOf(s.draft.generationId);
      expect(checks).toMatchObject({ status: "failed", error_code: "RETRIEVAL_UNAVAILABLE", reconciled: 1 });
    } finally {
      await env.CORPUS_DB.prepare("DELETE FROM draft_checks WHERE generation_id LIKE 'g-spent-%'").run();
    }
  });
});

describe("files that never arrived", () => {
  it("expires them after the delivery window so the draft can finish", async () => {
    const s = await setup([
      { name: "arrived.md", bytes: enc("# Arrived\n\nThis one made it.") },
      { name: "never.md", bytes: enc("unused"), skipPut: true },
    ]);
    await runDraftThenFiles(s);
    // The delivered file is ready but the draft is held back by the file that never came.
    expect((await stageOf(s.batch.files[0].id))?.stage).toBe("ready");
    expect(await checksOf(s.draft.generationId)).toBeNull();
    // The batch's expiry job fires once the delivery window is over.
    const output = await runWorkflow(s.batch.batchId, async (m) => {
      await m.disableSleeps();
    });
    expect(output).toMatchObject({ outcome: "sweep" });
    expect(await stageOf(s.batch.files[1].id)).toMatchObject({ stage: "failed", error_code: "NOT_RECEIVED" });
    expect((await stageOf(s.batch.files[0].id))?.stage).toBe("ready");
    expect(await checksOf(s.draft.generationId)).toMatchObject({ status: "failed", error_code: "RETRIEVAL_UNAVAILABLE" });
    const generation = await env.CORPUS_DB.prepare("SELECT state FROM corpus_generations WHERE id = ?")
      .bind(s.draft.generationId)
      .first<{ state: string }>();
    expect(generation?.state).toBe("reconciling");
  });

  it("does nothing for a batch whose draft was discarded", async () => {
    const s = await setup([{ name: "gone.md", bytes: enc("unused"), skipPut: true }]);
    await failDraft(db(), s.draft.generationId, "DISCARDED");
    const output = await runWorkflow(s.batch.batchId, async (m) => {
      await m.disableSleeps();
    });
    expect(output).toMatchObject({ outcome: "closed" });
    expect((await stageOf(s.batch.files[0].id))?.stage).toBe("parsing");
  });
});

describe("why a file failed", () => {
  /** The code a file ends with, and what the log says. Without a step, reading the file is what fails. */
  const failedAt = async (step: string | null, error: Error | null, prepare: (s: Setup) => Promise<unknown> = async () => {}) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    let storage: { mockRestore(): void } | undefined;
    try {
      const s = await setup([{ name: "notes.md", bytes: enc("# Notes\n\nKept short.") }]);
      await runWorkflow(s.draft.generationId);
      await prepare(s);
      if (step === null && error) storage = vi.spyOn(Object.getPrototypeOf(env.SOURCES) as R2Bucket, "get").mockRejectedValue(error);
      await runWorkflow(s.batch.files[0].id, async (m) => {
        await m.disableRetryDelays();
        if (step !== null) await m.mockStepError({ name: step }, error!);
      });
      return { code: (await stageOf(s.batch.files[0].id))?.error_code, logged: log.mock.calls.map((line) => line.join(" ")).join("\n") };
    } finally {
      storage?.mockRestore();
      log.mockRestore();
    }
  };

  it.each([
    ["reading", null, new Error("3040: capacity exceeded"), "READ_FAILED", "READ_FAILED: Error 3040"],
    ["storing what was read", "index-document", new Error("D1_ERROR: storage reset"), "INTERNAL", "Error D1_ERROR"],
    ["embedding, in the index", "embed-0", new IndexFailure(new Error("VECTOR_UPSERT_ERROR (code = 40041): slow down")), "INDEX_UNAVAILABLE", "VECTOR_UPSERT_ERROR 40041"],
    ["reading, when no model answers", null, new OpenRouterError("credits_used_up", 402), "MODELS_UNAVAILABLE", "openrouter credits_used_up (HTTP 402)"],
    ["embedding, when no model answers", "embed-0", new OpenRouterError("key_refused", 401), "MODELS_UNAVAILABLE", "openrouter key_refused (HTTP 401)"],
    ...[500, 502, 504, 529].flatMap((status): Array<[string, string | null, Error, string, string]> => {
      const error = new OpenRouterError(status === 504 ? "timeout" : "last_call_failed", status);
      return [
        [`reading, when the model's host answers ${status}`, null, error, "MODELS_UNAVAILABLE", `(HTTP ${status})`],
        [`embedding, when the model's host answers ${status}`, "embed-0", error, "MODELS_UNAVAILABLE", `(HTTP ${status})`],
      ];
    }),
    ["embedding, by a model's broken reply", "embed-0", new ModelFailure(new OpenRouterError("last_call_failed", null)), "MODELS_UNAVAILABLE", "openrouter last_call_failed"],
    ["reading, by a model's broken reply", null, new OpenRouterError("last_call_failed", null), "READ_FAILED", "openrouter last_call_failed"],
    ["embedding, outside the index", "embed-0", new TypeError("the model stopped"), "INTERNAL", "TypeError"],
  ])("a failure in %s has its own code, and the log says which error it was", async (_, step, error, code, logged) => {
    const failed = await failedAt(step, error);
    expect(failed.code).toBe(code);
    expect(failed.logged).toContain(logged);
  });

  it("logs why when the stored file is gone", async () => {
    const failed = await failedAt(null, null, async (s) => env.SOURCES.delete(`uploads/${s.draft.generationId}/${s.batch.batchId}/${s.batch.files[0].id}`));
    expect(failed).toMatchObject({ code: "INTERNAL", logged: expect.stringContaining("INTERNAL: the stored original is missing") });
  });

  it.each([null, "index-document"])("logs no text from the file, quoted or not (step: %s)", async (step) => {
    for (const text of [`Unexpected token 'S', "Salary: 5"... is not valid JSON`, "cannot read Salary: 52000\n    at Salary (52000:1:1)"]) {
      const { logged } = await failedAt(step, new SyntaxError(text));
      expect(logged).toContain("SyntaxError");
      expect(logged).not.toMatch(/Salary|52000/);
    }
  });
});

describe("a file that fails after indexing began", () => {
  const failEmbedding: Modify = async (m) => {
    await m.disableRetryDelays();
    await m.mockStepError({ name: "embed-0" }, new IndexFailure(new Error("index unavailable")));
  };

  it("removes its content from the draft so it cannot be promoted", async () => {
    const s = await setup([
      { name: "keeps.md", bytes: enc("# Keeps\n\nThis file indexes normally.") },
      { name: "breaks.md", bytes: enc("# Breaks\n\nThis file fails during embedding.") },
    ]);
    await runWorkflow(s.draft.generationId);
    await runWorkflow(s.batch.files[0].id);
    const breaking = await stageOf(s.batch.files[1].id);
    await runWorkflow(s.batch.files[1].id, failEmbedding);
    const failed = await stageOf(s.batch.files[1].id);
    expect(failed).toMatchObject({ stage: "failed", error_code: "INDEX_UNAVAILABLE" });
    // Nothing of the failed file is left in the draft.
    for (const table of ["chunks", "document_catalog", "document_bodies", "document_versions"]) {
      const row = await env.CORPUS_DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE generation_id = ? AND document_id = ?`)
        .bind(s.draft.generationId, breaking!.document_id)
        .first<{ n: number }>();
      expect(row?.n, table).toBe(0);
    }
    // The other upload is intact and the live generation untouched.
    expect(await chunkCount(s.draft.generationId, (await stageOf(s.batch.files[0].id))!.document_id)).toBeGreaterThan(0);
    expect(await chunkCount(s.active.generationId)).toBeGreaterThan(0);
  });

  it("puts the previous version back when the failed upload replaced an existing document", async () => {
    const documentId = await uploadDocumentId("Handbook.md");
    const seedReplaceable = async () => {
      const result = await seedCorpusDocuments({
        db: db(),
        documents: [
          {
            documentId,
            title: "Handbook",
            sourceName: "Handbook.md",
            sourcePath: "uploads/Handbook.md",
            accessScope: "public",
            allowedRoles: [],
            allowedDepartments: [],
            body: "# Handbook\n\nOriginal handbook wording about leave.",
          },
        ],
      });
      await promoteGeneration(db(), result.generationId);
      return result;
    };
    const s = await setup(
      [{ name: "Handbook.md", bytes: enc("# Handbook\n\nREPLACEMENT wording that never finishes.") }],
      { kind: "everyone" },
      seedReplaceable,
    );
    await runWorkflow(s.draft.generationId);
    await runWorkflow(s.batch.files[0].id, failEmbedding);
    expect(await stageOf(s.batch.files[0].id)).toMatchObject({ stage: "failed" });
    const chunks = await env.CORPUS_DB.prepare("SELECT content FROM chunks WHERE generation_id = ? AND document_id = ?")
      .bind(s.draft.generationId, documentId)
      .all<{ content: string }>();
    expect(chunks.results.length).toBeGreaterThan(0);
    expect(chunks.results.map((row) => row.content).join(" ")).toContain("Original handbook wording");
    expect(chunks.results.map((row) => row.content).join(" ")).not.toContain("REPLACEMENT");
    const catalog = await env.CORPUS_DB.prepare("SELECT title FROM document_catalog WHERE generation_id = ? AND document_id = ?")
      .bind(s.draft.generationId, documentId)
      .first<{ title: string }>();
    expect(catalog).toEqual({ title: "Handbook" });
  });
});

describe("a corrected file for one document", () => {
  const read = (generationId: string) =>
    env.CORPUS_DB.prepare(
      `SELECT k.title, k.department, k.file_name, k.access_scope, k.allowed_departments, k.effective_date, k.review_by,
              b.body, d.path, d.source_id
       FROM document_catalog k JOIN documents d ON d.id = k.document_id
       JOIN document_bodies b ON b.generation_id = k.generation_id AND b.document_id = k.document_id
       WHERE k.generation_id = ? AND k.document_id = 'base-handbook'`,
    )
      .bind(generationId)
      .first<Record<string, unknown>>();

  async function replaceHandbook(modify?: Modify, seed: typeof seedActive = seedActive) {
    const s = await setup(
      [{ name: "Handbook fixed.md", bytes: enc("# Another heading\n\nCore hours are nine to three.") }],
      { kind: "everyone" },
      seed,
      { replaces: "base-handbook", replacedDates: "keep" },
    );
    await runWorkflow(s.draft.generationId);
    await runWorkflow(s.batch.files[0].id, modify);
    return s;
  }

  it("becomes the document's new version: new text, everything else as it was", async () => {
    const s = await replaceHandbook();
    expect(await stageOf(s.batch.files[0].id)).toMatchObject({ stage: "ready", document_id: "base-handbook" });
    const before = await read(s.active.generationId);
    const after = await read(s.draft.generationId);
    expect(after).toEqual({ ...before, body: expect.stringContaining("nine to three") });
    expect(before!.body).not.toContain("nine to three");
    const catalog = (generationId: string) =>
      env.CORPUS_DB.prepare("SELECT COUNT(*) AS n FROM document_catalog WHERE generation_id = ?").bind(generationId).first();
    expect(await catalog(s.draft.generationId)).toEqual(await catalog(s.active.generationId));
    const file = await env.CORPUS_DB.prepare("SELECT r2_key FROM document_versions WHERE generation_id = ? AND document_id = 'base-handbook'")
      .bind(s.draft.generationId)
      .first<{ r2_key: string }>();
    expect(file?.r2_key).toBe((await stageOf(s.batch.files[0].id))!.r2_key);
  });

  it("cuts a once synced document loose from its original: no link to it, and no bytes or version a later sync would take for its own", async () => {
    const seedSynced = async () => {
      const active = await seedActive();
      await env.CORPUS_DB.prepare(
        `UPDATE document_catalog SET metadata = json_set(metadata, '$.source_path', 'file-1', '$.source_sha', 'v1', '$.content_sha', 'b1', '$.source_url', 'https://drive.google.com/open?id=file-1')
         WHERE generation_id = ? AND document_id = 'base-handbook'`,
      ).bind(active.generationId).run();
      return active;
    };
    const s = await replaceHandbook(undefined, seedSynced);
    const row = await env.CORPUS_DB.prepare("SELECT metadata FROM document_catalog WHERE generation_id = ? AND document_id = 'base-handbook'")
      .bind(s.draft.generationId)
      .first<{ metadata: string }>();
    const metadata = JSON.parse(row!.metadata) as Record<string, unknown>;
    expect(metadata).toMatchObject({ source_path: "file-1", source_sha: "" });
    expect(metadata).not.toHaveProperty("source_url");
    expect(metadata).not.toHaveProperty("content_sha");
  });

  it("puts the live version back in the draft when the file can't be added", async () => {
    const s = await replaceHandbook(async (m) => {
      await m.disableRetryDelays();
      await m.mockStepError({ name: "embed-0" }, new IndexFailure(new Error("index unavailable")));
    });
    expect(await stageOf(s.batch.files[0].id)).toMatchObject({ stage: "failed" });
    expect(await read(s.draft.generationId)).toEqual(await read(s.active.generationId));
    expect(await chunkCount(s.draft.generationId, "base-handbook")).toBe(await chunkCount(s.active.generationId, "base-handbook"));
  });
});

describe("admin changes through the draft", () => {
  const by = { adminPrincipalId: "admin-test", requestId: "req-test" };

  async function requestChange(documentId: string, change: DocumentChange) {
    const { draft } = await ensureOpenDraft(db(), { kind: "upload", createdBy: "admin-test" });
    const outcome = await requestDocumentChange(db(), { generationId: draft.generationId, documentId, change, by });
    if (outcome.status === "refused") {
      throw new Error(`refused: ${outcome.reason}`);
    }
    return { draft, actionId: outcome.actionId };
  }

  async function actionOf(id: string) {
    return env.CORPUS_DB.prepare("SELECT status, error_code FROM draft_actions WHERE id = ?").bind(id).first();
  }

  it("removes a document from the draft only, after the base copy, and the checks see it as a change", async () => {
    const active = await seedActive();
    const liveChunks = await chunkCount(active.generationId, "base-salary");
    const { draft, actionId } = await requestChange("base-salary", { kind: "remove" });
    await runWorkflow(draft.generationId);
    // The draft can't finish while the change waits.
    expect(await checksOf(draft.generationId)).toBeNull();
    expect(await chunkCount(draft.generationId, "base-salary")).toBeGreaterThan(0);

    await runWorkflow(actionId);
    expect(await actionOf(actionId)).toEqual({ status: "done", error_code: null });
    expect(await chunkCount(draft.generationId, "base-salary")).toBe(0);
    expect(await chunkCount(draft.generationId, "base-handbook")).toBeGreaterThan(0);
    const inDraft = await env.CORPUS_DB.prepare("SELECT COUNT(*) AS n FROM document_catalog WHERE generation_id = ? AND document_id = 'base-salary'")
      .bind(draft.generationId)
      .first<{ n: number }>();
    expect(inDraft?.n).toBe(0);
    // The live generation is whole and still live.
    expect(await activeGenerationId(db())).toBe(active.generationId);
    expect(await chunkCount(active.generationId, "base-salary")).toBe(liveChunks);
    // Keyword-only: reconciled, then the retrieval guard can't run. A removal is a change, so never NOTHING_ADDED.
    expect(await checksOf(draft.generationId)).toMatchObject({ status: "failed", error_code: "RETRIEVAL_UNAVAILABLE", reconciled: 1 });

    // A fresh instance of the same job, once it's done, changes nothing.
    const draftChunks = await chunkCount(draft.generationId);
    await using instance = await introspectWorkflowInstance(env.INGESTION_WORKFLOW, "replay-change");
    await env.INGESTION_WORKFLOW.create({ id: "replay-change", params: { jobId: actionId, idempotencyKey: "replay-change" } });
    await instance.waitForStatus("complete");
    expect(await instance.getOutput()).toMatchObject({ outcome: "closed" });
    expect(await chunkCount(draft.generationId)).toBe(draftChunks);
  });

  it("gives a document new readers in the draft's chunks and catalog, leaves the live ones, and the ACL check passes", async () => {
    const active = await seedActive();
    const { draft, actionId } = await requestChange("base-salary", {
      kind: "readers",
      acl: { accessScope: "role", allowedRoles: ["finance_manager"], allowedDepartments: [] },
    });
    await runWorkflow(draft.generationId);
    await runWorkflow(actionId);
    expect(await actionOf(actionId)).toEqual({ status: "done", error_code: null });
    const group = await aclGroupKey({ accessScope: "role", allowedRoles: ["finance_manager"], allowedDepartments: [], ownerUserId: "" });
    const draftChunks = await env.CORPUS_DB.prepare(
      "SELECT DISTINCT access_scope, allowed_roles, allowed_departments, acl_group FROM chunks WHERE generation_id = ? AND document_id = 'base-salary'",
    )
      .bind(draft.generationId)
      .all();
    expect(draftChunks.results).toEqual([{ access_scope: "role", allowed_roles: '["finance_manager"]', allowed_departments: "[]", acl_group: group }]);
    const catalog = await env.CORPUS_DB.prepare("SELECT access_scope, allowed_roles FROM document_catalog WHERE generation_id = ? AND document_id = 'base-salary'")
      .bind(draft.generationId)
      .first();
    expect(catalog).toEqual({ access_scope: "role", allowed_roles: '["finance_manager"]' });
    const live = await env.CORPUS_DB.prepare("SELECT DISTINCT access_scope, allowed_departments FROM chunks WHERE generation_id = ? AND document_id = 'base-salary'")
      .bind(active.generationId)
      .all();
    expect(live.results).toEqual([{ access_scope: "department", allowed_departments: '["hr"]' }]);
    expect(await checksOf(draft.generationId)).toMatchObject({ error_code: "RETRIEVAL_UNAVAILABLE", reconciled: 1 });
    const leaks = await env.CORPUS_DB.prepare("SELECT acl_leaks FROM draft_checks WHERE generation_id = ?").bind(draft.generationId).first<{ acl_leaks: number }>();
    expect(leaks?.acl_leaks).toBe(0);
  });

  it("a reader change that leaves a chunk with its old readers is a leak, and the draft can't become promotable", async () => {
    await seedActive();
    const { draft, actionId } = await requestChange("base-salary", {
      kind: "readers",
      acl: { accessScope: "public", allowedRoles: [], allowedDepartments: [] },
    });
    await runWorkflow(draft.generationId);
    // Simulate a partial rewrite: the first chunk keeps its old ACL.
    await env.CORPUS_DB.prepare(
      `CREATE TRIGGER keep_old_readers BEFORE UPDATE OF acl_group ON chunks
       WHEN OLD.generation_id = '${draft.generationId}' AND OLD.chunk_index = 0
       BEGIN SELECT RAISE(IGNORE); END`,
    ).run();
    try {
      await runWorkflow(actionId);
    } finally {
      await env.CORPUS_DB.prepare("DROP TRIGGER keep_old_readers").run();
    }
    const checks = await env.CORPUS_DB.prepare("SELECT status, error_code, acl_leaks FROM draft_checks WHERE generation_id = ?")
      .bind(draft.generationId)
      .first<{ status: string; error_code: string; acl_leaks: number }>();
    expect(checks).toMatchObject({ status: "failed", error_code: "ACL_LEAK" });
    expect(checks!.acl_leaks).toBeGreaterThan(0);
    const generation = await env.CORPUS_DB.prepare("SELECT state FROM corpus_generations WHERE id = ?").bind(draft.generationId).first<{ state: string }>();
    expect(generation?.state).toBe("reconciling");
  });

  it("a change to a draft whose checks finished runs them again over the whole draft", async () => {
    const active = await seedActive();
    const { draft, actionId } = await requestChange("base-salary", { kind: "remove" });
    await runWorkflow(draft.generationId);
    await runWorkflow(actionId);
    expect(await checksOf(draft.generationId)).toMatchObject({ reconciled: 1 });
    const again = await requestChange("base-handbook", {
      kind: "readers",
      acl: { accessScope: "department", allowedRoles: [], allowedDepartments: ["hr"] },
    });
    expect(again.draft.generationId).toBe(draft.generationId);
    expect(await checksOf(draft.generationId)).toBeNull();
    await runWorkflow(again.actionId);
    expect(await actionOf(again.actionId)).toEqual({ status: "done", error_code: null });
    expect(await checksOf(draft.generationId)).toMatchObject({ error_code: "RETRIEVAL_UNAVAILABLE", reconciled: 1 });
    // Both changes are in it, and nothing went live.
    expect(await chunkCount(draft.generationId, "base-salary")).toBe(0);
    expect(await activeGenerationId(db())).toBe(active.generationId);
  });

  it("a change whose draft was discarded does nothing", async () => {
    const active = await seedActive();
    const { draft, actionId } = await requestChange("base-salary", { kind: "remove" });
    await runWorkflow(draft.generationId);
    await failDraft(db(), draft.generationId, "DISCARDED");
    const output = await runWorkflow(actionId);
    expect(output).toMatchObject({ outcome: "closed" });
    expect(await chunkCount(active.generationId, "base-salary")).toBeGreaterThan(0);
  });

  it("re-running the checks reconciles and checks again without rebuilding anything", async () => {
    await seedActive();
    const { draft, actionId } = await requestChange("base-salary", { kind: "remove" });
    await runWorkflow(draft.generationId);
    await runWorkflow(actionId);
    // As if the index had lagged past the bounded wait.
    await env.CORPUS_DB.prepare(
      "UPDATE draft_checks SET status = 'failed', reconciled = 0, error_code = 'RECONCILIATION_FAILED' WHERE generation_id = ?",
    )
      .bind(draft.generationId)
      .run();
    const snapshot = async () => ({
      chunks: (await env.CORPUS_DB.prepare("SELECT chunk_id, vector_id, acl_group, created_at FROM chunks WHERE generation_id = ? ORDER BY chunk_id").bind(draft.generationId).all()).results,
      versions: (await env.CORPUS_DB.prepare("SELECT id, created_at FROM document_versions WHERE generation_id = ? ORDER BY id").bind(draft.generationId).all()).results,
      mutations: (await env.CORPUS_DB.prepare("SELECT COUNT(*) AS n FROM vector_mutations WHERE generation_id = ?").bind(draft.generationId).first<{ n: number }>())?.n,
      actions: (await env.CORPUS_DB.prepare("SELECT id, status FROM draft_actions WHERE generation_id = ? AND kind <> 'recheck' ORDER BY id").bind(draft.generationId).all()).results,
    });
    const before = await snapshot();
    const outcome = await requestRecheck(db(), { generationId: draft.generationId, by, budget: { since: 0, limit: 1000 } });
    expect(outcome.status).toBe("requested");
    const recheckId = (outcome as { actionId: string }).actionId;
    const output = await runWorkflow(recheckId);
    expect(output).toMatchObject({ outcome: "recheck" });
    expect(await snapshot()).toEqual(before);
    expect(await checksOf(draft.generationId)).toMatchObject({ status: "failed", error_code: "RETRIEVAL_UNAVAILABLE", reconciled: 1 });
    expect(await actionOf(recheckId)).toEqual({ status: "done", error_code: null });
  });
});

describe("document dates", () => {
  const by = { adminPrincipalId: "admin-test", requestId: "req-dates" };
  const OLD = { effectiveDate: "2025-01-01", reviewBy: "2026-01-01" };
  const NEW = { effectiveDate: "2026-06-01", reviewBy: null };
  const NONE = { effectiveDate: null, reviewBy: null };

  /** The dates everywhere one version keeps them: its catalog row, that row's metadata and every chunk's metadata. */
  async function datesOf(generationId: string, documentId: string) {
    const rows = await env.CORPUS_DB.prepare(
      `SELECT effective_date AS e, review_by AS r FROM document_catalog WHERE generation_id = ?1 AND document_id = ?2
       UNION SELECT metadata ->> 'effective_date', metadata ->> 'review_by' FROM document_catalog WHERE generation_id = ?1 AND document_id = ?2
       UNION SELECT metadata ->> 'effective_date', metadata ->> 'review_by' FROM chunks WHERE generation_id = ?1 AND document_id = ?2`,
    )
      .bind(generationId, documentId)
      .all<{ e: string | null; r: string | null }>();
    // One row: the three places agree.
    expect(rows.results).toHaveLength(1);
    return { effectiveDate: rows.results[0].e, reviewBy: rows.results[0].r };
  }

  /** A live generation holding `Handbook.md` as an upload with the old dates. */
  async function seedDated() {
    const result = await seedCorpusDocuments({
      db: db(),
      documents: [
        {
          documentId: await uploadDocumentId("Handbook.md"),
          title: "Handbook",
          sourceName: "Handbook.md",
          sourcePath: "uploads/Handbook.md",
          accessScope: "public",
          allowedRoles: [],
          allowedDepartments: [],
          body: "# Handbook\n\nOriginal handbook wording about leave.",
          metadata: { effective_date: OLD.effectiveDate, review_by: OLD.reviewBy },
        },
      ],
    });
    await promoteGeneration(db(), result.generationId);
    return result;
  }

  const replacement = (choice: "keep" | "replace", dates?: typeof OLD | typeof NEW) =>
    setup(
      [
        { name: "Handbook.md", bytes: enc("# Handbook\n\nNew wording about leave.") },
        { name: "Other.md", bytes: enc("# Other\n\nA document nobody had before.") },
      ],
      { kind: "everyone" },
      seedDated,
      { dates, replacedDates: choice },
    );

  async function promoteDraft(generationId: string) {
    // The checks can't pass here (no retrieval model), so the draft is made ready by hand.
    await env.CORPUS_DB.prepare("UPDATE corpus_generations SET state = 'ready' WHERE id = ?").bind(generationId).run();
    await promoteGeneration(db(), generationId);
    await closeDraft(db(), generationId);
  }

  it.each([
    ["keep", NEW, OLD, NEW],
    ["replace", NEW, NEW, NEW],
    ["keep", undefined, OLD, NONE],
    ["replace", undefined, NONE, NONE],
  ] as const)("%s with batch dates %j gives the replaced document %j and a new one %j", async (choice, dates, replaced, fresh) => {
    const s = await replacement(choice, dates);
    await runDraftThenFiles(s);
    const [handbook, other] = await Promise.all(s.batch.files.map((file) => stageOf(file.id)));
    expect(await datesOf(s.draft.generationId, handbook!.document_id)).toEqual(replaced);
    expect(await datesOf(s.draft.generationId, other!.document_id)).toEqual(fresh);
    expect(await datesOf(s.active.generationId, handbook!.document_id)).toEqual(OLD);
  });

  it("puts the old dates back when the replacement fails", async () => {
    const s = await replacement("replace", NEW);
    await runWorkflow(s.draft.generationId);
    await runWorkflow(s.batch.files[0].id, async (m) => {
      await m.disableRetryDelays();
      await m.mockStepError({ name: "embed-0" }, new IndexFailure(new Error("index unavailable")));
    });
    const file = await stageOf(s.batch.files[0].id);
    expect(file?.stage).toBe("failed");
    expect(await datesOf(s.draft.generationId, file!.document_id)).toEqual(OLD);
  });

  it("go live with a promotion, survive a re-index, and go back with a rollback", async () => {
    const s = await replacement("replace", NEW);
    await runDraftThenFiles(s);
    const documentId = (await stageOf(s.batch.files[0].id))!.document_id;
    const live = async () => datesOf((await activeGenerationId(db()))!, documentId);
    expect(await live()).toEqual(OLD);
    await promoteDraft(s.draft.generationId);
    expect(await live()).toEqual(NEW);

    const { draft } = await ensureOpenDraft(db(), { kind: "reindex", createdBy: "admin-test" });
    await runWorkflow(draft.generationId);
    expect(await datesOf(draft.generationId, documentId)).toEqual(NEW);
    await promoteDraft(draft.generationId);
    expect(await live()).toEqual(NEW);

    await rollbackGeneration(db(), s.active.generationId, Date.now(), by);
    expect(await live()).toEqual(OLD);
  });

  it("a reader change sets or clears them in the draft alone, leaves them when it names none, and a discard drops them", async () => {
    const acl = { accessScope: "role" as const, allowedRoles: ["manager"], allowedDepartments: [] };
    const SEEDED = { effectiveDate: "2026-02-01", reviewBy: "2027-02-01" };
    for (const [dates, expected] of [[undefined, SEEDED], [NEW, NEW], [NONE, NONE]] as const) {
      const active = await seedActive();
      const { draft } = await ensureOpenDraft(db(), { kind: "upload", createdBy: "admin-test" });
      const outcome = await requestDocumentChange(db(), {
        generationId: draft.generationId,
        documentId: "base-handbook",
        change: { kind: "readers", acl, ...(dates ? { dates } : {}) },
        by,
      });
      await runWorkflow(draft.generationId);
      await runWorkflow((outcome as { actionId: string }).actionId);
      expect(await datesOf(draft.generationId, "base-handbook")).toEqual(expected);
      expect(await datesOf(active.generationId, "base-handbook")).toEqual(SEEDED);
      // The rest of the metadata is untouched.
      const kept = await env.CORPUS_DB.prepare(
        "SELECT DISTINCT metadata ->> 'version' AS version, metadata ->> 'title' AS title FROM chunks WHERE generation_id = ? AND document_id = 'base-handbook'",
      )
        .bind(draft.generationId)
        .all();
      expect(kept.results).toEqual([{ version: "1.0", title: "Employee Handbook" }]);

      expect(await claimDiscard(db(), draft.generationId, Date.now(), by)).toBe(true);
      await purgeDiscardedDraft({ db: db(), ai: null, vectors: null }, draft.generationId);
      expect(await activeGenerationId(db())).toBe(active.generationId);
      expect(await datesOf(active.generationId, "base-handbook")).toEqual(SEEDED);
    }
  });
});

describe("the original file of a document", () => {
  const by = { adminPrincipalId: "admin-test", requestId: "req-original" };
  const originalOf = async (generationId: string, documentId: string) => {
    const original = originalKeySql(generationId, documentId);
    return (await env.CORPUS_DB.prepare(`SELECT ${original.sql} AS k`).bind(...original.params).first<{ k: string | null }>())!.k;
  };
  const live = async (documentId: string) => originalOf((await activeGenerationId(db()))!, documentId);
  async function promoteDraft(generationId: string) {
    // The checks can't pass here (no retrieval model), so the draft is made ready by hand.
    await env.CORPUS_DB.prepare("UPDATE corpus_generations SET state = 'ready' WHERE id = ?").bind(generationId).run();
    await promoteGeneration(db(), generationId);
    await closeDraft(db(), generationId);
  }
  async function reindexed() {
    const { draft } = await ensureOpenDraft(db(), { kind: "reindex", createdBy: "admin-test" });
    await runWorkflow(draft.generationId);
    await promoteDraft(draft.generationId);
    return draft.generationId;
  }

  it("stays the uploaded one through a re-index, a copy with new readers and dates, and a rollback", async () => {
    const s = await setup([{ name: "Plan.md", bytes: enc("# Plan\n\nThe plan.") }]);
    await runDraftThenFiles(s);
    const file = (await stageOf(s.batch.files[0].id))!;
    await promoteDraft(s.draft.generationId);
    expect(await live(file.document_id)).toBe(file.r2_key);

    const second = await reindexed();
    expect(await live(file.document_id)).toBe(file.r2_key);
    // A seeded document never had a file.
    expect(await live("base-handbook")).toBeNull();

    const { draft } = await ensureOpenDraft(db(), { kind: "upload", createdBy: "admin-test" });
    const change = await requestDocumentChange(db(), {
      generationId: draft.generationId,
      documentId: file.document_id,
      change: {
        kind: "readers",
        acl: { accessScope: "public", allowedRoles: [], allowedDepartments: [] },
        dates: { effectiveDate: "2026-05-01", reviewBy: null },
      },
      by,
    });
    await runWorkflow(draft.generationId);
    await runWorkflow((change as { actionId: string }).actionId);
    await promoteDraft(draft.generationId);
    expect(await live(file.document_id)).toBe(file.r2_key);

    await rollbackGeneration(db(), second, Date.now(), by);
    expect(await live(file.document_id)).toBe(file.r2_key);
  });

  it("is found for a document re-indexed before re-indexing kept its key, and is the newest file after a replacement", async () => {
    const s = await setup([{ name: "Plan.md", bytes: enc("# Plan\n\nThe plan.") }]);
    await runDraftThenFiles(s);
    const file = (await stageOf(s.batch.files[0].id))!;
    await promoteDraft(s.draft.generationId);
    const old = await reindexed();
    await env.CORPUS_DB.prepare("UPDATE document_versions SET r2_key = 'corpus/' || generation_id || '/' || document_id || '.md' WHERE generation_id = ?")
      .bind(old)
      .run();
    expect(await live(file.document_id)).toBe(file.r2_key);
    // The next re-index writes the key it found.
    const healed = await reindexed();
    const version = await env.CORPUS_DB.prepare("SELECT r2_key FROM document_versions WHERE generation_id = ? AND document_id = ?")
      .bind(healed, file.document_id)
      .first<{ r2_key: string }>();
    expect(version?.r2_key).toBe(file.r2_key);

    const { draft } = await ensureOpenDraft(db(), { kind: "upload", createdBy: "admin-test" });
    const bytes = enc("# Plan\n\nThe new plan.");
    const batch = await createUploadBatch(db(), {
      generationId: draft.generationId,
      createdBy: "admin-test",
      acl: readersToAcl({ kind: "everyone" }),
      idempotencyKey: `batch-${crypto.randomUUID()}`,
      files: [{ name: "Plan.md", size: bytes.byteLength }],
    });
    const key = `uploads/${draft.generationId}/${batch.batchId}/${batch.files[0].id}`;
    await env.SOURCES.put(key, bytes);
    await recordUploadedObject(db(), batch.files[0].id, key);
    await runWorkflow(draft.generationId);
    await runWorkflow(batch.files[0].id);
    expect(await originalOf(draft.generationId, file.document_id)).toBe(key);
    expect(await live(file.document_id)).toBe(file.r2_key);
  });
});
