import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { reconcileDraft } from "../../../src/lib/ingest/draft-checks";
import {
  copyBaseChunkPage,
  copyBaseDocuments,
  embedChunkRange,
  finalizeDocument,
  purgeDiscardedDraft,
  UPLOADS_SOURCE_ID,
  writeDocumentChunks,
  type IndexContext,
} from "../../../src/lib/ingest/draft-index";
import {
  deleteUnusedFiles,
  DISCARD_GRACE_MS,
  emptyOldGenerations,
  KEPT_GENERATIONS,
  RUN_BUDGET,
  type EmptyingBudget,
} from "../../../src/lib/ingest/old-generations";
import {
  activeGenerationId,
  promoteGeneration,
  rollbackGeneration,
  type SqlExecutor,
} from "../../../src/lib/store/corpus-d1";
import { claimDiscard, ensureOpenDraft, failDraft, markBaseCopied } from "../../../src/lib/store/drafts";
import { GenerationTransitionError } from "../../../src/lib/store/generations";
import { db, fakeAi, fakeVectors } from "./helpers";

const HOUR = 60 * 60 * 1000;
const WORDS = "policy travel leave budget vendor review office remote salary benefit contract invoice".split(" ");
/** About 6 passages of made-up text, different for every document and version. */
const bodyOf = (document: number, version: number) =>
  Array.from({ length: 6 }, (_, part) => {
    const words = Array.from({ length: 170 }, (_, i) => `${WORDS[(document + part * 5 + i * 7) % WORDS.length]}${(i * (version + 3)) % 89}`);
    return `## Part ${part}\n\n${words.join(" ")}.`;
  }).join("\n\n");

let vectors: ReturnType<typeof fakeVectors>;
let ctx: IndexContext;
/** Every step moves it, so nothing depends on the real time. */
let now: number;
let errors: unknown[];

beforeEach(async () => {
  vectors = fakeVectors();
  ctx = { db: db(), ai: fakeAi(), vectors: vectors.port };
  now = Date.now();
  errors = [];
  await env.CORPUS_DB.batch(
    [
      ...["upload_files", "upload_batches", "draft_checks", "draft_actions", "conflict_scans", "drive_syncs", "drive_folders", "drafts"],
      ...["corpus_state", "chunks", "document_catalog", "document_bodies", "document_versions", "discarded_vectors", "vector_mutations"],
      ...["corpus_generations", "documents"],
    ].map((table) => env.CORPUS_DB.prepare(`DELETE FROM ${table}`)),
  );
});

const first = <T>(sql: string, ...values: Array<string | number>) => env.CORPUS_DB.prepare(sql).bind(...values).first<T>();
const count = async (sql: string, ...values: Array<string | number>) => (await first<{ n: number }>(sql, ...values))!.n;

/** Opens a draft and copies the live library into it, as the workflow does. */
async function openDraft(): Promise<string> {
  now += HOUR;
  const { draft } = await ensureOpenDraft(db(), { kind: "upload", createdBy: "admin-test", now });
  const base = draft.baseGenerationId;
  if (base) {
    await copyBaseDocuments(db(), { draftGenerationId: draft.generationId, baseGenerationId: base });
    for (let afterId: number | null = 0; afterId !== null; ) {
      ({ nextAfterId: afterId } = await copyBaseChunkPage(ctx, { draftGenerationId: draft.generationId, baseGenerationId: base, afterId }));
    }
  }
  await markBaseCopied(db(), draft.generationId, now);
  return draft.generationId;
}

