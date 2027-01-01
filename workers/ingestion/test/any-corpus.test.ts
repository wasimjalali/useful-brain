import { introspectWorkflowInstance } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Principal } from "../../../src/lib/acl/access";
import { pageStatement, wholeDraftAclCheck } from "../../../src/lib/ingest/draft-acl-check";
import { aclParityProbe, decideChecks, DRAFT_CHECKS_PER_DAY, draftChecksPerDay } from "../../../src/lib/ingest/draft-checks";
import {
  copyBaseChunkPage,
  copyBaseDocuments,
  finalizeDocument,
  UPLOADS_SOURCE_ID,
  writeDocumentChunks,
  type DocumentToIndex,
} from "../../../src/lib/ingest/draft-index";
import { probeDraftSearch } from "../../../src/lib/ingest/draft-search-probe";
import { readersToAcl } from "../../../src/lib/ingest/upload-validation";
import {
  activeGenerationId,
  ensureDraftGeneration,
  promoteGeneration,
  rollbackGeneration,
  type SqlExecutor,
} from "../../../src/lib/store/corpus-d1";
import { seedCorpusDocuments, type SeedDocumentInput } from "../../../src/lib/store/corpus-seed";
import { requestDocumentChange, requestRecheck } from "../../../src/lib/store/draft-actions";
import { claimDiscard, ensureOpenDraft, getOpenDraft } from "../../../src/lib/store/drafts";
import { brightwellSeedDocuments } from "../../../src/lib/eval/brightwell-seed";
import { listLibrary } from "../../../src/lib/store/library-queries";
import { buildSourcesView } from "../../../src/lib/store/sources-view";
import { createUploadBatch, recordUploadedObject } from "../../../src/lib/store/uploads";
import { ACTIVE_DOCUMENTS, db, fakeAi, fakeVectors, resetPipeline, WORKFLOW_TEST_MS } from "./helpers";

beforeEach(resetPipeline);

const sql = (text: string, ...values: Array<string | number | null>) => env.CORPUS_DB.prepare(text).bind(...values).run();

/** The index as the pipeline queries it: the draft's namespace and the allowed ACL groups, nothing else. */
function searchable(vectors: ReturnType<typeof fakeVectors>) {
  return {
    ...vectors.port,
    query: async (_vector: number[], options: { topK: number; namespace: string; filter: Record<string, unknown> }) => {
      const groups = (options.filter.acl_group as { $in: string[] }).$in;
      const matches = [...vectors.store.values()].filter(
        (vector) => vector.namespace === options.namespace && groups.includes(vector.metadata.acl_group),
      );
      return { matches: matches.slice(0, options.topK).map(({ id }) => ({ id, score: 0.5 })) };
    },
  };
}

type Readers = Partial<Pick<DocumentToIndex, "accessScope" | "allowedRoles" | "allowedDepartments">>;

function doc(documentId: string, title: string, readers: Readers, owner?: string): DocumentToIndex {
  return {
    documentId,
    title,
    sourcePath: `uploads/${documentId}.md`,
    sourceName: `${documentId}.md`,
    accessScope: "public",
    allowedRoles: [],
    allowedDepartments: [],
    ...readers,
    metadata: owner ? { owner_user_id: owner } : {},
    r2Key: `uploads/${documentId}`,
  };
}

const HR: Readers = { accessScope: "department", allowedDepartments: ["hr"] };
const ADDED = [
  doc("up-canteen", "Canteen Menu", {}),
  doc("up-merger", "Merger Plan", { accessScope: "department", allowedDepartments: ["legal", "executive"] }),
  doc("up-reviews", "Review Calendar", { accessScope: "role", allowedRoles: ["manager"] }),
  doc("up-notes", "Private Notes", { accessScope: "private" }, "member-maya"),
];

