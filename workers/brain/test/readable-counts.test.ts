import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import {
  countActiveDocuments,
  countReadable,
  countReadableActiveDocuments,
  countReadableDocuments,
  loadReadableCorpus,
  withoutPrivate,
  type Principal,
} from "../../../src/lib/acl/access";
import { seededRandom, type SeededRandom } from "../../../src/test/seeded-random";

/**
 * Differential proof for the in-memory readable count: over generated corpora, `countReadable` over one
 * `loadReadableCorpus` read equals `countReadableDocuments`, the SQL predicate, run on this real D1 SQLite.
 */

const DEPARTMENTS = ["engineering", "support", "hr", "finance"];
const ROLES = ["standard", "manager", "finance_manager", "admin", "operator"];
const USERS = ["user-a", "user-b", "user-c"];
const SCOPES = ["public", "department", "role", "private"];
const ODD_SCOPES = ["Public", "secret", "", " role"];

const subset = (random: SeededRandom, items: string[], max: number) =>
  Array.from({ length: random.int(0, max) }, () => random.pick(items));

/** A department or role list: usually canonical, sometimes valid JSON of an odd shape the predicate still reads. */
function list(random: SeededRandom, vocabulary: string[], corrupt: boolean): string {
  if (corrupt && random.chance(0.25)) {
    // Malformed, or JSON5 that SQLite parses but json_valid() refuses: the in-memory count must fail loud.
    return random.pick(["not json", `["${vocabulary[0]}"`, `['${vocabulary[1]}']`, "", "[1,]"]);
  }
  if (random.chance(0.3)) {
    const value = random.pick(vocabulary);
    return random.pick([
      "[]",
      JSON.stringify({ any: value }),
      JSON.stringify(value),
      JSON.stringify([value, 5, null, true]),
      JSON.stringify([[value]]),
      JSON.stringify([{ any: value }]),
      JSON.stringify([JSON.stringify([value])]),
      "[5]",
      "null",
      "{}",
    ]);
  }
  return JSON.stringify(subset(random, vocabulary, 3));
}

function metadata(random: SeededRandom, corrupt: boolean): string {
  if (corrupt && random.chance(0.25)) {
    return random.pick(["not json", "{owner_user_id:'user-a'}", '{"owner_user_id":"user-a"']);
  }
  return random.pick([
    "{}",
    JSON.stringify({ owner_user_id: random.pick(USERS) }),
    JSON.stringify({ owner_user_id: random.pick(USERS), title: "x" }),
    JSON.stringify({ owner_user_id: "" }),
    JSON.stringify({ owner_user_id: 5 }),
    JSON.stringify({ owner_user_id: null }),
    JSON.stringify({ owner_user_id: [random.pick(USERS)] }),
    JSON.stringify({ other: random.pick(USERS) }),
    JSON.stringify(random.pick(USERS)),
    "[]",
  ]);
}

type Acl = { scope: string; roles: string; departments: string; metadata: string };

function acl(random: SeededRandom, corrupt: boolean): Acl {
  return {
    scope: random.chance(0.1) ? random.pick(ODD_SCOPES) : random.pick(SCOPES),
    roles: list(random, ROLES, corrupt),
    departments: list(random, DEPARTMENTS, corrupt),
    metadata: metadata(random, corrupt),
  };
}

/** Values only an odd list element can match: a number, true, or a nested array or object as its JSON text. */
const oddGrants = (vocabulary: string[]) => ["5", "1", "null", ...vocabulary.flatMap((value) => [`["${value}"]`, `{"any":"${value}"}`])];

function principal(random: SeededRandom): Principal {
  const grants = (vocabulary: string[]) =>
    random.chance(0.2) ? [...subset(random, vocabulary, 2), random.pick(oddGrants(vocabulary))] : subset(random, vocabulary, 3);
  return {
    userId: random.chance(0.8) ? random.pick(USERS) : random.pick(["", "someone-else"]),
    roles: grants(ROLES),
    departments: grants(DEPARTMENTS),
  };
}

let chunkSerial = 0;

