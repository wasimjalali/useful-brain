import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";

import { brightwellSeedDocuments } from "../../../src/lib/eval/brightwell-seed";
import { searchTerms } from "../../../src/lib/search/match";
import { promoteGeneration } from "../../../src/lib/store/corpus-d1";
import { seedCorpusDocuments } from "../../../src/lib/store/corpus-seed";
import { searchDocuments } from "../../../src/lib/store/library-queries";

/** A person who reads only what everyone can: the policy these searches want is public. */
const reader = { userId: "member-search", roles: [], departments: [] };
const POLICY = "Hybrid and Remote Work Policy";

let generationId: string;

beforeAll(async () => {
  const seeded = await seedCorpusDocuments({ db: env.CORPUS_DB, documents: brightwellSeedDocuments() });
  await promoteGeneration(env.CORPUS_DB, seeded.generationId);
  generationId = seeded.generationId;
});

const titles = async (query: string) =>
  (await searchDocuments(env.CORPUS_DB, generationId, reader, searchTerms(query), [])).documents.map(
    (document) => document.title,
  );

describe("document search on a whole question, over the Brightwell corpus", () => {
  it.each(["work from home", "How many days can I work from home each week, and who has to approve it?"])(
    "puts the remote work policy first for %j",
    async (query) => {
      expect((await titles(query))[0]).toBe(POLICY);
    },
  );

  it("still finds something for a query of everyday words only", async () => {
    expect((await titles("how many can each have")).length).toBeGreaterThan(0);
  });
});
