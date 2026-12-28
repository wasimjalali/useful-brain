import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { addCitationLabels, PROMPT_VERSION } from "../../../src/lib/answer/contract";
import { promoteGeneration, rollbackGeneration } from "../../../src/lib/store/corpus-d1";
import { completeTurn, createPendingTurn } from "../../../src/lib/store/conversations";
import { seedCorpusDocuments, type SeedDocumentInput } from "../../../src/lib/store/corpus-seed";
import { call } from "./chat-helpers";
import { seedPersonas, seedPrincipals, type PersonaId } from "./seed";

const LEAVE = "doc-leave-policy";
const TRAVEL = "doc-travel-policy";
const SENTENCE = "New parents get at most 10.";
const TABLE = "| Plan | Weeks |\n|---|---|\n| Full time | 16 |\n| Part time | 10 |";

const leave = (body: string, overrides: Partial<SeedDocumentInput> = {}): SeedDocumentInput => ({
  documentId: LEAVE,
  title: "Parental Leave Policy",
  sourceName: "Parental Leave Policy",
  sourcePath: "brightwell/hr/parental-leave.md",
  accessScope: "public",
  allowedRoles: [],
  allowedDepartments: [],
  body,
  ...overrides,
});
const leaveBody = (sentence = SENTENCE, table = TABLE, other = "Apply through the people portal.") =>
  `# Parental Leave Policy\n\n## Paid leave\n\n${sentence} ${other}\n\n${table}`;
const travel = (sentence = "Book trains two weeks ahead."): SeedDocumentInput =>
  leave(`# Travel Policy\n\n## Booking\n\n${sentence}`, {
    documentId: TRAVEL,
    title: "Travel Policy",
    sourceName: "Travel Policy",
    sourcePath: "brightwell/hr/travel.md",
  });

let cookies: Record<PersonaId, string>;
let original: string;
let asked = 0;

/** Makes these documents the live version. */
async function goLive(...documents: SeedDocumentInput[]): Promise<string> {
  const { generationId } = await seedCorpusDocuments({ db: env.CORPUS_DB, documents });
  await promoteGeneration(env.CORPUS_DB, generationId);
  return generationId;
}

type Paragraph = { text: string; citations: string[] };
const QUOTED: Paragraph = { text: SENTENCE, citations: ["[1]"] };

/** A stored answer that read the leave policy [1] and the travel policy [2] as they were at first. */
async function answered(
  paragraphs: Paragraph[],
  conversationId?: string,
  leavePassage = `${SENTENCE} Apply through the people portal.\n\n${TABLE}`,
): Promise<string> {
  asked += 1;
  const requestId = `source-changed-${asked}`;
  const pending = await createPendingTurn(env.OPERATIONS_DB, {
    ownerPrincipalId: "member-maya",
    conversationId,
    requestId,
    question: "How much parental leave do I get?",
    now: 2_000 + asked * 2,
  });
  const passage = (rank: number, documentId: string, section: string, text: string) => ({
    rank,
    score: 0.8,
    chunkId: `${documentId}__section__001`,
    source: `${documentId}.md`,
    section,
    text,
    tokenEstimate: 4,
    documentId,
  });
  await completeTurn(env.OPERATIONS_DB, {
    ownerPrincipalId: "member-maya",
    assistantMessageId: pending.assistantMessageId,
    requestId,
    rawModelJson: JSON.stringify({ answerType: "grounded", paragraphs }),
    evidence: addCitationLabels([
      passage(1, LEAVE, "Paid leave", leavePassage),
      passage(2, TRAVEL, "Booking", "Book trains two weeks ahead."),
    ]),
    answerModel: "test-model",
    embeddingModel: "fake-embed",
    embeddingDimensions: 8,
    promptVersion: PROMPT_VERSION,
    retrievalConfigVersion: "fake-provider",
    corpusGenerationId: original,
    latencyMs: 1234,
    passagesRetrieved: 2,
    now: 2_001 + asked * 2,
  });
  return pending.conversationId;
}

