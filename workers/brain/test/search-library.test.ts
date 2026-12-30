import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";

import type { LibraryMatchesResponse, LibraryResponse, SearchResponse } from "../../../src/lib/contracts/library";
import { brightwellSeedDocuments } from "../../../src/lib/eval/brightwell-seed";
import { searchTerms } from "../../../src/lib/search/match";
import { promoteGeneration } from "../../../src/lib/store/corpus-d1";
import { seedCorpusDocuments } from "../../../src/lib/store/corpus-seed";
import { findDocumentsByContent } from "../../../src/lib/store/library-queries";
import worker from "../src";
import { seedCorpus, seedPersonas, seedPrincipals, type PersonaId } from "./seed";

const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;
const sessionEnv = { ...env, IDENTITY_MODE: "session", LOOPBACK_RUNTIME: "false", LOOPBACK_SUBJECT: "" };

async function get<T>(path: string, persona: PersonaId): Promise<T> {
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new IncomingRequest(`https://brain.internal${path}`, { headers: { cookie: cookies[persona] } }),
    sessionEnv,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  expect(response.status, path).toBe(200);
  return (await response.json()) as T;
}

let cookies: Record<PersonaId, string>;

const matches = (persona: PersonaId, q: string) =>
  get<LibraryMatchesResponse>(`/search?q=${encodeURIComponent(q)}&for=library`, persona);

describe("GET /search?for=library", () => {
  beforeAll(async () => {
    await seedPrincipals();
    cookies = await seedPersonas();
    await seedCorpus();
  });

  it("finds a document by words in its body, with the section and snippet, and nothing else from Cmd+K", async () => {
    const result = await matches("member-maya", "password manager");
    expect(Object.keys(result)).toEqual(["documents"]);
    const hit = result.documents.find((match) => match.id === "doc-public-security")!;
    expect(hit.section).toBe("Passwords");
    expect(hit.snippet!.text).toBe("Use a password manager for every account.");
  });

  it("needs every searched word", async () => {
    expect((await matches("member-maya", "password zeppelin")).documents).toEqual([]);
  });

  it("never names a document outside the asker's library", async () => {
    for (const persona of ["member-maya", "member-priya"] as const) {
      const readable = new Set((await get<LibraryResponse>("/library", persona)).documents.map((d) => d.id));
      for (const q of ["the", "runbook", "policy", "salary", "incident"]) {
        for (const hit of (await matches(persona, q)).documents) expect(readable, `${persona} ${q}`).toContain(hit.id);
      }
    }
  });
});

describe("Library search over the Brightwell corpus", () => {
  const reader = { userId: "member-search", roles: [], departments: [] };
  let generationId: string;

  beforeAll(async () => {
    const seeded = await seedCorpusDocuments({ db: env.CORPUS_DB, documents: brightwellSeedDocuments() });
    await promoteGeneration(env.CORPUS_DB, seeded.generationId);
    generationId = seeded.generationId;
  });

  it("lists the remote work policy for \"work from home\"", async () => {
    const found = await findDocumentsByContent(env.CORPUS_DB, generationId, reader, searchTerms("work from home"));
    expect(found.map((match) => match.id)).toContain("bw_hr_hybrid_and_remote_work_policy");
  });

  it("is not stopped at the eight Cmd+K shows", async () => {
    const found = await findDocumentsByContent(env.CORPUS_DB, generationId, reader, searchTerms("policy"));
    expect(found.length).toBeGreaterThan(8);
  });
});