/** A draft on a live library (by default a public handbook and HR's salary bands) with one added document of each kind of reader. */
async function draftWith(added: DocumentToIndex[] = ADDED, live: SeedDocumentInput[] = ACTIVE_DOCUMENTS): Promise<string> {
  const active = await seedCorpusDocuments({ db: db(), documents: live });
  await promoteGeneration(db(), active.generationId);
  const { draft } = await ensureOpenDraft(db(), { kind: "upload", createdBy: "admin-test" });
  const { generationId } = draft;
  const ids = { draftGenerationId: generationId, baseGenerationId: active.generationId };
  const context = { db: db(), ai: null, vectors: null };
  await copyBaseDocuments(db(), ids);
  await copyBaseChunkPage(context, { ...ids, afterId: 0 });
  if (added.length === 0) return generationId;
  const batch = await createUploadBatch(db(), {
    generationId,
    createdBy: "admin-test",
    acl: readersToAcl({ kind: "everyone" }),
    idempotencyKey: `batch-${crypto.randomUUID()}`,
    files: added.map(({ documentId }) => ({ name: `${documentId}.md`, size: 1 })),
  });
  for (const [index, item] of added.entries()) {
    const body = `# ${item.title}\n\n## One\n\nWhat the ${item.title} says.\n\n## Two\n\nMore of the ${item.title}.`;
    await writeDocumentChunks(context, { generationId, doc: item, body, documentSourceId: UPLOADS_SOURCE_ID });
    await finalizeDocument(context, { generationId, doc: item, body, department: null });
    await sql("UPDATE upload_files SET stage = 'ready', document_id = ? WHERE id = ?", item.documentId, batch.files[index].id);
  }
  return generationId;
}

/** The database with one part of every statement's text replaced: a predicate someone broke. */
function rewritten(from: string, to: string): SqlExecutor {
  const real = db();
  return {
    prepare: (text) => real.prepare(text.replaceAll(from, to)),
    batch: (statements) => real.batch(statements),
  };
}

const OF_SALARY = "WHERE generation_id = ? AND document_id = 'base-salary'";
const EVERYONES_GROUP = "(SELECT acl_group FROM chunks WHERE document_id = 'base-handbook' LIMIT 1)";

describe("who may read every chunk of a draft", () => {
  it.each([1, 3, 10_000])("finds nothing wrong with a sound draft, %i chunks at a time", async (pageSize) => {
    const id = await draftWith();
    const held = await env.CORPUS_DB.prepare("SELECT COUNT(*) AS n FROM chunks WHERE generation_id = ?").bind(id).first<{ n: number }>();
    expect(await wholeDraftAclCheck(db(), id, pageSize)).toEqual({ leaks: 0, parityErrors: 0, chunks: held!.n });
  });

  // Writes, checks and searches all 91 documents, over 900 chunks: 4,986 ms on a slow CI runner.
  it("finds nothing wrong with our own corpus, every kind of reader included", { timeout: 20_000 }, async () => {
    const id = await draftWith([], brightwellSeedDocuments());
    const result = await wholeDraftAclCheck(db(), id);
    expect(result).toMatchObject({ leaks: 0, parityErrors: 0 });
    expect(result.chunks).toBeGreaterThan(900);
    expect(await probeDraftSearch({ db: db(), ai: fakeAi(), vectorize: null, generationId: id })).toMatchObject({ leaks: 0 });
  });

  it.each([
    ["a chunk filed under another ACL group", [`UPDATE chunks SET acl_group = ${EVERYONES_GROUP} ${OF_SALARY}`]],
    ["a chunk open to everyone in a document that isn't", [`UPDATE chunks SET access_scope = 'public' ${OF_SALARY}`]],
    ["a chunk another department may read", [`UPDATE chunks SET allowed_departments = '["hr","sales"]' ${OF_SALARY}`]],
    ["a chunk of a document that isn't in the catalog", [`DELETE FROM document_catalog ${OF_SALARY}`]],
    [
      "a copied document and its chunks widened together",
      [
        `UPDATE document_catalog SET access_scope = 'public', allowed_departments = '[]' ${OF_SALARY}`,
        `UPDATE chunks SET access_scope = 'public', allowed_departments = '[]', acl_group = ${EVERYONES_GROUP} ${OF_SALARY}`,
      ],
    ],
    [
      "a private chunk with someone else as its owner",
      [
        `UPDATE chunks SET metadata = json_set(metadata, '$.owner_user_id', 'member-priya')
         WHERE generation_id = ? AND document_id = 'up-notes'`,
      ],
    ],
  ])("counts %s as a leak, which the uploads' own probe doesn't see", async (_, statements) => {
    const id = await draftWith();
    for (const statement of statements) await sql(statement, id);
    expect((await wholeDraftAclCheck(db(), id)).leaks).toBeGreaterThan(0);
    const uploaded = { documentId: "up-canteen", accessScope: "public" as const, allowedRoles: [], allowedDepartments: [] };
    expect(await aclParityProbe(db(), id, [uploaded])).toMatchObject({ leaks: 0, parityErrors: 0 });
  });

  it.each([
    ["lets everyone read a department's chunks", "c.access_scope = 'public'", "c.access_scope IN ('public', 'department')"],
    ["lets any role in", "r.value IN (?)", "r.value <> ?"],
    ["ignores who owns a private chunk", "json_extract(c.metadata, '$.owner_user_id') = ?", "? IS NOT NULL"],
  ])("catches a search predicate that %s", async (_, from, to) => {
    const id = await draftWith();
    expect((await wholeDraftAclCheck(rewritten(from, to), id)).leaks).toBeGreaterThan(0);
  });

  it("tells a predicate that shuts a reader out from a leak", async () => {
    const id = await draftWith();
    const result = await wholeDraftAclCheck(rewritten("d.value IN (?)", "d.value IN (?) AND 0"), id);
    expect(result.leaks).toBe(0);
    expect(result.parityErrors).toBeGreaterThan(0);
  });

  it("asks for every reader a rule names, however many there are", async () => {
    const allowedDepartments = Array.from({ length: 70 }, (_, index) => `team-${index}`);
    const id = await draftWith([doc("up-wide", "Wide Notice", { accessScope: "department", allowedDepartments })]);
    expect(await wholeDraftAclCheck(db(), id)).toMatchObject({ leaks: 0, parityErrors: 0 });
    // Only the last team is shut out, which only the last statement asks about.
    const broken = rewritten("d.value IN (?)", "d.value IN (?) AND d.value <> 'team-69'");
    expect((await wholeDraftAclCheck(broken, id)).parityErrors).toBeGreaterThan(0);
  });

  it("throws on readers it can't parse, so the draft fails", async () => {
    const id = await draftWith();
    await sql(`UPDATE chunks SET allowed_departments = 'hr' ${OF_SALARY}`, id);
    await expect(wholeDraftAclCheck(db(), id)).rejects.toThrow();
  });

  it("reads the draft's own chunks through the index, never the whole table", async () => {
    const asker: Principal = { userId: "x", roles: ["standard"], departments: ["hr"] };
    const { sql: text, params } = pageStatement([asker]);
    const plan = await env.CORPUS_DB.prepare(`EXPLAIN QUERY PLAN ${text}`)
      .bind(...params, "g", 0, 10)
      .all<{ detail: string }>();
    const steps = plan.results.map(({ detail }) => detail);
    expect(steps).toContainEqual(
      expect.stringMatching(/^SEARCH chunks USING INDEX idx_chunks_generation \(generation_id=\? AND rowid>\?\)/),
    );
    expect(steps).toContainEqual(expect.stringMatching(/^SEARCH k USING INDEX .*\(document_id=\? AND generation_id=\?\)/));
  });
});