/** The documents each answer of the chat says have changed, as its owner gets them. */
async function changed(conversationId: string): Promise<Array<string[] | undefined>> {
  const response = await call(`/conversations/${conversationId}`, cookies["member-maya"]);
  expect(response.status).toBe(200);
  const { turns } = (await response.json()) as { turns: Array<{ answer: unknown; changedDocumentIds?: string[] }> };
  expect(turns.every((turn) => turn.answer)).toBe(true);
  return turns.map((turn) => turn.changedDocumentIds);
}

beforeAll(async () => {
  await seedPrincipals();
  cookies = await seedPersonas();
});

beforeEach(async () => {
  original = await goLive(leave(leaveBody()), travel());
});

describe("a stored answer whose cited text is no longer live", () => {
  it.each([
    ["the live version is the one it cited", () => Promise.resolve("")],
    ["the document was only re-indexed", () => goLive(leave(leaveBody()), travel())],
    ["the document was renamed", () => goLive(leave(leaveBody(), { title: "Family Leave" }), travel())],
    [
      "only text the answer didn't use changed",
      () => goLive(leave(leaveBody(SENTENCE, TABLE.replace("16", "20"), "Ask your manager.")), travel()),
    ],
    ["a document it read but didn't cite changed", () => goLive(leave(leaveBody()), travel("Book trains any time."))],
  ])("says nothing when %s", async (_, change) => {
    const chat = await answered([QUOTED]);
    await change();
    expect(await changed(chat)).toEqual([undefined]);
  });

  it("names the document once the sentence changed, even when the old words begin the new ones", async () => {
    const chat = await answered([QUOTED]);
    await goLive(leave(leaveBody("New parents get at most 100.")), travel());
    expect(await changed(chat)).toEqual([[LEAVE]]);
  });

  const CONDITION = "You may carry over 5 days only with written approval from HR.";
  it.each([
    // The whole text of the section, as cited and as it is now, and the words the answer took.
    ["a condition was added", "You may carry over 5 days.", CONDITION, "You may carry over 5 days."],
    ["it holds for fewer people", "Employees can work remotely.", "Only senior employees can work remotely.", "Employees can work remotely."],
    ["a figure got more digits", "The travel budget cap is $1,000.", "The travel budget cap is $1,000,000.", "The travel budget cap is $1,000."],
    ["a figure got a decimal", "Staff get at most 10.", "Staff get at most 10.5.", "Staff get at most 10."],
    ["a digit became thousands", "The limit is 1.", "The limit is 1,500.", "The limit is 1."],
    ["a list item got a condition", "- You may carry over 5 days\n- Ask HR", `- ${CONDITION}\n- Ask HR`, "You may carry over 5 days"],
    ["the last line, before a heading, got a condition", "You may carry over 5 days\n## Next\nMore.", `${CONDITION}\n## Next\nMore.`, "You may carry over 5 days"],
    ["a table cell got a condition", "| Plan | Rule |\n|---|---|\n| Full | You may carry over 5 days |", `| Plan | Rule |\n|---|---|\n| Full | ${CONDITION} |`, "You may carry over 5 days"],
    ["a figure that ends the passage changed", "Carry-over limit in days: 5", "Carry-over limit in days: 8", "Carry-over limit in days: 5"],
    ["a figure that opens the passage changed", "5 days may be carried over.", "8 days may be carried over.", "5 days may be carried over."],
  ])("names the document when %s, and not when only other text changed", async (_, then, now, quote) => {
    const section = (text: string, other = "") => leave(`# Parental Leave Policy\n\n## Paid leave\n\n${text}${other}`);
    original = await goLive(section(then), travel());
    const chat = await answered([{ text: quote, citations: ["[1]"] }], undefined, then.split("\n## ")[0]);
    await goLive(section(then, "\n\n## Contact\n\nWrite to HR."), travel());
    expect(await changed(chat)).toEqual([undefined]);
    await goLive(section(now), travel());
    expect(await changed(chat)).toEqual([[LEAVE]]);
  });

  it("keeps a part of a sentence as the part it was, and reads the snapshot when the cited version is gone", async () => {
    const chat = await answered([{ text: "Apply through the people", citations: ["[1]"] }, QUOTED]);
    await goLive(leave(leaveBody(SENTENCE, TABLE, "Apply through the people team.")), travel());
    await env.CORPUS_DB.prepare(`DELETE FROM document_bodies WHERE generation_id = ?`).bind(original).run();
    expect(await changed(chat)).toEqual([undefined]);
    await goLive(leave(leaveBody("New parents get at most 10 with approval.")), travel());
    expect(await changed(chat)).toEqual([[LEAVE]]);
  });

  it("compares a table by the rows the answer shows", async () => {
    const rows = (row: string): Paragraph => ({ text: `| Plan | Weeks |\n|---|---|\n${row}`, citations: ["[1]"] });
    const chat = await answered([rows("| Full time | 16 |")]);
    await answered([rows("| Part time | 10 |")], chat);
    await goLive(leave(leaveBody(SENTENCE, TABLE.replace("16", "18"))), travel());
    expect(await changed(chat)).toEqual([[LEAVE], undefined]);
  });

  it("names every changed document of one answer", async () => {
    const chat = await answered([QUOTED, { text: "Book trains two weeks ahead.", citations: ["[2]"] }]);
    await goLive(leave(leaveBody("New parents get 20.")), travel("Book trains any time."));
    expect((await changed(chat))[0]?.sort()).toEqual([LEAVE, TRAVEL].sort());
  });

  it("follows a rollback: nothing once the cited text is live again", async () => {
    const chat = await answered([QUOTED]);
    await goLive(leave(leaveBody("New parents get 20.")), travel());
    expect(await changed(chat)).toEqual([[LEAVE]]);
    await rollbackGeneration(env.CORPUS_DB, original);
    expect(await changed(chat)).toEqual([undefined]);
  });

  it("judges every answer of a chat longer than one IN list", async () => {
    const chat = await answered([QUOTED]);
    for (let index = 1; index < 101; index += 1) {
      await answered([QUOTED], chat);
    }
    await goLive(leave(leaveBody("New parents get 20.")), travel());
    const all = await changed(chat);
    expect(all).toHaveLength(101);
    expect(all.every((ids) => ids?.[0] === LEAVE)).toBe(true);
  });
});

