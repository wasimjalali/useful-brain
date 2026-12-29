// @vitest-environment node
import { describe, expect, it } from "vitest";

import { paragraphClaims } from "../answer/contract";
import { loadBrightwellCorpus } from "../eval/brightwell-corpus";
import { chunkDocument } from "../ingest/chunker";
import { loadChangedSources, type StoredAnswer } from "./changed-sources";
import type { SqlExecutor } from "./corpus-d1";

/** The texts the query returns for one document: the live one, and the cited one while it's still stored. */
const corpusOf = (id: string, live: string, cited: string | null) =>
  ({
    prepare: () => ({
      bind: () => ({
        all: async () => ({
          results: [
            { document_id: id, generation_ids: '["g-live"]', is_live: 1, same_file: "[]", body: live },
            ...(cited === null ? [] : [{ document_id: id, generation_ids: '["g-cited"]', is_live: 0, same_file: "[]", body: cited }]),
          ],
        }),
      }),
    }),
  }) as unknown as SqlExecutor;

describe("what every Brightwell document says, quoted sentence by sentence", () => {
  it.each([
    ["with the cited version's text", true],
    ["from the passages alone", false],
  ])("still stands after an edit elsewhere in the document, %s", async (_, kept) => {
    let sentences = 0;
    const alarms: string[] = [];
    for (const { documentId, text } of loadBrightwellCorpus()) {
      const answers = chunkDocument({ documentId, content: text }).map(
        (chunk): StoredAnswer => ({
          id: chunk.chunkId,
          paragraphs: [{ text: chunk.content, citations: ["[1]"] }],
          evidence: [
            {
              chunk_id: chunk.chunkId,
              section: chunk.sectionHeading,
              text: chunk.content,
              citation_label: "[1]",
              document_id: documentId,
              generation_id: "g-cited",
            },
          ],
        }),
      );
      sentences += answers.flatMap(({ paragraphs }) => paragraphClaims(paragraphs[0].text)).filter(({ kind }) => kind === "sentence").length;
      const edited = `# New first section\n\nAdded text.\n\n${text}\n\n## New last section\n\nMore added text.`;
      const reader = { userId: "u", roles: [], departments: [] };
      alarms.push(...(await loadChangedSources(corpusOf(documentId, edited, kept ? text : null), reader, answers)).keys());
    }
    expect(alarms).toEqual([]);
    expect(sentences).toBeGreaterThan(5000);
  });
});

// Uploads may hold 1 MB. A pattern that rescans a line from every bracket takes minutes here, and times the test out.
it.each(["[", "[^", "<a ", "[a](", "¹ "])("reads a long line of unclosed %j once", async (opening) => {
  const text = `You may carry over 5 days.\n${opening.repeat(Math.ceil(300_000 / opening.length))}`;
  const answer: StoredAnswer = {
    id: "a",
    paragraphs: [{ text: "You may carry over 5 days.", citations: ["[1]"] }],
    evidence: [
      { chunk_id: "c", section: "Leave", text: "You may carry over 5 days.", citation_label: "[1]", document_id: "d", generation_id: "g-cited" },
    ],
  };
  const reader = { userId: "u", roles: [], departments: [] };
  expect((await loadChangedSources(corpusOf("d", `${text}\nMore.`, text), reader, [answer])).size).toBe(0);
});

it.each([
  ["a year that opens a line isn't a list number", "2026.", 1],
  ["a list number is", "2.", 0],
])("%s", async (_, now, changed) => {
  const cited = (opening: string) => `Sales closed in May.\n${opening} Revenue grew.`;
  const quote = cited(changed ? "2025." : "1.");
  const answer: StoredAnswer = {
    id: "a",
    paragraphs: [{ text: quote, citations: ["[1]"] }],
    evidence: [{ chunk_id: "c", section: "Sales", text: quote, citation_label: "[1]", document_id: "d", generation_id: "g-cited" }],
  };
  const reader = { userId: "u", roles: [], departments: [] };
  expect((await loadChangedSources(corpusOf("d", cited(now), quote), reader, [answer])).size).toBe(changed);
});
