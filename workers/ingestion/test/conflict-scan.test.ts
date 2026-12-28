import { env } from "cloudflare:workers";
import type { WorkflowStep } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import type { ConflictModel } from "../../../src/lib/conflicts/types";
import {
  getConflictScan,
  latestConflictScan,
  LIBRARY_SCANS_PER_DAY,
  loadConflicts,
  loadScanPassages,
  openConflicts,
  pairIdOf,
  saveConflict,
  startConflictScan,
  type ConflictScan,
  type StoredPassage,
} from "../../../src/lib/store/conflicts";
import { seedCorpusDocuments, type SeedDocumentInput } from "../../../src/lib/store/corpus-seed";
import { runConflictJob, type ConflictHost } from "../src/conflict-job";
import { db, fakeAi, fakeVectors } from "./helpers";

const document = (documentId: string, body: string, over: Partial<SeedDocumentInput> = {}): SeedDocumentInput => ({
  documentId,
  title: `Title of ${documentId}`,
  sourceName: documentId,
  sourcePath: `brightwell/${documentId}.md`,
  accessScope: "public",
  allowedRoles: [],
  allowedDepartments: [],
  body: `# ${documentId}\n\n## Rule\n\n${body}`,
  ...over,
});
const THREE = document("cf-laptops", "Every laptop is replaced after 3 years.");
const FOUR = document("cf-budget", "Every laptop is replaced after 4 years.");
const FIVE_HR = document("cf-hr", "SECRET: every laptop is replaced after 5 years.", { accessScope: "department", allowedDepartments: ["hr"] });
const PRIVATE = document("cf-private", "PRIVATE: every laptop is replaced after 6 years.", { accessScope: "private", metadata: { owner_user_id: "u-ops" } });
const LUNCH = document("cf-lunch", "Lunch is served at noon.");

const OPS = { userId: "u-ops", roles: ["admin"], departments: ["operations"] };
const HR = { userId: "u-hr", roles: ["admin"], departments: ["hr"] };
const NOW = Date.UTC(2026, 11, 23, 12);

/** A laptop's age, and who approves a new one. */
const TOPICS = [/replaced after (\d) years/, /[Aa]pproved by [a-z]+/];

/** Says two passages clash on each topic both cover in different words, as the real model should. */
function readingModel() {
  const prompts: string[] = [];
  const model: ConflictModel = async ({ user }) => {
    prompts.push(user);
    if (user.startsWith("<pair")) {
      const clashes = user.split(/<pair number="/).slice(1).flatMap((block) => {
        return TOPICS.flatMap((topic) => {
          const [a, b] = block.split('side="b"').map((side) => topic.exec(side)?.[0]);
          return a && b && a !== b ? [{ pair: Number.parseInt(block, 10), quote_a: a, quote_b: b }] : [];
        });
      });
      return { text: JSON.stringify({ clashes }), truncated: false };
    }
    const [a, b] = [...user.matchAll(/>>> (.+?) <<</g)].map((match) => match[1]);
    return {
      text: JSON.stringify({
        scope_a: "all laptops", scope_b: "all laptops", situation: "A laptop turns 3", a_requires: a, b_requires: b,
        both_possible: "no", conflict: true, quote_a: a, quote_b: b, difference: `Laptops: ${a} or ${b}`,
      }),
      truncated: false,
    };
  };
  return { model, prompts };
}

async function library(documents: SeedDocumentInput[]) {
  const vectors = fakeVectors();
  const { generationId } = await seedCorpusDocuments({
    db: db(),
    documents,
    ai: fakeAi(),
    vectorize: { upsert: vectors.port.upsert } as never,
  });
  const queries: Array<{ namespace: string; filter: unknown }> = [];
  const { model, prompts } = readingModel();
  const host: ConflictHost = {
    db: db(),
    model,
    vectors: {
      getByIds: vectors.port.getByIds,
      // Everything in the namespace is close. It ignores the filter, as a broken index would: the database must hold.
      query: async (_values, { namespace, filter }) => {
        queries.push({ namespace, filter });
        return { matches: [...vectors.store.values()].filter((v) => v.namespace === namespace).map(({ id }) => ({ id, score: 0.9 })) };
      },
    },
  };
  return { generationId, host, prompts, queries, vectors };
}