/** Writes one generated corpus under `generationId`, with noise under another generation, and makes it active. */
async function seedGenerated(random: SeededRandom, generationId: string, noiseId: string, corrupt: boolean): Promise<void> {
  const db = env.CORPUS_DB;
  const statements: D1PreparedStatement[] = [];
  const catalog = (generation: string, documentId: string, row: Acl) =>
    db
      .prepare(
        `INSERT INTO document_catalog (document_id, generation_id, title, access_scope, allowed_roles, allowed_departments,
           metadata, chunk_count, file_name, updated_at) VALUES (?, ?, 'T', ?, ?, ?, ?, 0, 'f.md', 1)`,
      )
      .bind(documentId, generation, row.scope, row.roles, row.departments, row.metadata);
  const chunk = (generation: string, documentId: string, row: Acl) => {
    chunkSerial += 1;
    return db
      .prepare(
        `INSERT INTO chunks (chunk_id, document_id, document_version_id, generation_id, heading, chunk_index, content,
           start_offset, end_offset, content_digest, vector_id, acl_group, access_scope, allowed_roles,
           allowed_departments, metadata, created_at)
         VALUES (?, ?, 'v', ?, 'h', 0, 'text', 0, 4, 'd', ?, ?, ?, ?, ?, ?, 1)`,
      )
      .bind(
        `rc-chunk-${chunkSerial}`,
        documentId,
        generation,
        `rc-vector-${chunkSerial}`,
        "0".repeat(32),
        row.scope,
        row.roles,
        row.departments,
        row.metadata,
      );
  };
  const body = (generation: string, documentId: string) =>
    db.prepare(`INSERT INTO document_bodies (document_id, generation_id, body) VALUES (?, ?, 'body')`).bind(documentId, generation);

  const documents = random.int(0, 9);
  for (let index = 0; index < documents; index += 1) {
    const documentId = `rc-doc-${index}`;
    const documentAcl = acl(random, corrupt);
    if (random.chance(0.9)) {
      statements.push(catalog(generationId, documentId, documentAcl));
    }
    if (random.chance(0.85)) {
      statements.push(body(generationId, documentId));
    }
    const chunks = random.pick([0, 1, 1, 2, 3, 5]);
    for (let k = 0; k < chunks; k += 1) {
      // Most chunks carry their document's ACL; the rest make mixed documents.
      statements.push(chunk(generationId, documentId, random.chance(0.6) ? documentAcl : acl(random, corrupt)));
    }
    // The same document in another generation, possibly corrupt: never read for the active one.
    if (random.chance(0.4)) {
      const noise = acl(random, true);
      statements.push(catalog(noiseId, documentId, noise), body(noiseId, documentId), chunk(noiseId, documentId, noise));
    }
  }
  statements.push(
    db
      .prepare(`INSERT INTO corpus_state (singleton, active_generation_id) VALUES (1, ?)
                ON CONFLICT(singleton) DO UPDATE SET active_generation_id = excluded.active_generation_id`)
      .bind(generationId),
  );
  await db.batch(statements);
}

async function clear(): Promise<void> {
  const db = env.CORPUS_DB;
  await db.batch([
    db.prepare(`DELETE FROM chunks WHERE chunk_id LIKE 'rc-%'`),
    db.prepare(`DELETE FROM document_catalog WHERE document_id LIKE 'rc-%'`),
    db.prepare(`DELETE FROM document_bodies WHERE document_id LIKE 'rc-%'`),
  ]);
}

