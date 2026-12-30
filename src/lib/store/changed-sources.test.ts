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

const FLAT_TABLES = [
  "Hotels are capped.",
  "Location Nightly cap",
  "United States $260",
  "Dublin and Ireland €320",
  "Toronto and Canada CA$330",
  "",
  "Some trips have no cap.",
  "Location Conference cap",
  "United States $280",
  "The end.",
].join("\n");

it.each([
  ["stays quiet when another row changed", "€320", "€340", 0],
  ["stays quiet when a row is added between them", "Dublin and Ireland €320", "Dublin and Ireland €320\nLondon £250", 0],
  ["stays quiet when the text below the table is gone", FLAT_TABLES.slice(FLAT_TABLES.indexOf("\n\nSome trips")), "", 0],
  ["names the document when a condition is added under a used row", "$260", "$260\nManager approval only", 1],
  ["names the document when a used row changed", "CA$330", "CA$350", 1],
  ["names it when a used row moved under another header", "Toronto and Canada CA$330\n\nSome trips have no cap.\nLocation Conference cap", "\nSome trips have no cap.\nLocation Conference cap\nToronto and Canada CA$330", 1],
  ["names it when only the currency changed", "$260", "€260", 1],
  ["names it when the header changed", "Nightly cap", "Cap per stay", 1],
])("an answer with a flat table's lines %s", async (_, from, to, changed) => {
  const answer: StoredAnswer = {
    id: "a",
    paragraphs: [{ text: "Location Nightly cap\nUnited States $260\nToronto and Canada CA$330", citations: ["[1]"] }],
    evidence: [
      { chunk_id: "c", section: "Body", text: FLAT_TABLES, citation_label: "[1]", document_id: "d", generation_id: "g-cited" },
    ],
  };
  const reader = { userId: "u", roles: [], departments: [] };
  const live = FLAT_TABLES.replace(from, to);
  expect((await loadChangedSources(corpusOf("d", live, FLAT_TABLES), reader, [answer])).size).toBe(changed);
});
