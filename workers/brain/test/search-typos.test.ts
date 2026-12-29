import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";

import { canAccessChunk, type Principal } from "../../../src/lib/acl/access";
import type { SearchResponse } from "../../../src/lib/contracts/library";
import { stemOf } from "../../../src/lib/search/porter";
import { seededRandom } from "../../../src/test/seeded-random";
import worker from "../src";
import { seedCorpus, seedPersonas, seedPrincipals, type PersonaId } from "./seed";

const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;
const sessionEnv = { ...env, IDENTITY_MODE: "session", LOOPBACK_RUNTIME: "false", LOOPBACK_SUBJECT: "" };

async function call(path: string, cookie?: string): Promise<Response> {
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new IncomingRequest(`https://brain.internal${path}`, { headers: cookie ? { cookie } : {} }),
    sessionEnv,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

async function search(persona: PersonaId, q: string): Promise<SearchResponse> {
  const response = await call(`/search?q=${encodeURIComponent(q)}`, cookies[persona]);
  expect(response.status, q).toBe(200);
  return (await response.json()) as SearchResponse;
}

let cookies: Record<PersonaId, string>;
let generationId: string;

async function seedChat(id: string, owner: string, title: string, message: string, updatedAt: number) {
  await env.OPERATIONS_DB.batch([
    env.OPERATIONS_DB.prepare(
      `INSERT INTO conversations (id, owner_principal_id, title, created_at, updated_at) VALUES (?, ?, ?, 1, ?)`,
    ).bind(id, owner, title, updatedAt),
    env.OPERATIONS_DB.prepare(
      `INSERT INTO messages (id, conversation_id, role, content, status, created_at, updated_at)
       VALUES (?, ?, 'user', ?, 'completed', 1, 1)`,
    ).bind(`${id}-m`, id, message),
  ]);
}

beforeAll(async () => {
  await seedPrincipals();
  cookies = await seedPersonas();
  generationId = (await seedCorpus()).generationId;
});

async function insertPublicDoc(id: string, title: string, content: string, generation = generationId) {
  await env.CORPUS_DB.batch([
    env.CORPUS_DB.prepare(
      `INSERT INTO document_catalog (document_id, generation_id, title, access_scope, chunk_count, file_name, updated_at)
       VALUES (?, ?, ?, 'public', 1, 'x.md', 1)`,
    ).bind(id, generation, title),
    env.CORPUS_DB.prepare(
      `INSERT INTO chunks (chunk_id, document_id, document_version_id, generation_id, heading, chunk_index, content,
         start_offset, end_offset, content_digest, vector_id, acl_group, access_scope, metadata, created_at)
       VALUES (?, ?, 'v', ?, 'H', 0, ?, 0, 4, 'd', ?, ?, 'public', '{}', 1)`,
    ).bind(`chunk-${generation}-${id}`, id, generation, content, `vec-${generation}-${id}`, "a".repeat(32)),
    env.CORPUS_DB.prepare(
      `INSERT INTO document_bodies (document_id, generation_id, body, reconstructed) VALUES (?, ?, ?, 0)`,
    ).bind(id, generation, content),
  ]);
}

describe("typo correction", () => {
  const ids = (result: SearchResponse) => result.documents.map((d) => d.id);

  it("searches the closest readable word when the typed words find nothing, and says so", async () => {
    await insertPublicDoc("doc-typo-leave", "Vparental guide", "Vparental vleave lasts (sixteen) weeks.");
    const result = await search("member-maya", "vparentel qqqqzzzz");
    expect(result.correctedQuery).toBe("vparental qqqqzzzz");
    expect(ids(result)[0]).toBe("doc-typo-leave");
    expect(result.documents[0].titleMatches).toEqual([[0, 9]]);
    // A word next to punctuation counts too.
    expect((await search("member-maya", "sixtean")).correctedQuery).toBe("sixteen");
    // A corrected search covers the person's chats as well.
    await seedChat("c-maya-typo", "member-maya", "Vparental question", "when", 50);
    expect((await search("member-maya", "vparentel")).chats.map((c) => c.id)).toEqual(["c-maya-typo"]);
  });

  it("keeps what the typed words find, and only offers the correction", async () => {
    await insertPublicDoc("doc-offer", "Woverride guide", "Woverride the wleave rule.");
    const typed = await search("member-maya", "woveride wleave");
    const exact = (await (await call("/search?q=woveride%20wleave&exact=1", cookies["member-maya"])).json()) as SearchResponse;
    expect(ids(exact)).toEqual(["doc-offer"]);
    expect(typed).toEqual({ ...exact, suggestedQuery: "woverride wleave" });
    // A chat is a result too, whatever it misspells.
    await seedChat("c-maya-own-typo", "member-maya", "Pasword reset", "help", 51);
    const own = await search("member-maya", "pasword");
    expect(own.chats.map((c) => c.id)).toEqual(["c-maya-own-typo"]);
    expect(own).toMatchObject({ documents: [], suggestedQuery: "password" });
    expect(own.correctedQuery).toBeUndefined();
  });

  it("takes no word from another generation, neither to suggest nor as known", async () => {
    await env.CORPUS_DB.prepare(
      `INSERT INTO corpus_generations (id, state, created_at, updated_at) VALUES ('gen-typo-draft', 'draft', 1, 1)`,
    ).run();
    // The same readable document in both generations; only its draft holds the word, in each place words come from.
    await insertPublicDoc("doc-two-gens", "Plain guide", "Plain text.");
    await insertPublicDoc("doc-two-gens", "Ytitleword", "Ybodyword here.", "gen-typo-draft");
    for (const q of ["ytitlewurd", "ybodywurd"]) {
      expect(await search("member-maya", q), q).toEqual({ chats: [], documents: [] });
    }
    // Nor does a typo in the draft make the word known: it's still corrected to the active one's spelling.
    await insertPublicDoc("doc-typo-gens", "Wtitleword", "Wbodyword here.");
    await insertPublicDoc("doc-typo-gens", "Wtitlewurd", "Wbodywurd here.", "gen-typo-draft");
    expect((await search("member-maya", "wtitlewurd")).correctedQuery).toBe("wtitleword");
    expect((await search("member-maya", "wbodywurd")).correctedQuery).toBe("wbodyword");
    // The same words count once they're in the active one.
    await insertPublicDoc("doc-now-active", "Ytitleword", "Ybodyword here.");
    expect((await search("member-maya", "ytitlewurd")).correctedQuery).toBe("ytitleword");
    expect((await search("member-maya", "ybodywurd")).correctedQuery).toBe("ybodyword");
  });

  it("leaves a search alone when every word matches, when asked to, and when its words can't be typos", async () => {
    for (const q of ["password", "passw", "passwords manager", "passward&exact=1", "P1 2027", "BW-PASWORD-2027", "qqqqzzzz"]) {
      const response = await call(`/search?q=${q.replaceAll(" ", "%20")}`, cookies["member-maya"]);
      expect(Object.keys((await response.json()) as object), q).toEqual(["chats", "documents"]);
    }
  });

  it("runs no further corpus query when the words match or can't be typos", async () => {
    const prepared: string[] = [];
    const counting = new Proxy(env.CORPUS_DB, {
      get(target, key) {
        if (key === "prepare") {
          return (sql: string) => {
            prepared.push(sql);
            return target.prepare(sql);
          };
        }
        const value = Reflect.get(target, key) as unknown;
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const count = async (q: string) => {
      prepared.length = 0;
      const ctx = createExecutionContext();
      const response = await worker.fetch(
        new IncomingRequest(`https://brain.internal/search?q=${encodeURIComponent(q)}`, {
          headers: { cookie: cookies["member-maya"] },
        }),
        { ...sessionEnv, CORPUS_DB: counting },
        ctx,
      );
      await waitOnExecutionContext(ctx);
      expect(response.status).toBe(200);
      return prepared.length;
    };
    // The active generation, the catalog and the passages. "managers" matches "manager" by its stem alone.
    expect(await count("password")).toBe(3);
    expect(await count("managers password")).toBe(3);
    expect(await count("SCORM 2027")).toBe(3);
    expect(await count("passward")).toBeGreaterThan(3);
  });

  it("marks the word a stem matched in the snippet", async () => {
    await insertPublicDoc("doc-stem", "Stem guide", "Zrunning the job takes a day.");
    const hit = (await search("member-maya", "zruns")).documents.find((d) => d.id === "doc-stem")!;
    expect(hit.snippet!.matches).toEqual([[0, 8]]);
    expect(hit.passage!.matches).toEqual([[0, 8]]);
  });

  it("stems as the index does", async () => {
    const words = (
      "caresses ponies ties caress cats feed agreed plastered bled motoring sing conflated troubled sized hopping tanned " +
      "falling hissing fizzed failing filing happy sky relational conditional rational valency digitizer conformably " +
      "radically differently analogously vietnamization predication operator feudalism decisiveness hopefulness " +
      "callousness formality sensitivity sensibility triplicate formative formalize electricity electrical goodness " +
      "revival allowance inference airliner gyroscopic adjustable defensible irritant replacement adjustment dependent " +
      "adoption homologous communism activate effective bowdlerize probate rate cease controlling roll eyes yes " +
      "employees policies reimbursement caf\u00e9s is as geology archaeology snowing boxed played"
    ).split(" ");
    await env.CORPUS_DB.batch([
      env.CORPUS_DB.prepare(`CREATE VIRTUAL TABLE stem_probe USING fts5(word, tokenize='porter unicode61')`),
      env.CORPUS_DB.prepare(`CREATE VIRTUAL TABLE stem_probe_terms USING fts5vocab('stem_probe', 'instance')`),
      env.CORPUS_DB.prepare(`INSERT INTO stem_probe(rowid, word) SELECT key, value FROM json_each(?)`).bind(JSON.stringify(words)),
    ]);
    const { results } = await env.CORPUS_DB.prepare(`SELECT doc, term FROM stem_probe_terms ORDER BY doc`).all<{ doc: number; term: string }>();
    expect(words.map((word) => [word, stemOf(word)])).toEqual(results.map(({ doc, term }) => [words[doc], term]));
  });

  // One test per person and topic, so no single one comes near the time limit on a slow runner.
  describe("only ever suggests a word from a readable document, and answers as if the others didn't exist", () => {
    const random = seededRandom(47);
    const principals = ["member-maya", "member-priya", "member-jordan"] as const;
    const readers: Record<PersonaId, Principal> = {
      "member-maya": { userId: "member-maya", roles: ["standard"], departments: ["engineering"] },
      "member-priya": { userId: "member-priya", roles: ["standard"], departments: ["support"] },
      "member-jordan": { userId: "member-jordan", roles: ["admin"], departments: ["operations"] },
    };
    const randomGrant = () => {
      const scope = random.pick(["public", "department", "role", "private"] as const);
      return {
        scope,
        roles: scope === "role" ? [random.pick(["standard", "admin", "manager"])] : [],
        departments: scope === "department" ? ["engineering", "support", "operations"].filter(() => random.chance(0.4)) : [],
        owner: scope === "private" ? random.pick(principals) : "",
      };
    };
    // Each topic has near twins, one per document, so a typo is close to words of readable and unreadable documents.
    const topics = ["xbudgetary", "xcontracts", "xseverance", "xpayrolls"];
    const docs = Array.from({ length: 24 }, (_, i) => {
      const topic = topics[i % topics.length];
      const at = 3 + Math.floor(i / topics.length);
      const word = `${topic.slice(0, at)}q${topic.slice(at + 1)}`;
      const catalog = randomGrant();
      // Some have a second passage under other grants: readable only when both pass.
      const second = random.chance(0.3) ? randomGrant() : catalog;
      return { id: `doc-typo-prop-${i}`, topic, word, place: random.pick(["title", "headings", "body"] as const), grants: [catalog, second] };
    });
    const insert = (doc: (typeof docs)[number]) => {
      const acl = (grant: ReturnType<typeof randomGrant>) => [
        grant.scope,
        JSON.stringify(grant.roles),
        JSON.stringify(grant.departments),
        JSON.stringify(grant.owner ? { owner_user_id: grant.owner } : {}),
      ];
      return [
        env.CORPUS_DB.prepare(
          `INSERT INTO document_catalog (document_id, generation_id, title, headings_json, access_scope, allowed_roles,
             allowed_departments, metadata, chunk_count, file_name, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 2, 'p.md', 1)`,
        ).bind(
          doc.id,
          generationId,
          doc.place === "title" ? `Guide ${doc.word}` : "Guide",
          JSON.stringify(doc.place === "headings" ? [doc.word] : []),
          ...acl(doc.grants[0]),
        ),
        env.CORPUS_DB.prepare(
          `INSERT INTO document_bodies (document_id, generation_id, body, reconstructed) VALUES (?, ?, 'text', 0)`,
        ).bind(doc.id, generationId),
        ...doc.grants.map((grant, index) =>
          env.CORPUS_DB.prepare(
            `INSERT INTO chunks (chunk_id, document_id, document_version_id, generation_id, heading, chunk_index, content,
               start_offset, end_offset, content_digest, vector_id, acl_group, access_scope, allowed_roles,
               allowed_departments, metadata, created_at)
             VALUES (?, ?, 'v', ?, 'Body', ?, ?, 0, 1, 'd', ?, ?, ?, ?, ?, ?, 1)`,
          ).bind(
            `${doc.id}-c${index}`,
            doc.id,
            generationId,
            index,
            doc.place === "body" ? `Some ${doc.word}, here.` : "Some text here.",
            `vec-${doc.id}-c${index}`,
            "c".repeat(32),
            ...acl(grant),
          ),
        ),
      ];
    };
    beforeAll(async () => {
      await env.CORPUS_DB.batch(docs.flatMap(insert));
    });

    let corrected = 0;
    let offered = 0;
    let hidden = 0;
    const cases = principals.flatMap((persona) => topics.map((topic) => ({ persona, topic })));
    it.each(cases)("holds for $persona searching $topic", async ({ persona, topic }) => {
      const readable = docs.filter((doc) =>
        doc.grants.every(
          (grant) =>
            canAccessChunk(readers[persona], {
              accessScope: grant.scope,
              allowedRoles: grant.roles,
              allowedDepartments: grant.departments,
              metadata: grant.owner ? { owner_user_id: grant.owner } : {},
            }).allowed,
        ),
      );
      const unreadable = docs.filter((doc) => !readable.includes(doc));
      // The topic itself is a typo of every twin; an unreadable document's own word is the sharpest probe.
      // With a word that matches, the same typo is offered instead of searched.
      const own = unreadable.filter((doc) => doc.topic === topic);
      const queries = [topic, `${topic} handbook`, ...own.map((doc) => doc.word)];
      const ask = () => Promise.all(queries.map((q) => search(persona, q)));
      const before = await ask();
      for (const [index, result] of before.entries()) {
        const label = `${persona}: ${queries[index]}`;
        const suggestion = result.correctedQuery ?? result.suggestedQuery;
        if (suggestion === undefined) continue;
        if (result.suggestedQuery) offered += 1;
        else corrected += 1;
        expect(readable.map((doc) => doc.word), label).toContain(suggestion.replace(" handbook", ""));
      }
      hidden += own.length;
      // Every document this person can't read goes, whatever its topic.
      const list = JSON.stringify(unreadable.map((doc) => doc.id));
      await env.CORPUS_DB.batch(
        ["chunks", "document_bodies", "document_catalog"].map((table) =>
          env.CORPUS_DB.prepare(`DELETE FROM ${table} WHERE document_id IN (SELECT value FROM json_each(?))`).bind(list),
        ),
      );
      try {
        expect(await ask(), persona).toEqual(before);
      } finally {
        await env.CORPUS_DB.batch(unreadable.flatMap(insert));
      }
    });

    // Runs after the cases above: the grants give both kinds, so the property isn't empty.
    it("covers corrected, offered and hidden words", () => {
      expect(corrected).toBeGreaterThan(10);
      expect(offered).toBeGreaterThan(5);
      expect(hidden).toBeGreaterThan(10);
    });
  });
});