async function settle<T>(work: () => Promise<T> | T): Promise<{ value: T } | { error: string }> {
  try {
    return { value: await work() };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

/** Documents with chunks, without those that hold a private row, except where every private row is `viewerId`'s own. */
async function documentsInTotal(generationId: string, viewerId: string): Promise<number> {
  type Row = { document_id: string; access_scope: string; metadata: string };
  const read = async (table: string) =>
    (await env.CORPUS_DB.prepare(`SELECT document_id, access_scope, metadata FROM ${table} WHERE generation_id = ?`).bind(generationId).all<Row>()).results;
  const chunks = await read("chunks");
  const rows = [...chunks, ...(await read("document_catalog"))];
  const own = (row: Row) => viewerId !== "" && (JSON.parse(row.metadata) as { owner_user_id?: unknown }).owner_user_id === viewerId;
  return [...new Set(chunks.map((row) => row.document_id))].filter((id) =>
    rows.every((row) => row.document_id !== id || row.access_scope !== "private" || own(row)),
  ).length;
}

const CASES = 150;
const PRINCIPALS_PER_CASE = 12;
/** About 1,800 real D1 comparisons per property: seconds on a laptop, more on a CI runner. */
const PROPERTY_TIMEOUT_MS = 60_000;

describe("countReadable over loadReadableCorpus equals the SQL predicate", () => {
  it("on valid ACL data: every count equals the oracle, the one-statement count too, and nothing throws", async () => {
    let compared = 0;
    let nonZero = 0;
    for (let seed = 1; seed <= CASES; seed += 1) {
      const random = seededRandom(seed);
      const generationId = `rc-gen-${seed}`;
      await clear();
      await seedGenerated(random, generationId, `rc-noise-${seed}`, false);
      const corpus = await loadReadableCorpus(env.CORPUS_DB);
      expect(corpus.activeDocuments, `seed ${seed}`).toBe(await documentsInTotal(generationId, ""));
      for (const viewerId of [USERS[0], ""]) {
        const { activeDocuments } = await countActiveDocuments(env.CORPUS_DB, viewerId);
        expect(activeDocuments, `seed ${seed}, viewer ${viewerId}`).toBe(await documentsInTotal(generationId, viewerId));
      }
      for (let p = 0; p < PRINCIPALS_PER_CASE; p += 1) {
        const asker = principal(random);
        const oracle = await countReadableDocuments(env.CORPUS_DB, generationId, asker);
        expect(countReadable(corpus, asker), `seed ${seed}, ${JSON.stringify(asker)}`).toBe(oracle);
        expect(await countReadableActiveDocuments(env.CORPUS_DB, asker), `seed ${seed}`).toBe(oracle);
        // No "62 of 61": each count stays within the total it's shown with, in People and in the admin's own Settings.
        expect(countReadable(corpus, { ...asker, ...withoutPrivate(asker) }), `seed ${seed}`).toBeLessThanOrEqual(corpus.activeDocuments);
        const own = await countActiveDocuments(env.CORPUS_DB, asker.userId);
        expect(oracle, `seed ${seed}, ${JSON.stringify(asker)}`).toBeLessThanOrEqual(own.activeDocuments);
        compared += 1;
        nonZero += oracle > 0 ? 1 : 0;
      }
    }
    // The generator must reach both outcomes, or the comparison proves little.
    expect(compared).toBe(CASES * PRINCIPALS_PER_CASE);
    expect(nonZero).toBeGreaterThan(compared / 4);
    expect(nonZero).toBeLessThan(compared);
  }, PROPERTY_TIMEOUT_MS);

  it("on malformed ACL fields: the load never fails, and the count fails loud wherever the SQL does", async () => {
    let oracleErrors = 0;
    let agreed = 0;
    for (let seed = 1001; seed <= 1000 + CASES; seed += 1) {
      const random = seededRandom(seed);
      const generationId = `rc-gen-${seed}`;
      await clear();
      await seedGenerated(random, generationId, `rc-noise-${seed}`, true);
      const corpus = await loadReadableCorpus(env.CORPUS_DB);
      for (let p = 0; p < PRINCIPALS_PER_CASE; p += 1) {
        const asker = principal(random);
        const oracle = await settle(() => countReadableDocuments(env.CORPUS_DB, generationId, asker));
        const memory = await settle(() => countReadable(corpus, asker));
        const label = `seed ${seed}, ${JSON.stringify(asker)}`;
        if ("error" in oracle) {
          oracleErrors += 1;
          expect(oracle.error, label).toMatch(/malformed JSON/);
          expect(memory, label).toMatchObject({ error: expect.stringMatching(/not valid JSON/) });
        } else if ("value" in memory) {
          // Never a different number: in memory it is the oracle's count or an error, never a wrong count.
          expect(memory.value, label).toBe(oracle.value);
          agreed += 1;
        }
      }
    }
    expect(oracleErrors).toBeGreaterThan(0);
    expect(agreed).toBeGreaterThan(0);
  }, PROPERTY_TIMEOUT_MS);

  it("reads odd but valid list shapes exactly as the SQL does", async () => {
    // [allowed_departments, the asker's department, what the SQL predicate reads]
    const examples: Array<[string, string, number]> = [
      ['[["hr"]]', '["hr"]', 1],
      ['[{"any":"hr"}]', '{"any":"hr"}', 1],
      ['{"any":"hr"}', "hr", 1],
      ['"hr"', "hr", 1],
      ["[5]", "5", 0],
      ["[true]", "1", 0],
      ["[null]", "null", 0],
      ['[["hr"]]', "hr", 0],
    ];
    const db = env.CORPUS_DB;
    for (const [index, [departments, department, expected]] of examples.entries()) {
      const generationId = `rc-odd-${index}`;
      await clear();
      await db.batch([
        db
          .prepare(
            `INSERT INTO document_catalog (document_id, generation_id, title, access_scope, allowed_roles, allowed_departments,
               metadata, chunk_count, file_name, updated_at) VALUES ('rc-odd', ?, 'T', 'department', '[]', ?, '{}', 1, 'f.md', 1)`,
          )
          .bind(generationId, departments),
        db.prepare(`INSERT INTO document_bodies (document_id, generation_id, body) VALUES ('rc-odd', ?, 'body')`).bind(generationId),
        db
          .prepare(
            `INSERT INTO chunks (chunk_id, document_id, document_version_id, generation_id, heading, chunk_index, content,
               start_offset, end_offset, content_digest, vector_id, acl_group, access_scope, allowed_roles,
               allowed_departments, metadata, created_at)
             VALUES (?, 'rc-odd', 'v', ?, 'h', 0, 'text', 0, 4, 'd', ?, ?, 'department', '[]', ?, '{}', 1)`,
          )
          .bind(`rc-chunk-odd-${index}`, generationId, `rc-vector-odd-${index}`, "0".repeat(32), departments),
        db.prepare(`UPDATE corpus_state SET active_generation_id = ? WHERE singleton = 1`).bind(generationId),
      ]);
      const asker = { userId: "user-a", roles: [], departments: [department] };
      const label = `${departments} read by ${department}`;
      expect(await countReadableDocuments(db, generationId, asker), label).toBe(expected);
      expect(countReadable(await loadReadableCorpus(db), asker), label).toBe(expected);
    }
  });

  it("the uploaded count leaves out what a connector synced", async () => {
    const db = env.CORPUS_DB;
    await clear();
    const kinds = { "rc-up": "upload", "rc-git": "github", "rc-drive": "http" };
    await db.batch(
      Object.entries(kinds).flatMap(([id, kind], index) => [
        db.prepare(`INSERT INTO sources (id, kind, display_name, config_json, created_at) VALUES (?, ?, 'S', '{}', 1)`).bind(id, kind),
        db.prepare(`INSERT INTO documents (id, source_id, path, access_scope, created_at) VALUES (?, ?, 'p', 'public', 1)`).bind(id, id),
        // Two chunks each: documents are counted, not chunks.
        ...[0, 1].map((k) =>
          db
            .prepare(
              `INSERT INTO chunks (chunk_id, document_id, document_version_id, generation_id, heading, chunk_index, content,
                 start_offset, end_offset, content_digest, vector_id, acl_group, access_scope, allowed_roles,
                 allowed_departments, metadata, created_at)
               VALUES (?, ?, 'v', 'rc-kinds', 'h', ?, 'text', 0, 4, 'd', ?, ?, 'public', '[]', '[]', '{}', 1)`,
            )
            .bind(`rc-kind-${index}-${k}`, id, k, `rc-kind-vector-${index}-${k}`, "0".repeat(32)),
        ),
      ]),
    );
    await db.prepare(`UPDATE corpus_state SET active_generation_id = 'rc-kinds' WHERE singleton = 1`).run();
    expect(await countActiveDocuments(db, "user-a")).toEqual({ activeDocuments: 3, uploadedDocuments: 1 });
  });

  it("with no active generation every count is 0", async () => {
    await clear();
    await env.CORPUS_DB.prepare(`UPDATE corpus_state SET active_generation_id = NULL WHERE singleton = 1`).run();
    const corpus = await loadReadableCorpus(env.CORPUS_DB);
    expect(corpus).toEqual({ activeDocuments: 0, documents: [] });
    expect(await countActiveDocuments(env.CORPUS_DB, "user-a")).toEqual({ activeDocuments: 0, uploadedDocuments: 0 });
    const asker = { userId: "user-a", roles: ["manager"], departments: ["hr"] };
    expect(countReadable(corpus, asker)).toBe(0);
    expect(await countReadableActiveDocuments(env.CORPUS_DB, asker)).toBe(0);
  });
});