describe("searching a draft for its own documents", () => {
  const probe = async (generationId: string, input: Partial<Parameters<typeof probeDraftSearch>[0]> = {}) =>
    probeDraftSearch({ db: db(), ai: fakeAi(), vectorize: null, generationId, ...input });

  it("finds each document as someone who may read it, and shows an outsider only the public ones", async () => {
    // Six documents. Only its owner may read the private one, so nobody made up looks for it. The handbook's text
    // never says its title, and there's no vector index here to find it by meaning.
    expect(await probe(await draftWith())).toEqual({ leaks: 0, searched: 5, missed: 1 });
  });

  it("counts a hit its document's readers don't allow, whatever the chunk says", async () => {
    const id = await draftWith();
    await sql("UPDATE chunks SET access_scope = 'public' WHERE generation_id = ? AND document_id = 'up-notes'", id);
    expect((await probe(id)).leaks).toBeGreaterThan(0);
  });

  it("only warns about a document that doesn't come up, or whose title has no word to search for", async () => {
    const id = await draftWith([doc("up-dots", "...", HR), doc("up-menu", "Canteen Menu", {})]);
    await sql("UPDATE chunks SET content = 'pictures' WHERE generation_id = ? AND document_id = 'up-menu'", id);
    // Those two and the handbook.
    expect(await probe(id)).toEqual({ leaks: 0, searched: 4, missed: 3 });
  });

  it("looks at the changed documents first, and at ten at most", async () => {
    const id = await draftWith(Array.from({ length: 12 }, (_, index) => doc(`up-${index}`, `Rota ${index}`, HR)));
    const ranked: string[] = [];
    const ai = fakeAi();
    const run = async (model: string, input: Record<string, unknown>) => {
      if (typeof input.query === "string") ranked.push(input.query);
      return ai.run(model, input);
    };
    expect(await probe(id, { ai: { run } })).toMatchObject({ searched: 10 });
    expect(ranked.length).toBeGreaterThan(0);
    expect(ranked.filter((query) => !query.startsWith("Rota"))).toEqual([]);
  });

  it.each(["reranking", "embedding"])("throws when %s is down, even where a person's search would go on", async (part) => {
    const id = await draftWith();
    const ai = fakeAi();
    const run = async (model: string, input: Record<string, unknown>) => {
      if ((typeof input.query === "string") === (part === "reranking")) throw new Error("3040: capacity exceeded");
      return ai.run(model, input);
    };
    await expect(probe(id, { ai: { run }, vectorize: searchable(fakeVectors()) })).rejects.toThrow();
  });
});