describe("what the reader may not learn", () => {
  const rewritten = (overrides: Partial<SeedDocumentInput>) => leave(leaveBody("New parents get 20."), overrides);

  it("shows a change in a private document to its owner", async () => {
    const chat = await answered([QUOTED]);
    await goLive(rewritten({ accessScope: "private", metadata: { owner_user_id: "member-maya" } }), travel());
    expect(await changed(chat)).toEqual([[LEAVE]]);
  });

  it.each([
    ["now readable by another department only", rewritten({ accessScope: "department", allowedDepartments: ["finance"] })],
    ["now private to someone else", rewritten({ accessScope: "private", metadata: { owner_user_id: "member-priya" } })],
    ["now private with no owner recorded", null],
    ["gone from the live version", undefined],
  ])("a document %s looks like one that didn't change", async (_, document) => {
    const chat = await answered([QUOTED]);
    const owned = rewritten({ accessScope: "private", metadata: { owner_user_id: "member-maya" } });
    const live = await goLive(...(document === undefined ? [] : [document ?? owned]), travel());
    if (document === null) {
      await env.CORPUS_DB.batch(
        ["document_catalog", "chunks"].map((table) =>
          env.CORPUS_DB.prepare(`UPDATE ${table} SET metadata = '{}' WHERE generation_id = ? AND document_id = ?`).bind(live, LEAVE),
        ),
      );
    }
    expect(await changed(chat)).toEqual([undefined]);
  });
});