/** Puts one document's version into the draft, with its stored file. */
async function addDocument(generationId: string, document: number, version: number, r2Key = `uploads/${generationId}/b/${document}`): Promise<string> {
  const documentId = `doc-${document}`;
  await env.SOURCES.put(r2Key, `file ${document} ${version}`);
  await env.CORPUS_DB.batch([
    env.CORPUS_DB.prepare(
      `INSERT INTO upload_batches (id, generation_id, created_by, access_scope, idempotency_key, created_at)
       VALUES (?1, ?2, 'admin-test', 'public', ?1, ?3) ON CONFLICT DO NOTHING`,
    ).bind(`ub-${generationId}`, generationId, now),
    env.CORPUS_DB.prepare(
      `INSERT INTO upload_files (id, batch_id, file_name, byte_size, document_id, r2_key, stage, created_at, updated_at)
       VALUES (?, ?, ?, 1, ?, ?, 'ready', ?, ?)`,
    ).bind(`uf-${generationId}-${document}`, `ub-${generationId}`, `${documentId}.md`, documentId, r2Key, now, now),
  ]);
  const doc = {
    documentId,
    title: `Document ${document}`,
    sourcePath: `uploads/${documentId}.md`,
    sourceName: `${documentId}.md`,
    accessScope: "public" as const,
    allowedRoles: [],
    allowedDepartments: [],
    metadata: {},
    r2Key,
  };
  const body = bodyOf(document, version);
  const { chunkCount } = await writeDocumentChunks(ctx, { generationId, doc, body, documentSourceId: UPLOADS_SOURCE_ID, now });
  await embedChunkRange(ctx, { generationId, documentId, from: 0, to: chunkCount, reuseFromGenerationId: null, now });
  await finalizeDocument(ctx, { generationId, doc, body, department: null, now });
  return r2Key;
}

async function promote(generationId: string): Promise<void> {
  now += HOUR;
  await env.CORPUS_DB.prepare("UPDATE corpus_generations SET state = 'ready' WHERE id = ?").bind(generationId).run();
  await promoteGeneration(db(), generationId, now);
}

/** A whole publish: the library copied, `documents` changed, and live. */
async function publish(version: number, documents: number[] = [0]): Promise<string> {
  const generationId = await openDraft();
  for (const document of documents) {
    await addDocument(generationId, document, version);
  }
  await promote(generationId);
  return generationId;
}

const run = (options: { budget?: EmptyingBudget; ctx?: IndexContext; cited?: string[] } = {}) =>
  emptyOldGenerations(options.ctx ?? ctx, {
    now,
    citedDocuments: async () => options.cited ?? [],
    onError: (error) => errors.push(error),
    ...(options.budget ? { budget: options.budget } : {}),
  });

/** All a generation holds, and whether the index has every vector of it. */
async function contents(generationId: string) {
  const { results } = await env.CORPUS_DB.prepare("SELECT vector_id FROM chunks WHERE generation_id = ?").bind(generationId).all<{ vector_id: string }>();
  return {
    chunks: results.length,
    vectors: results.filter(({ vector_id: id }) => vectors.store.has(id)).length,
    documents: await count("SELECT COUNT(*) AS n FROM document_catalog WHERE generation_id = ?", generationId),
    bodies: await count("SELECT COUNT(*) AS n FROM document_bodies WHERE generation_id = ?", generationId),
    versions: await count("SELECT COUNT(*) AS n FROM document_versions WHERE generation_id = ?", generationId),
  };
}
const NOTHING = { chunks: 0, vectors: 0, documents: 0, bodies: 0, versions: 0 };
const isMarked = async (generationId: string) =>
  (await count("SELECT emptying_since IS NOT NULL AS n FROM corpus_generations WHERE id = ?", generationId)) === 1;
const isEmptied = async (generationId: string) =>
  (await count("SELECT emptied_at IS NOT NULL AS n FROM corpus_generations WHERE id = ?", generationId)) === 1;

/** Lists the index as the REST API does, for reconciliation's check for vectors nobody knows. */
const inventory = { listAll: async () => ({ ids: [...vectors.store.keys()], totalCount: vectors.store.size }) };
/** Every vector in the index has a row that accounts for it. */
async function expectNoUnknownVectors() {
  const { results } = await env.CORPUS_DB.prepare("SELECT vector_id FROM chunks UNION SELECT vector_id FROM discarded_vectors").all<{ vector_id: string }>();
  const known = new Set(results.map((row) => row.vector_id));
  expect([...vectors.store.keys()].filter((id) => !known.has(id))).toEqual([]);
}