const steps = (fail: Record<string, number> = {}) => {
  const ran: string[] = [];
  const step = {
    do: async (name: string, ...rest: unknown[]) => {
      ran.push(name);
      const work = rest.at(-1) as () => Promise<unknown>;
      if ((fail[name] ?? 0) > 0) {
        throw new Error("retries used up");
      }
      // A step's result is stored as JSON, so nothing else survives it.
      return JSON.parse(JSON.stringify((await work()) ?? null)) as unknown;
    },
  } as unknown as WorkflowStep;
  return { step, ran };
};

async function start(generationId: string, principal = OPS, now = NOW): Promise<ConflictScan> {
  const started = await startConflictScan(db(), { target: { scope: "library", generationId }, principal, now });
  if (started.status !== "started") throw new Error(`the scan is ${started.status}`);
  return started.scan;
}
const pairs = async (generationId: string) =>
  (await loadConflicts(db(), generationId)).map(({ a, b }) => [a.passage.documentId, b.passage.documentId].sort().join(" + ")).sort();

beforeEach(async () => {
  await env.CORPUS_DB.batch(["DELETE FROM conflict_scans", "DELETE FROM conflicts", "DELETE FROM conflict_pair_checks"].map((sql) => env.CORPUS_DB.prepare(sql)));
});

