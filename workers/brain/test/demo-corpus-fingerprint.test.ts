import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import fingerprintSql from "../../../scripts/demo-corpus-fingerprint.sql?raw";
import { promoteGeneration } from "../../../src/lib/store/corpus-d1";
import { seedCorpusDocuments, type SeedDocumentInput } from "../../../src/lib/store/corpus-seed";

const LEAVE: SeedDocumentInput = {
  documentId: "bw_hr_leave",
  title: "Leave Policy",
  sourceName: "Leave Policy",
  sourcePath: "brightwell/hr/leave.md",
  accessScope: "public",
  allowedRoles: [],
  allowedDepartments: [],
  body: "# Leave Policy\n\nEmployees get 25 days of leave a year.",
  metadata: { department: "hr", effective_date: "2026-01-01" },
};
const RETURNS: SeedDocumentInput = { ...LEAVE, documentId: "bw_hr_returns", title: "Returns", sourcePath: "brightwell/hr/returns.md" };

/** Seeds and promotes a new generation, then reads the fingerprint the deploy compares. */
async function fingerprintOf(documents: SeedDocumentInput[], now: number): Promise<string[]> {
  const { generationId } = await seedCorpusDocuments({ db: env.CORPUS_DB, documents, now });
  await promoteGeneration(env.CORPUS_DB, generationId);
  const { results } = await env.CORPUS_DB.prepare(fingerprintSql).all<{ line: string }>();
  return results.map((row) => row.line);
}

describe("demo corpus fingerprint", () => {
  it("is the same for two builds of the same documents and changes with anything a reader sees", async () => {
    const first = await fingerprintOf([LEAVE, RETURNS], 1_000);
    expect(first.length).toBeGreaterThanOrEqual(6);
    expect(await fingerprintOf([LEAVE, RETURNS], 2_000)).toEqual(first);

    const changes: Array<[string, SeedDocumentInput[]]> = [
      ["body", [{ ...LEAVE, body: LEAVE.body.replace("25", "30") }, RETURNS]],
      ["title", [{ ...LEAVE, title: "Time Off Policy" }, RETURNS]],
      ["date", [{ ...LEAVE, metadata: { ...LEAVE.metadata, effective_date: "2026-06-01" } }, RETURNS]],
      ["readers", [{ ...LEAVE, accessScope: "department", allowedDepartments: ["hr"] }, RETURNS]],
      ["a document removed", [LEAVE]],
    ];
    for (const [index, [change, documents]] of changes.entries()) {
      expect(await fingerprintOf(documents, 3_000 + index), change).not.toEqual(first);
    }
  });
});