describe("the verdict without the Brightwell questions", () => {
  const passing = {
    reconciled: true,
    aclLeaks: 0,
    parityErrors: 0,
    liveRecall: "not_applicable" as const,
    retrievalAvailable: true,
    documentsAdded: 1,
    documentsRemoved: 0,
  };
  it.each([
    ["passes when everything else does", {}, null],
    ["fails on a leak", { aclLeaks: 1 }, "ACL_LEAK"],
    ["fails on a parity error", { parityErrors: 1 }, "ACL_PARITY"],
    ["fails when the search couldn't be tried", { retrievalAvailable: false }, "RETRIEVAL_UNAVAILABLE"],
    ["fails when the result is missing, not inapplicable", { liveRecall: null }, "RETRIEVAL_UNAVAILABLE"],
  ])("%s", (_, change, errorCode) => {
    expect(decideChecks({ ...passing, ...change }).errorCode).toBe(errorCode);
  });
});

describe("a draft's checks on a company's own install, from upload to live", { timeout: WORKFLOW_TEST_MS }, () => {
  const settings = env as unknown as Record<string, unknown>;
  const runtimeEnv = settings.RUNTIME_ENV;

  beforeEach(async () => {
    Object.assign(settings, { RUNTIME_ENV: "production", MODELS: fakeAi(), VECTORIZE: searchable(fakeVectors()) });
    // A new database: nothing was ever live, and no row says what is.
    await sql("DELETE FROM corpus_state");
  });
  afterEach(() => {
    settings.RUNTIME_ENV = runtimeEnv;
    delete settings.MODELS;
    delete settings.VECTORIZE;
  });

  async function run(id: string) {
    await using instance = await introspectWorkflowInstance(env.INGESTION_WORKFLOW, id);
    await instance.modify(async (m) => {
      await m.disableRetryDelays();
      await m.disableSleeps();
    });
    await env.INGESTION_WORKFLOW.create({ id, params: { jobId: id, idempotencyKey: id } });
    await instance.waitForStatus("complete");
  }

  /** Uploads one file as an admin does and runs its jobs. `built` gets the draft before the file is read. */
  async function upload(
    name: string,
    text: string,
    readers: Parameters<typeof readersToAcl>[0],
    built: (generationId: string) => Promise<unknown> = async () => {},
  ) {
    const { draft, created } = await ensureOpenDraft(db(), { kind: "upload", createdBy: "admin-test" });
    const batch = await createUploadBatch(db(), {
      generationId: draft.generationId,
      createdBy: "admin-test",
      acl: readersToAcl(readers),
      idempotencyKey: `batch-${crypto.randomUUID()}`,
      files: [{ name, size: text.length }],
    });
    const key = `uploads/${draft.generationId}/${batch.files[0].id}`;
    await env.SOURCES.put(key, text);
    await recordUploadedObject(db(), batch.files[0].id, key);
    if (created) await run(draft.generationId);
    await built(draft.generationId);
    await run(batch.files[0].id);
    return draft.generationId;
  }

  const checksOf = (id: string) =>
    env.CORPUS_DB.prepare(
      `SELECT status, error_code, acl_leaks, live_recall, questions_run, titles_searched, titles_missed
       FROM draft_checks WHERE generation_id = ?`,
    )
      .bind(id)
      .first();
  const PASSED = { status: "passed", error_code: null, acl_leaks: 0, live_recall: null, questions_run: 0, titles_missed: 0 };

  const titles = async (departments: string[]) => {
    const live = await activeGenerationId(db());
    if (!live) return [];
    const documents = await listLibrary(db(), live, { userId: "member-maya", roles: ["standard"], departments });
    return documents.map(({ title }) => title).sort();
  };

  const MENU = ["menu.md", "# Canteen Menu\n\nSoup on Mondays.", { kind: "everyone" }] as const;
  const BANDS = ["bands.md", "# Salary Bands\n\nBand four tops out at one hundred.", { kind: "departments", names: ["hr"] }] as const;

  it("takes its first upload live, then a second, then goes back to the first", async () => {
    const first = await upload(...MENU);
    expect(await checksOf(first)).toEqual({ ...PASSED, titles_searched: 1 });
    // Checked and ready, and still nobody's to read.
    expect(await titles(["hr"])).toEqual([]);
    expect(await buildSourcesView(db())).toMatchObject({
      active: null,
      draft: { state: "checks_passed", checks: { titleSearch: { searched: 1, missed: 0 } } },
    });

    await promoteGeneration(db(), first);
    expect(await titles([])).toEqual(["Canteen Menu"]);
    // Nothing was live before it, so it left nothing to go back to. Other tests' generations don't count.
    const mine = [first];
    const past = async () => (await buildSourcesView(db())).pastGenerations.map(({ id }) => id).filter((id) => mine.includes(id));
    expect(await past()).toEqual([]);

    const second = await upload(...BANDS);
    mine.push(second);
    expect(await checksOf(second)).toEqual({ ...PASSED, titles_searched: 2 });
    await promoteGeneration(db(), second);
    expect(await titles(["hr"])).toEqual(["Canteen Menu", "Salary Bands"]);
    expect(await titles(["sales"])).toEqual(["Canteen Menu"]);

    expect(await past()).toEqual([first]);
    await rollbackGeneration(db(), first);
    expect(await titles(["hr"])).toEqual(["Canteen Menu"]);
    expect(await past()).toEqual([second]);
  });

  it.each(["production", "staging"])("refuses a draft whose copy of a live document lost its readers, in %s", async (runtime) => {
    // Went live first as a company's would: no fake model answers our questions well enough.
    const first = await upload(...BANDS);
    await promoteGeneration(db(), first);
    settings.RUNTIME_ENV = runtime;
    const second = await upload(...MENU, async (id) => {
      await sql("UPDATE chunks SET access_scope = 'public' WHERE generation_id = ?", id);
      // The catalog too, so the searches, which go by it, see nothing wrong: only the reader check does.
      await sql("UPDATE document_catalog SET access_scope = 'public' WHERE generation_id = ?", id);
    });
    expect(await checksOf(second)).toMatchObject({ status: "failed", error_code: "ACL_LEAK" });
    await expect(promoteGeneration(db(), second)).rejects.toThrow();
    expect(await activeGenerationId(db())).toBe(first);
  });

  it("fails a draft it couldn't search, and passes the same draft on a re-run once it can", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const ai = fakeAi();
    settings.MODELS = {
      run: async (model: string, input: Record<string, unknown>) => {
        if (typeof input.query === "string") throw new Error("3040: capacity exceeded");
        return ai.run(model, input);
      },
    };
    const id = await upload(...MENU);
    expect(await checksOf(id)).toMatchObject({ status: "failed", error_code: "RETRIEVAL_UNAVAILABLE", titles_searched: null });
    expect(log.mock.calls.flat().join(" ")).toContain("draft check failed search");
    log.mockRestore();
    // The model is back, and nothing in the draft changed.
    settings.MODELS = ai;
    const again = await requestRecheck(db(), {
      generationId: id,
      by: { adminPrincipalId: "admin-test", requestId: `rq-${crypto.randomUUID()}` },
      budget: { since: 0, limit: 1_000 },
    });
    expect(again).toMatchObject({ status: "requested" });
    if (again.status !== "refused") await run(again.actionId);
    expect(await checksOf(id)).toEqual({ ...PASSED, titles_searched: 1 });
    await promoteGeneration(db(), id);
    expect(await titles([])).toEqual(["Canteen Menu"]);
  });

  it("checks a draft again by itself once search answers, and records nothing about the outage", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const ai = fakeAi();
    let refused = 0;
    settings.MODELS = {
      run: async (model: string, input: Record<string, unknown>) => {
        // Longer than one round's own tries.
        if (typeof input.query === "string" && refused < 6) {
          refused += 1;
          throw new Error("3040: capacity exceeded");
        }
        return ai.run(model, input);
      },
    };
    const id = await upload(...MENU);
    expect(refused).toBe(6);
    log.mockRestore();
    expect(await checksOf(id)).toEqual({ ...PASSED, titles_searched: 1 });
    // One run of the day's budget, and nobody had to ask.
    expect(await env.CORPUS_DB.prepare("SELECT COUNT(*) AS n FROM draft_actions WHERE generation_id = ?").bind(id).first()).toEqual({ n: 0 });
  });

  it("says at once that a setting is missing, since waiting can't bring it", async () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    settings.VECTORIZE_API_TOKEN = "vectorize-token";
    try {
      expect(await checksOf(await upload(...MENU))).toMatchObject({ status: "failed", error_code: "RECONCILIATION_FAILED" });
      expect(warned.mock.calls.filter(([text]) => String(text).includes("partly configured"))).toHaveLength(1);
    } finally {
      delete settings.VECTORIZE_API_TOKEN;
      warned.mockRestore();
    }
  });

  it("stops checking a draft that was discarded while it waited to try again", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    let asked = 0;
    settings.MODELS = {
      run: async (model: string, input: Record<string, unknown>) => {
        if (typeof input.query !== "string") return fakeAi().run(model, input);
        asked += 1;
        const open = await getOpenDraft(db());
        if (open) await claimDiscard(db(), open.generationId);
        throw new Error("3040: capacity exceeded");
      },
    };
    const id = await upload(...MENU);
    log.mockRestore();
    expect(asked).toBeGreaterThan(0);
    expect(asked).toBeLessThan(6);
    expect(await checksOf(id)).toMatchObject({ status: "running" });
  });

  it("waits for the index to forget a document deleted from a draft that was already checked", async () => {
    const vectors = fakeVectors();
    const index = searchable(vectors);
    let looks = 0;
    settings.VECTORIZE = index;
    await promoteGeneration(db(), await upload(...MENU));
    // Everyone's too, so the search still asks the index for the deleted one's readers.
    const id = await upload("rota.md", "# Kitchen Rota\n\nTwo cooks a day.", { kind: "everyone" });
    expect(await checksOf(id)).toMatchObject({ status: "passed" });

    vectors.hold();
    settings.VECTORIZE = {
      ...index,
      query: async (...asked: Parameters<typeof index.query>) => {
        looks += 1;
        // More looks than one step's own retries.
        if (looks === 6) vectors.catchUp();
        return index.query(...asked);
      },
    };
    const menu = await env.CORPUS_DB.prepare("SELECT document_id AS id FROM document_catalog WHERE generation_id = ? AND title = 'Canteen Menu'")
      .bind(id)
      .first<{ id: string }>();
    const removal = await requestDocumentChange(db(), {
      generationId: id,
      documentId: menu!.id,
      change: { kind: "remove" },
      by: { adminPrincipalId: "admin-test", requestId: `rq-${crypto.randomUUID()}` },
    });
    if (removal.status === "refused") throw new Error("the removal was refused");
    await run(removal.actionId);
    expect(looks).toBeGreaterThan(6);
    expect(await checksOf(id)).toEqual({ ...PASSED, titles_searched: 1 });
  });

  it.each(["chunks", "document_catalog"])("says the readers are wrong, not that search was down, when %s holds ones it can't parse", async (table) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await promoteGeneration(db(), await upload(...BANDS));
    const id = await upload(...MENU, (id) => sql(`UPDATE ${table} SET allowed_departments = 'hr' WHERE generation_id = ?`, id));
    log.mockRestore();
    expect(await checksOf(id)).toMatchObject({ status: "failed", error_code: "ACL_PARITY" });
  });

  it("goes on checking past the ten runs a day our own corpus gets", async () => {
    expect(draftChecksPerDay("production")).toBeGreaterThan(DRAFT_CHECKS_PER_DAY);
    for (let index = 0; index < DRAFT_CHECKS_PER_DAY; index += 1) {
      const id = `g-install-${index}`;
      await ensureDraftGeneration(db(), id);
      await sql("INSERT INTO draft_checks (generation_id, status, started_at) VALUES (?, 'passed', ?)", id, Date.now());
    }
    expect(await checksOf(await upload(...MENU))).toMatchObject({ status: "passed" });
  });

  it("asks the Brightwell questions too anywhere else", async () => {
    settings.RUNTIME_ENV = "staging";
    expect(await checksOf(await upload(...MENU))).toMatchObject({
      status: "failed",
      error_code: "RECALL_BELOW_FLOOR",
      questions_run: 120,
      titles_searched: 1,
      titles_missed: 0,
    });
  });
});