describe("a check for documents that disagree", () => {
  it("finds the clash, keeps where each side says it, and leaves the rest alone", async () => {
    const { generationId, host } = await library([THREE, FOUR, LUNCH]);
    const scan = await start(generationId);
    await runConflictJob(host, steps().step, scan);
    const [found, ...others] = await loadConflicts(db(), generationId);
    expect(others).toEqual([]);
    expect([found.a, found.b].map(({ passage, quote }) => [passage.documentId, quote]).sort()).toEqual([
      ["cf-budget", "replaced after 4 years"],
      ["cf-laptops", "replaced after 3 years"],
    ]);
    expect(await getConflictScan(db(), scan.id, NOW)).toMatchObject({ status: "done", partial: false });
  });

  it("reads what was found without pairing every passage of the library, since To fix and Overview ask each time", async () => {
    const many = Array.from({ length: 80 }, (_, index) => document(`cf-other-${index}`, `Room ${index} seats ${index} people.`));
    const { generationId, host } = await library([THREE, FOUR, ...many]);
    await runConflictJob(host, steps().step, await start(generationId));
    let rowsRead = 0;
    const metered = {
      prepare: (sql: string) => ({
        bind: (...params: unknown[]) => ({
          all: async () => {
            const result = await env.CORPUS_DB.prepare(sql).bind(...params).all();
            rowsRead += result.meta.rows_read;
            return result;
          },
        }),
      }),
    };
    expect(await loadConflicts(metered as never, generationId)).toHaveLength(1);
    expect(rowsRead).toBeLessThan(200);
  });

  it("never sends, stores or asks the index for a passage its admin can't read, nor a private one of their own", async () => {
    const { generationId, host, prompts, queries } = await library([THREE, FOUR, FIVE_HR, PRIVATE]);
    await runConflictJob(host, steps().step, await start(generationId));
    expect(prompts.join("\n")).not.toMatch(/SECRET|PRIVATE/);
    expect(await pairs(generationId)).toEqual(["cf-budget + cf-laptops"]);
    const groups = await env.CORPUS_DB.prepare("SELECT acl_group FROM chunks WHERE generation_id = ? AND document_id IN ('cf-hr', 'cf-private')")
      .bind(generationId).all<{ acl_group: string }>();
    for (const { acl_group } of groups.results) {
      expect(JSON.stringify(queries)).not.toContain(acl_group);
    }

    // Another admin's check covers what they can read, and asks nothing again about a clash already known.
    prompts.length = 0;
    await runConflictJob(host, steps().step, await start(generationId, HR, NOW + 1));
    expect(await pairs(generationId)).toEqual(["cf-budget + cf-hr", "cf-budget + cf-laptops", "cf-hr + cf-laptops"]);
    expect(prompts.filter((prompt) => prompt.startsWith("<document"))).toHaveLength(4);
    expect(prompts.join("\n")).not.toContain("PRIVATE");
  });

  it("holds in a new generation until either passage changes, then goes", async () => {
    const first = await library([THREE, FOUR]);
    await runConflictJob(first.host, steps().step, await start(first.generationId));
    const [before] = await loadConflicts(db(), first.generationId);

    const same = await library([THREE, FOUR, LUNCH]);
    expect((await loadConflicts(db(), same.generationId)).map(({ id }) => id)).toEqual([before.id]);
    const fixed = await library([THREE, document("cf-budget", "Every laptop is replaced after 3 years.")]);
    expect(await loadConflicts(db(), fixed.generationId)).toEqual([]);
  });

  it("checks only a draft's own files against everything, once for the draft as it stands", async () => {
    const { generationId, host, queries } = await library([THREE, FOUR, LUNCH]);
    await env.CORPUS_DB.batch([
      env.CORPUS_DB.prepare(
        `INSERT INTO upload_batches (id, generation_id, idempotency_key, access_scope, allowed_roles, allowed_departments, created_by, created_at)
         VALUES ('ub-cf', ?, 'k-cf', 'public', '[]', '[]', 'u-ops', 1)`,
      ).bind(generationId),
      env.CORPUS_DB.prepare(
        `INSERT INTO upload_files (id, batch_id, file_name, byte_size, document_id, stage, created_at, updated_at)
         VALUES ('uf-cf', 'ub-cf', 'budget.md', 1, 'cf-budget', 'ready', 1, 1)`,
      ),
    ]);
    const target = { scope: "draft", generationId, checkedAt: 5 } as const;
    const started = await startConflictScan(db(), { target, principal: OPS, now: NOW });
    if (started.status !== "started") throw new Error("not started");
    await runConflictJob(host, steps().step, started.scan);
    expect(queries).toHaveLength(1);
    expect(await pairs(generationId)).toEqual(["cf-budget + cf-laptops"]);

    expect(await startConflictScan(db(), { target, principal: OPS, now: NOW + 1 })).toMatchObject({ status: "existing", scan: { status: "done" } });
    expect(await startConflictScan(db(), { target: { ...target, checkedAt: 6 }, principal: OPS, now: NOW + 1 })).toMatchObject({ status: "started" });
    expect(await startConflictScan(db(), { target, principal: HR, now: NOW + 1 })).toMatchObject({ status: "started" });
  });

  it("ends as failed when a step gives up, and keeps what it had found", async () => {
    const { generationId, host } = await library([THREE, FOUR]);
    const scan = await start(generationId);
    const { step, ran } = steps({ "conflict-screen-0": 1 });
    await runConflictJob(host, step, scan);
    expect(ran.at(-1)).toBe("conflict-fail");
    expect(await getConflictScan(db(), scan.id, NOW)).toMatchObject({ status: "failed" });
  });

  it("says it's partial when a reply can't be read or the index lost a passage", async () => {
    const { generationId, host, vectors } = await library([THREE, FOUR]);
    await runConflictJob({ ...host, model: async () => ({ text: "Sorry.", truncated: false }) }, steps().step, await start(generationId));
    expect(await latestConflictScan(db(), { target: { scope: "library", generationId }, userId: OPS.userId, now: NOW })).toMatchObject({
      status: "done",
      partial: true,
    });
    vectors.drop([...vectors.store.keys()][0]);
    const scan = await start(generationId, OPS, NOW + 1);
    await runConflictJob(host, steps().step, scan);
    expect(await getConflictScan(db(), scan.id, NOW + 1)).toMatchObject({ status: "done", partial: true });
  });
});