describe("old generations", () => {
  it("many publishes keep the size bounded, and the oldest kept one can be rolled back to", async () => {
    const live: string[] = [await publish(0, [0, 1, 2, 3, 4, 5])];
    const whole = await contents(live[0]);
    expect(whole).toMatchObject({ documents: 6, bodies: 6, versions: 6, vectors: whole.chunks });
    const sizes: number[] = [];
    for (let version = 1; version <= 24; version += 1) {
      live.push(await publish(version));
      now += DISCARD_GRACE_MS;
      await run();
      sizes.push((await env.CORPUS_DB.prepare("SELECT 1").all()).meta.size_after);
    }
    expect(errors).toEqual([]);
    const kept = live.slice(-(KEPT_GENERATIONS + 1));
    for (const [index, id] of live.entries()) {
      expect(await contents(id), `generation ${index}`).toEqual(kept.includes(id) ? whole : NOTHING);
      expect(await isEmptied(id)).toBe(!kept.includes(id));
    }
    expect(vectors.store.size).toBe(whole.chunks * kept.length);
    expect(await count("SELECT COUNT(*) AS n FROM discarded_vectors")).toBe(0);
    // Once 11 are kept the database stops growing. It grew by a generation with each publish until then.
    const [full, end] = [sizes[KEPT_GENERATIONS], sizes[sizes.length - 1]];
    expect(full).toBeGreaterThan(sizes[0] * 2);
    expect(end).toBeLessThan(full * 1.05);
    // Nothing a copy writes grows with the number of publishes before it.
    expect(await count("SELECT MAX(length(document_version_id)) AS n FROM chunks")).toBeLessThan(100);

    const oldest = kept[0];
    await rollbackGeneration(db(), oldest, now);
    expect(await activeGenerationId(db())).toBe(oldest);
    now += DISCARD_GRACE_MS;
    await run();
    // The one it replaced is a past generation now, and still nothing kept was touched.
    for (const id of kept) {
      expect(await contents(id)).toEqual(whole);
    }
    await expect(rollbackGeneration(db(), live[0], now)).rejects.toBeInstanceOf(GenerationTransitionError);
    expect(await activeGenerationId(db())).toBe(oldest);
  }, 60_000);

  it("never touches a kept or live generation while publishes, rollbacks, failures and runs that stop anywhere interleave", async () => {
    const whole = new Map<string, Awaited<ReturnType<typeof contents>>>();
    const remember = async (id: string) => whole.set(id, await contents(id));
    await remember(await publish(0, [0, 1]));
    // A fixed sequence that looks random: the same on every run.
    let seed = 7;
    const pick = (size: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % size;
    const past = async () =>
      (
        await env.CORPUS_DB.prepare(
          "SELECT id FROM corpus_generations WHERE state = 'archived' ORDER BY updated_at DESC, rowid DESC",
        ).all<{ id: string }>()
      ).results.map((row) => row.id);
    let rollbacks = 0;
    for (let turn = 1; turn <= 45; turn += 1) {
      const action = pick(10);
      if (action < 6) {
        await remember(await publish(turn, [pick(3)]));
      } else if (action < 8) {
        const targets = (await past()).slice(0, KEPT_GENERATIONS);
        if (targets.length > 0) {
          now += HOUR;
          await rollbackGeneration(db(), targets[pick(targets.length)], now);
          rollbacks += 1;
        }
      } else {
        const draft = await openDraft();
        await addDocument(draft, 9, turn);
        await (action === 8 ? failDraft(db(), draft, "INDEX_UNAVAILABLE", now) : claimDiscard(db(), draft, now));
        await run();
        now += HOUR;
        if (action === 9) await purgeDiscardedDraft(ctx, draft, { now });
      }
      await run({ budget: { rowPages: pick(3), vectorPages: pick(2), merges: pick(4) } });
      await expectNoUnknownVectors();
      const liveId = (await activeGenerationId(db()))!;
      expect(await contents(liveId), `live after turn ${turn}`).toEqual(whole.get(liveId));
      for (const [place, id] of (await past()).entries()) {
        // What isn't marked is whole, and the last ones that were live are never marked.
        const marked = await isMarked(id);
        if (!marked) expect(await contents(id)).toEqual(whole.get(id));
        if (place < KEPT_GENERATIONS) expect(marked, `place ${place} after turn ${turn}`).toBe(false);
      }
    }
    expect(rollbacks).toBeGreaterThan(3);
    now += DISCARD_GRACE_MS;
    await run();
    expect(errors).toEqual([]);
    expect(await count("SELECT COUNT(*) AS n FROM corpus_generations WHERE emptying_since IS NOT NULL AND emptied_at IS NULL")).toBe(0);
    const kept = [(await activeGenerationId(db()))!, ...(await past()).slice(0, KEPT_GENERATIONS)];
    expect(await count("SELECT COUNT(DISTINCT generation_id) AS n FROM chunks")).toBe(kept.length);
    expect(vectors.store.size).toBe(kept.reduce((sum, id) => sum + whole.get(id)!.chunks, 0));
  }, 60_000);

  /** Twelve publishes: one generation too many. Returns the oldest, which may go. */
  async function oneTooMany(documents = [0]): Promise<string> {
    const oldest = await publish(0, documents);
    for (let version = 1; version <= KEPT_GENERATIONS + 1; version += 1) await publish(version);
    now += DISCARD_GRACE_MS;
    return oldest;
  }

  /** The batch that marks a generation starts with this. */
  const MARKING = /^UPDATE corpus_generations/;

  /** Runs `act` once, right before the job's first batch whose first statement matches. */
  function before(matching: RegExp, act: () => Promise<void>): IndexContext {
    let done = false;
    const sqlOf = new WeakMap<object, string>();
    const raw = db();
    const racing = {
      prepare(sql: string) {
        const statement = raw.prepare(sql);
        return new Proxy(statement, {
          get(target, key) {
            if (key !== "bind") return Reflect.get(target, key).bind(target);
            return (...values: never[]) => {
              const bound = target.bind(...values);
              sqlOf.set(bound, sql);
              return bound;
            };
          },
        });
      },
      async batch(statements: Parameters<SqlExecutor["batch"]>[0]) {
        if (!done && matching.test(sqlOf.get(statements[0]) ?? "")) {
          done = true;
          await act();
        }
        return raw.batch(statements);
      },
    } as SqlExecutor;
    return { ...ctx, db: racing };
  }

  it("leaves a generation someone rolls back to between the choice and the mark", async () => {
    const oldest = await oneTooMany();
    const whole = await contents(oldest);
    await run({ ctx: before(MARKING, () => rollbackGeneration(db(), oldest, now)) });
    expect(await activeGenerationId(db())).toBe(oldest);
    expect(await isMarked(oldest)).toBe(false);
    expect(await contents(oldest)).toEqual(whole);
  });

  it("a run that another one overtook changes nothing: the catalog rows kept for chats and the count stay", async () => {
    const oldest = await oneTooMany([0, 1, 2]);
    // The other run marks the generation and empties it between this one's choice and its mark.
    await run({ cited: ["doc-1"], ctx: before(MARKING, () => run({ cited: ["doc-1"] })) });
    expect(errors).toEqual([]);
    expect(await isEmptied(oldest)).toBe(true);
    expect(await contents(oldest)).toEqual({ ...NOTHING, documents: 1 });
    expect(await count("SELECT document_count AS n FROM corpus_generations WHERE id = ?", oldest)).toBe(3);
  });

  it("never marks the live version nor deletes a row of it, whatever its state says", async () => {
    const oldest = await oneTooMany();
    const whole = await contents(oldest);
    const makeLive = async (id: string) => void (await env.CORPUS_DB.prepare("UPDATE corpus_state SET active_generation_id = ?").bind(id).run());
    const live = (await activeGenerationId(db()))!;
    // By hand: no code of ours leaves the live version archived.
    await makeLive(oldest);
    await run();
    expect(await isMarked(oldest)).toBe(false);
    expect(await contents(oldest)).toEqual(whole);
    // The same once it's marked, right before the first page goes.
    await makeLive(live);
    await run({ ctx: before(/INSERT INTO discarded_vectors/, () => makeLive(oldest)) });
    expect(await isMarked(oldest)).toBe(true);
    expect(await contents(oldest)).toEqual(whole);
    expect(await count("SELECT COUNT(*) AS n FROM discarded_vectors")).toBe(0);
    expect(errors).toHaveLength(1);
  });

  it("counts a failed draft's half hour from its close, when that came after the failure", async () => {
    await publish(0);
    const draft = await openDraft();
    await env.CORPUS_DB.prepare("UPDATE corpus_generations SET state = 'failed', error_code = 'TEST', updated_at = ? WHERE id = ?").bind(now, draft).run();
    now += HOUR;
    await run();
    expect(await isMarked(draft)).toBe(false);
    await env.CORPUS_DB.prepare("UPDATE drafts SET closed_at = ? WHERE generation_id = ?").bind(now, draft).run();
    now += DISCARD_GRACE_MS - 1;
    await run();
    expect(await isMarked(draft)).toBe(false);
    now += 1;
    await run();
    expect(await isEmptied(draft)).toBe(true);
  });

  it("refuses a rollback once the first row may be gone, even one the app's own check missed", async () => {
    const oldest = await oneTooMany();
    const live = await activeGenerationId(db());
    let refused: unknown;
    await run({
      ctx: before(/INSERT INTO discarded_vectors/, async () => {
        refused = await rollbackGeneration(db(), oldest, now).catch((error: unknown) => error);
      }),
    });
    expect(refused).toBeInstanceOf(GenerationTransitionError);
    expect(await activeGenerationId(db())).toBe(live);
    expect(await contents(oldest)).toEqual(NOTHING);
    // An older version of the app doesn't know the mark. The database does.
    await expect(env.CORPUS_DB.prepare("UPDATE corpus_generations SET state = 'active' WHERE id = ?").bind(oldest).run()).rejects.toThrow(/CHECK/);
  });

  it("waits half an hour, for an open draft built on it and for a conflict check that reads it", async () => {
    const oldest = await publish(0);
    for (let version = 1; version <= KEPT_GENERATIONS + 1; version += 1) await publish(version);
    const replacedAt = await count("SELECT updated_at AS n FROM corpus_generations WHERE id = ?", oldest);
    const real = now;
    now = replacedAt + DISCARD_GRACE_MS - 1;
    await run();
    expect(await isMarked(oldest)).toBe(false);
    now = real + DISCARD_GRACE_MS;
    await env.CORPUS_DB.prepare(
      `INSERT INTO conflict_scans (id, generation_id, scope, requested_by, roles, departments, detector, created_at)
       VALUES ('cs-1', ?, 'library', 'admin-test', '[]', '[]', 'test', ?)`,
    ).bind(oldest, now).run();
    await run();
    expect(await isMarked(oldest)).toBe(false);
    await env.CORPUS_DB.prepare("UPDATE conflict_scans SET status = 'done', finished_at = 1").run();
    const draft = await openDraft();
    await env.CORPUS_DB.prepare("UPDATE drafts SET base_generation_id = ? WHERE generation_id = ?").bind(oldest, draft).run();
    await run();
    expect(await isMarked(oldest)).toBe(false);
    await failDraft(db(), draft, "TEST", now);
    await run();
    expect(await isEmptied(oldest)).toBe(true);
    // The draft that failed goes the same way, half an hour after it closed.
    expect((await contents(draft)).chunks).toBeGreaterThan(0);
    now += DISCARD_GRACE_MS;
    await run();
    expect(await contents(draft)).toEqual(NOTHING);
    expect(await isEmptied(draft)).toBe(true);
  });

  it("works through a backlog in steps, and one that fails holds up neither the others nor the next run", async () => {
    const live: string[] = [await publish(0, [0, 1])];
    for (let version = 1; version <= KEPT_GENERATIONS + 5; version += 1) live.push(await publish(version));
    now += DISCARD_GRACE_MS;
    const old = live.slice(0, 5);
    const emptied = async () => (await Promise.all(old.map(isEmptied))).filter(Boolean).length;
    await run({ budget: { ...RUN_BUDGET, rowPages: 2 } });
    expect(await emptied()).toBe(2);
    // The oldest ones go first.
    expect(await Promise.all(old.map(isMarked))).toEqual([true, true, false, false, false]);
    let calls = 0;
    const flaky = { ...vectors.port, deleteByIds: async (ids: string[]) => (++calls === 1 ? Promise.reject(new Error("index down")) : vectors.port.deleteByIds(ids)) };
    await run({ ctx: { ...ctx, vectors: flaky } });
    expect(errors).toHaveLength(1);
    expect(await emptied()).toBe(4);
    // Its rows went, and its vectors are still accounted for.
    expect(await contents(old[2])).toEqual(NOTHING);
    await expectNoUnknownVectors();
    await run();
    expect(await emptied()).toBe(5);
    expect(await count("SELECT COUNT(*) AS n FROM discarded_vectors")).toBe(0);
  });

  it("leaves the index alone while a draft's checks run, so the draft reconciles", async () => {
    const oldest = await oneTooMany();
    const draft = await openDraft();
    await env.CORPUS_DB.prepare("INSERT INTO draft_checks (generation_id, status, started_at) VALUES (?, 'running', ?)").bind(draft, now).run();
    const indexed = vectors.store.size;
    await run();
    expect(await contents(oldest)).toEqual(NOTHING);
    expect(vectors.store.size).toBe(indexed);
    expect(await isEmptied(oldest)).toBe(false);
    expect(await reconcileDraft({ db: db(), vectors: vectors.port, inventory, generationId: draft, now })).toMatchObject({
      reconciled: true,
      inventoryChecked: true,
      orphanVectors: 0,
    });
    await env.CORPUS_DB.prepare("UPDATE draft_checks SET status = 'passed'").run();
    await run();
    expect(await isEmptied(oldest)).toBe(true);
    expect(vectors.store.size).toBeLessThan(indexed);
  });

  it("after a restore to a version whose vectors went since, the next draft makes them again and can go live", async () => {
    const live = await publish(0, [0, 1]);
    const { chunks } = await contents(live);
    // The database is back at the minute this was live. The index isn't: the job deleted these since.
    await vectors.port.deleteByIds([...vectors.store.keys()]);
    expect((await contents(live)).vectors).toBe(0);
    const draft = await openDraft();
    expect(await reconcileDraft({ db: db(), vectors: vectors.port, inventory, generationId: draft, now })).toMatchObject({ reconciled: true });
    await promote(draft);
    expect(await contents(draft)).toMatchObject({ chunks, vectors: chunks });
  });

  it("keeps the history's count, which files were changes, and the catalog row of a cited document", async () => {
    const oldest = await oneTooMany([0, 1, 2]);
    const next = (await first<{ generation_id: string }>("SELECT generation_id FROM drafts WHERE base_generation_id = ?", oldest))!.generation_id;
    await run({ cited: ["doc-1"] });
    expect(await isEmptied(oldest)).toBe(true);
    expect(await contents(oldest)).toEqual({ ...NOTHING, documents: 1 });
    expect(await first("SELECT document_id FROM document_catalog WHERE generation_id = ?", oldest)).toEqual({ document_id: "doc-1" });
    expect(await count("SELECT document_count AS n FROM corpus_generations WHERE id = ?", oldest)).toBe(3);
    // The first generation's own files were new. The one after it changed document 0, which was there.
    const inBase = async (id: string) =>
      (await env.CORPUS_DB.prepare("SELECT in_base FROM upload_files WHERE batch_id = ?").bind(`ub-${id}`).all<{ in_base: number | null }>()).results;
    expect(await inBase(next)).toEqual([{ in_base: 1 }]);
    expect(await inBase(oldest)).toEqual([{ in_base: null }, { in_base: null }, { in_base: null }]);
  });
});

describe("stored files", () => {
  const stored = async (key: string) => (await env.SOURCES.head(key)) !== null;

  it("go once no kept generation has them, and stay while one does", async () => {
    const generations = [await publish(0, [0, 1])];
    for (let version = 1; version <= KEPT_GENERATIONS; version += 1) generations.push(await publish(version));
    now += DISCARD_GRACE_MS;
    const key = (index: number, document = 0) => `uploads/${generations[index]}/b/${document}`;
    await run();
    await deleteUnusedFiles(db(), env.SOURCES, now);
    expect(await stored(key(0))).toBe(true);
    generations.push(await publish(20));
    now += DISCARD_GRACE_MS;
    await run();
    // R2 is down: the row keeps the key, so the next run deletes the file.
    await expect(deleteUnusedFiles(db(), { delete: () => Promise.reject(new Error("R2 down")) }, now)).rejects.toThrow("R2 down");
    await deleteUnusedFiles(db(), env.SOURCES, now);
    // Document 0 was replaced in every publish since. Document 1 never was: the live version still has that file.
    expect(await stored(key(0))).toBe(false);
    expect(await stored(key(0, 1))).toBe(true);
    for (let index = 1; index < generations.length; index += 1) {
      expect(await stored(key(index)), `file of generation ${index}`).toBe(true);
    }
    expect(await count("SELECT COUNT(*) AS n FROM upload_files WHERE r2_key IS NULL")).toBe(1);
  });

  it("stay for an open draft, half an hour after it closed, and a synced one while a sync runs", async () => {
    await publish(0);
    const draft = await openDraft();
    const upload = await addDocument(draft, 5, 1);
    const synced = await addDocument(draft, 6, 1, "connectors/df-1/version-1");
    const other = "dictation-model/v1/model.bin";
    await env.SOURCES.put(other, "speech");
    // A file that failed left no version row. Its draft still holds it.
    await env.CORPUS_DB.prepare("DELETE FROM document_versions WHERE generation_id = ? AND document_id IN ('doc-5', 'doc-6')").bind(draft).run();
    const files = async () => [await stored(upload), await stored(synced)];
    now += HOUR;
    await deleteUnusedFiles(db(), env.SOURCES, now);
    expect(await files()).toEqual([true, true]);
    await claimDiscard(db(), draft, now);
    await deleteUnusedFiles(db(), env.SOURCES, now + DISCARD_GRACE_MS - 1);
    expect(await files()).toEqual([true, true]);
    await env.CORPUS_DB.batch([
      env.CORPUS_DB.prepare("INSERT INTO sources (id, kind, display_name, config_json, created_at) VALUES ('src-df', 'http', 'Folder', '{}', 1) ON CONFLICT DO NOTHING"),
      env.CORPUS_DB.prepare(
        `INSERT INTO drive_folders (id, source_id, folder_id, name, access_scope, state, next_sync_at, created_by, updated_by, created_at, updated_at)
         VALUES ('df-1', 'src-df', 'folder-1', 'Folder', 'public', 'connected', 1, 'a', 'a', 1, 1)`,
      ),
      env.CORPUS_DB.prepare(
        `INSERT INTO drive_syncs (id, drive_folder_id, idempotency_key, trigger_kind, status, access_scope, requested_by, deadline_at, created_at, updated_at)
         VALUES ('ds-1', 'df-1', 'k', 'manual', 'queued', 'public', 'a', 1, 1, 1)`,
      ),
    ]);
    now += DISCARD_GRACE_MS;
    await deleteUnusedFiles(db(), env.SOURCES, now);
    expect(await files()).toEqual([false, true]);
    await env.CORPUS_DB.prepare("UPDATE drive_syncs SET status = 'no_changes', finished_at = 1").run();
    await deleteUnusedFiles(db(), env.SOURCES, now);
    expect(await files()).toEqual([false, false]);
    expect(await stored(other)).toBe(true);
  });
});