describe("two separate clashes between the same two passages", () => {
  const HANDBOOK = document("cf-laptops", "Every laptop is replaced after 3 years. A new one is approved by finance.");
  const BUDGET = document("cf-budget", "Every laptop is replaced after 4 years. A new one is approved by facilities.");
  const differences = (found: Array<{ difference: string }>) => found.map(({ difference }) => difference.slice(0, 17)).sort();
  const BOTH = ["Laptops: approved", "Laptops: replaced"];

  it("are two findings, each with its own words, and the pair isn't asked about again", async () => {
    const { generationId, host, prompts } = await library([HANDBOOK, BUDGET]);
    await runConflictJob(host, steps().step, await start(generationId));
    const found = await loadConflicts(db(), generationId);
    expect(found.map(({ a, b }) => [a.quote, b.quote].sort()).sort()).toEqual([
      ["approved by facilities", "approved by finance"],
      ["replaced after 3 years", "replaced after 4 years"],
    ]);
    expect(openConflicts(found, new Set())).toHaveLength(2);

    prompts.length = 0;
    await runConflictJob(host, steps().step, await start(generationId, OPS, NOW + 1));
    expect(prompts).toEqual([]);
    expect(await loadConflicts(db(), generationId)).toHaveLength(2);
  });

  it("are both put aside with their pair, whichever one the admin was looking at", async () => {
    const { generationId, host } = await library([HANDBOOK, BUDGET]);
    await runConflictJob(host, steps().step, await start(generationId));
    const found = await loadConflicts(db(), generationId);
    for (const { id } of found) {
      expect(openConflicts(found, new Set([pairIdOf(id)]))).toEqual([]);
      // As a Worker from before this change stores it, while both run.
      expect(openConflicts(found, new Set([id]))).toEqual([]);
    }
  });

  it("are both there for a pair flagged before, without a copy of the first, and stay aside if it was put aside then", async () => {
    const { generationId, host } = await library([HANDBOOK, BUDGET]);
    await runConflictJob(host, steps().step, await start(generationId));
    const [{ id }] = await loadConflicts(db(), generationId);
    // What the old Worker left: the first clash only, under the bare id of its pair, and no word of a check.
    await env.CORPUS_DB.batch([
      env.CORPUS_DB.prepare("DELETE FROM conflicts WHERE id <> ?").bind(id),
      env.CORPUS_DB.prepare("UPDATE conflicts SET id = ?").bind(pairIdOf(id)),
      env.CORPUS_DB.prepare("DELETE FROM conflict_pair_checks"),
    ]);
    await runConflictJob(host, steps().step, await start(generationId, OPS, NOW + 1));
    const found = await loadConflicts(db(), generationId);
    expect(differences(found)).toEqual(BOTH);
    expect(openConflicts(found, new Set([pairIdOf(id)]))).toEqual([]);
  });

  it("asks about the pair again when one verdict couldn't be read, and then finds the other clash", async () => {
    const { generationId, host } = await library([HANDBOOK, BUDGET]);
    const model: ConflictModel = async (request) =>
      />>> approved/.test(request.user) ? { text: "Sorry.", truncated: false } : host.model(request);
    await runConflictJob({ ...host, model }, steps().step, await start(generationId));
    expect(await loadConflicts(db(), generationId)).toHaveLength(1);
    await runConflictJob(host, steps().step, await start(generationId, OPS, NOW + 1));
    expect(differences(await loadConflicts(db(), generationId))).toEqual(BOTH);
  });

  it("asks again when the screen named a clash in words its passage doesn't have", async () => {
    const { generationId, host, prompts } = await library([HANDBOOK, BUDGET]);
    const model: ConflictModel = async (request) => {
      const reply = await host.model(request);
      return { ...reply, text: request.user.startsWith("<pair") ? reply.text.replaceAll("approved by", "signed off by") : reply.text };
    };
    await runConflictJob({ ...host, model }, steps().step, await start(generationId));
    expect(await loadConflicts(db(), generationId)).toHaveLength(1);
    prompts.length = 0;
    await runConflictJob(host, steps().step, await start(generationId, OPS, NOW + 1));
    expect(differences(await loadConflicts(db(), generationId))).toEqual(BOTH);
  });

  it("asks again when the strict check says they clash but misquotes them", async () => {
    const { generationId, host } = await library([HANDBOOK, BUDGET]);
    const model: ConflictModel = async (request) => {
      const reply = await host.model(request);
      return />>> approved/.test(request.user) ? { ...reply, text: reply.text.replace(/"quote_a":"[^"]+"/, '"quote_a":"signed off"') } : reply;
    };
    const scan = await start(generationId);
    await runConflictJob({ ...host, model }, steps().step, scan);
    expect(await getConflictScan(db(), scan.id, NOW)).toMatchObject({ status: "done", partial: true });
    await runConflictJob(host, steps().step, await start(generationId, OPS, NOW + 1));
    expect(differences(await loadConflicts(db(), generationId))).toEqual(BOTH);
  });

  it("asks again when only one could be read, though the pair was clear before its document changed", async () => {
    const budget = (scope: string) => ({ ...BUDGET, body: `${BUDGET.body}\n\n## Scope\n\n${scope}` });
    const before = await library([HANDBOOK, budget("London only.")]);
    const clear: ConflictModel = async () => ({ text: '{"clashes":[]}', truncated: false });
    await runConflictJob({ ...before.host, model: clear }, steps().step, await start(before.generationId));

    const { generationId, host } = await library([HANDBOOK, budget("Every office.")]);
    const model: ConflictModel = async (request) =>
      />>> approved/.test(request.user) ? { text: "Sorry.", truncated: false } : host.model(request);
    await runConflictJob({ ...host, model }, steps().step, await start(generationId, OPS, NOW + 1));
    expect(await loadConflicts(db(), generationId)).toHaveLength(1);
    await runConflictJob(host, steps().step, await start(generationId, OPS, NOW + 2));
    expect(differences(await loadConflicts(db(), generationId))).toEqual(BOTH);
  });

  it("aren't made of one clash quoted in other words, or from the other side", async () => {
    const { generationId } = await library([HANDBOOK, BUDGET]);
    const chunks = await env.CORPUS_DB.prepare("SELECT chunk_id FROM chunks WHERE generation_id = ?").bind(generationId).all<{ chunk_id: string }>();
    const stored = [
      ...(await loadScanPassages(db(), { generationId, principal: OPS }, "chunk_id", chunks.results.map((row) => row.chunk_id))).values(),
    ];
    const [handbook, budget] = ["cf-laptops", "cf-budget"].map((id) => stored.find(({ passage }) => passage.documentId === id)!);
    const save = (a: [StoredPassage, string], b: [StoredPassage, string]) =>
      saveConflict(db(), { a: { stored: a[0], quote: a[1] }, b: { stored: b[0], quote: b[1] }, difference: "Laptops" });
    await save([handbook, "after 3 years"], [budget, "after 4 years"]);
    const first = await loadConflicts(db(), generationId);
    await save([handbook, "Every laptop is replaced after 3 years."], [budget, "4 years"]);
    await save([budget, "replaced after 4 years"], [handbook, "3 years"]);
    expect(await loadConflicts(db(), generationId)).toEqual(first);
    // One side in common isn't the same clash.
    await save([handbook, "after 3 years"], [budget, "approved by facilities"]);
    expect(await loadConflicts(db(), generationId)).toHaveLength(2);
  });
});

describe("a pair with no clash", () => {
  it("isn't asked about again until either document changes, even outside the passage", async () => {
    const scoped = (scope: string) =>
      document("cf-lunch", `Lunch is served at noon.\n\n## Scope\n\n${scope} ${"This line only fills the section. ".repeat(80)}`);
    const { generationId, host, prompts } = await library([THREE, scoped("London only.")]);
    await runConflictJob(host, steps().step, await start(generationId));
    expect(prompts).not.toEqual([]);
    prompts.length = 0;
    await runConflictJob(host, steps().step, await start(generationId, OPS, NOW + 1));
    expect(prompts).toEqual([]);

    const same = await library([THREE, scoped("London only.")]);
    await runConflictJob(same.host, steps().step, await start(same.generationId, OPS, NOW + 2));
    expect(same.prompts).toEqual([]);
    const changed = await library([THREE, scoped("Every office.")]);
    await runConflictJob(changed.host, steps().step, await start(changed.generationId, OPS, NOW + 3));
    expect(changed.prompts.join("\n")).toContain("Lunch is served at noon.");
  });
});

describe("the same words under two headings", () => {
  const twice = (scope: string) =>
    document("cf-laptops", `Each is replaced after 3 years.\n\n## Phones\n\nEach is replaced after 3 years.\n\n## Scope\n\n${scope}`);
  /** Finds nothing wrong with the passage under Phones. */
  const phonesAreFine = (model: ConflictModel): ConflictModel => async (request, signal) => {
    if (!request.user.startsWith("<pair")) return model(request, signal);
    const user = request.user.split(/(?=<pair number=)/).filter((block) => !block.includes('section="Phones"')).join("");
    return user ? model({ ...request, user }, signal) : { text: '{"clashes":[]}', truncated: false };
  };

  it("are asked about apart: one that's clear doesn't settle the other", async () => {
    const { generationId, host } = await library([twice("London only."), FOUR]);
    const model = phonesAreFine(async (request) =>
      request.user.startsWith("<pair") ? host.model(request) : { text: "Sorry.", truncated: false },
    );
    await runConflictJob({ ...host, model }, steps().step, await start(generationId));
    expect(await loadConflicts(db(), generationId)).toEqual([]);
    await runConflictJob({ ...host, model: phonesAreFine(host.model) }, steps().step, await start(generationId, OPS, NOW + 1));
    expect(await loadConflicts(db(), generationId)).toHaveLength(1);
  });

  it("are asked about apart even when the two headings read the same", async () => {
    const renewals = document(
      "cf-laptops",
      "See below.\n\n## Phones\n\n### Renewal\n\nEach is replaced after 3 years.\n\n## Laptops\n\n### Renewal\n\nEach is replaced after 3 years.",
    );
    const { generationId, host, prompts } = await library([renewals, FOUR]);
    // The screen clears the first Renewal, and nobody can read the verdict on the second.
    let cleared = false;
    const model: ConflictModel = async (request) => {
      if (!request.user.startsWith("<pair")) return { text: "Sorry.", truncated: false };
      const reply = await host.model(request);
      const { clashes } = JSON.parse(reply.text) as { clashes: unknown[] };
      expect(clashes).toHaveLength(2);
      cleared = true;
      return { ...reply, text: JSON.stringify({ clashes: clashes.slice(1) }) };
    };
    await runConflictJob({ ...host, model }, steps().step, await start(generationId));
    expect(cleared).toBe(true);
    expect(await loadConflicts(db(), generationId)).toEqual([]);
    prompts.length = 0;
    await runConflictJob(host, steps().step, await start(generationId, OPS, NOW + 1));
    expect(prompts.join("\n").match(/section="Renewal"/g)).toHaveLength(1);
    expect(await loadConflicts(db(), generationId)).toHaveLength(1);
  });

  it("are asked about apart: a clash under one doesn't settle the other once the document changes", async () => {
    const before = await library([twice("London only."), FOUR]);
    await runConflictJob({ ...before.host, model: phonesAreFine(before.host.model) }, steps().step, await start(before.generationId));
    expect(await loadConflicts(db(), before.generationId)).toHaveLength(1);

    const { generationId, host, prompts } = await library([twice("Every office."), FOUR]);
    await runConflictJob(host, steps().step, await start(generationId, OPS, NOW + 1));
    expect(prompts.join("\n")).toContain('section="Phones"');
    expect(prompts.filter((prompt) => prompt.startsWith("<pair")).join("\n")).not.toMatch(/cf-laptops" section="Rule"/);
  });
});

describe("asking for a check", () => {
  const ask = (now: number, principal = OPS) =>
    startConflictScan(db(), { target: { scope: "library", generationId: "g-any" }, principal, now });

  it("runs one library check at a time, and only so many a day", async () => {
    expect((await ask(NOW)).status).toBe("started");
    expect((await ask(NOW + 1, HR)).status).toBe("busy");
    for (let done = 1; done < LIBRARY_SCANS_PER_DAY; done += 1) {
      await env.CORPUS_DB.prepare("UPDATE conflict_scans SET status = 'done', finished_at = 1").run();
      expect((await ask(NOW + done)).status).toBe("started");
    }
    await env.CORPUS_DB.prepare("UPDATE conflict_scans SET status = 'done', finished_at = 1").run();
    expect((await ask(NOW + 100)).status).toBe("budget");
    expect((await ask(NOW + 24 * 3_600_000)).status).toBe("started");
  });

  it("reads one whose workflow was lost as failed, and lets another start", async () => {
    await ask(NOW);
    const later = NOW + 3 * 3_600_000;
    expect(await latestConflictScan(db(), { target: { scope: "library", generationId: "g-any" }, userId: OPS.userId, now: later })).toMatchObject({ status: "failed" });
    expect((await ask(later)).status).toBe("started");
  });
});

describe("openConflicts", () => {
  it("shows a clash two overlapping passages hold once, and hides both copies when either was put aside", async () => {
    const { generationId, host } = await library([THREE, FOUR]);
    await runConflictJob(host, steps().step, await start(generationId));
    const [found] = await loadConflicts(db(), generationId);
    const copy = { ...found, id: "cf-copy", a: { ...found.a, passage: { ...found.a.passage, chunkId: "overlap" } } };
    expect(openConflicts([found, copy], new Set()).map(({ id }) => id)).toEqual([found.id]);
    expect(openConflicts([found, copy], new Set(["cf-copy"]))).toEqual([]);
  });
});
