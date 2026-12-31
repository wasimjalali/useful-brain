import { env } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { canAccessChunk } from "../../../src/lib/acl/access";
import { addCitationLabels, PROMPT_VERSION } from "../../../src/lib/answer/contract";
import type { DirectoryRecord } from "../../../src/lib/auth/principal";
import { executeTurn } from "../../../src/lib/brain/execute-turn";
import type { ChatEvidenceRow } from "../../../src/lib/contracts/chat";
import { loadConversationForUi } from "../../../src/lib/store/conversation-queries";
import { completeTurn, createPendingTurn, failTurn, type OperationsDatabase } from "../../../src/lib/store/conversations";
import { DISCARD_GRACE_MS, KEPT_GENERATIONS } from "../../../src/lib/ingest/old-generations";
import { promoteGeneration } from "../../../src/lib/store/corpus-d1";
import { seedCorpusDocuments, type SeedDocumentInput } from "../../../src/lib/store/corpus-seed";
import { runSourcesMaintenance } from "../src/routes/admin-sources";
import { MAYA } from "./chat-helpers";
import { seedPersonas, seedPrincipals } from "./seed";

/** A director in Engineering who also owns a document: one document for each way to read. */
const ASKER: DirectoryRecord = { ...MAYA, roles: ["standard", "director"] };
const ADMIN: DirectoryRecord = { ...ASKER, roles: ["standard", "director", "admin"] };
/** In rank order. The answer cites the first four, the last one first; "spare" was only read. */
const DOCUMENTS: SeedDocumentInput[] = [
  source("everyone", { accessScope: "public" }),
  source("engineering", { accessScope: "department", allowedDepartments: ["engineering"] }),
  source("directors", { accessScope: "role", allowedRoles: ["director"] }),
  source("mine", { accessScope: "private", metadata: { owner_user_id: MAYA.id, effective_date: "2024-03-04" } }),
  source("spare", { accessScope: "department", allowedDepartments: ["engineering"] }),
];
/** What the answer took from its passages. The rest of each passage is only in the passage. */
const PARAGRAPHS = [
  { text: "The mine rule holds.", citations: ["[4]"] },
  { text: "The everyone rule holds. The engineering rule holds.", citations: ["[1]", "[2]"] },
  { text: "The directors rule holds.", citations: ["[3]"] },
];
const QUESTION = "How do travel bookings work?";

function source(name: string, access: Partial<SeedDocumentInput> & Pick<SeedDocumentInput, "accessScope">): SeedDocumentInput {
  return {
    documentId: `doc-old-${name}`,
    title: `Title ${name}`,
    sourceName: `File ${name}`,
    sourcePath: `brightwell/old-${name}.md`,
    allowedRoles: [],
    allowedDepartments: [],
    body: `# Title ${name}\n\n## Section ${name}\n\nThe ${name} rule holds. Passage ${name}.`,
    metadata: { effective_date: "2024-03-04" },
    ...access,
  };
}

async function publish(documents: SeedDocumentInput[]): Promise<string> {
  const { generationId } = await seedCorpusDocuments({ db: env.CORPUS_DB, documents });
  await promoteGeneration(env.CORPUS_DB, generationId);
  return generationId;
}

let generationId: string;
let turn: { requestId: string; conversationId: string; messageId: string };

beforeAll(async () => {
  await seedPrincipals();
  await seedPersonas();
});

/** A new chat with one finished answer, from the documents as they are now. */
beforeEach(async () => {
  generationId = await publish(DOCUMENTS);
  const requestId = `old-${crypto.randomUUID()}`;
  const pending = await createPendingTurn(env.OPERATIONS_DB, { ownerPrincipalId: MAYA.id, requestId, question: QUESTION, now: 2_000 });
  await completeTurn(env.OPERATIONS_DB, {
    ownerPrincipalId: MAYA.id,
    assistantMessageId: pending.assistantMessageId,
    requestId,
    rawModelJson: JSON.stringify({ answerType: "grounded", paragraphs: PARAGRAPHS }),
    evidence: addCitationLabels(
      DOCUMENTS.map(({ documentId, sourceName }, index) => {
        const name = documentId.replace("doc-old-", "");
        return {
          rank: index + 1,
          score: 0.9 - index / 10,
          chunkId: `${documentId}__section-${name}__000`,
          source: sourceName,
          section: `Section ${name}`,
          text: `The ${name} rule holds. Passage ${name}.`,
          tokenEstimate: 40 + index,
          documentId,
          vectorScore: 0.71,
          rerankScore: 0.81,
        };
      }),
    ),
    answerModel: "test-model",
    embeddingModel: "fake-embed",
    embeddingDimensions: 8,
    promptVersion: PROMPT_VERSION,
    retrievalConfigVersion: "fake-provider",
    corpusGenerationId: generationId,
    now: 2_001,
  });
  turn = { requestId, conversationId: pending.conversationId, messageId: pending.assistantMessageId };
});

afterEach(() => vi.restoreAllMocks());

type Corpus = Parameters<typeof loadConversationForUi>[3];
type Reply = { answer: string; paragraphs: unknown; rows: ChatEvidenceRow[]; text: string; changed?: string[] };

/** Every way a stored answer comes back: the chat opened (or read again after a reply or a lost one), and the question sent again. */
const WAYS: Array<[string, (reader: DirectoryRecord, corpus?: Corpus | null) => Promise<Reply>]> = [
  [
    "the chat opened again",
    async (reader, corpus = env.CORPUS_DB) => {
      const chat = await loadConversationForUi(env.OPERATIONS_DB, turn.conversationId, MAYA.id, corpus ?? undefined, {
        diagnostics: reader.roles.includes("admin"),
        reader: { userId: reader.id, roles: reader.roles, departments: reader.departments },
      });
      const { answer, changedDocumentIds: changed } = chat.turns[0];
      const rows = answer!.retrieval.results as ChatEvidenceRow[];
      return { answer: answer!.answer, paragraphs: answer!.structuredAnswer.paragraphs, rows, text: JSON.stringify(chat), changed };
    },
  ],
  [
    "the question sent again",
    async (reader, corpus = env.CORPUS_DB) => {
      const reply = await executeTurn({
        operations: env.OPERATIONS_DB as OperationsDatabase,
        corpus: (corpus ?? undefined) as never,
        lockFor: (id) => env.CONVERSATION.getByName(id),
        principal: reader,
        question: QUESTION,
        requestId: turn.requestId,
      });
      const rows = reply.retrieval.results as ChatEvidenceRow[];
      return { answer: reply.answer, paragraphs: reply.structuredAnswer.paragraphs, rows, text: JSON.stringify(reply) };
    },
  ],
];

const labelled = (rows: ChatEvidenceRow[]) => rows.map((row) => [row.citationLabel, row.hidden ? "hidden" : row.documentId]);
const hiddenRow = (n: number) => ({ rank: n, citationLabel: `[${n}]`, chunkId: `[${n}]`, hidden: "lost", source: "", section: "", text: "", score: 0, tokenEstimate: 0 });
const storedRows = async () =>
  (await env.OPERATIONS_DB.prepare(`SELECT * FROM evidence_snapshots WHERE message_id = ? ORDER BY rank`).bind(turn.messageId).all()).results;

/** Nothing of these documents is anywhere in the reply. */
function expectUnnamed(text: string, documents: SeedDocumentInput[]) {
  for (const { documentId, title, sourceName } of documents) {
    const name = documentId.replace("doc-old-", "");
    for (const words of [documentId, title, sourceName, `Section ${name}`, `section-${name}`, `Passage ${name}`]) {
      expect(text).not.toContain(words);
    }
  }
}

describe.each(WAYS)("a stored answer's sources: %s", (_way, read) => {
  it.each<[string, Partial<DirectoryRecord>]>([
    ["the same access", {}],
    ["no department", { departments: [] }],
    ["another department", { departments: ["support"] }],
    ["no director role", { roles: ["standard"] }],
    ["only the admin role", { roles: ["admin"], departments: [] }],
    ["another person's id", { id: "someone-else" }],
  ])("are exactly what the ACL oracle allows with %s, each under its own number", async (change, now) => {
    if (now.id && read === WAYS[1][1]) return; // Only the owner's request id finds the turn.
    const before = await storedRows();
    const first = await read(ASKER);
    const reader = { ...ASKER, ...now };
    const reply = await read(reader);
    const lost = DOCUMENTS.filter((document) => !canAccessChunk({ userId: reader.id, ...reader }, document).allowed);
    expect(lost.length > 0).toBe(change !== "the same access");

    const cited = DOCUMENTS.slice(0, 4).map((document, index) => [`[${index + 1}]`, lost.includes(document) ? "hidden" : document.documentId]);
    expect(labelled(reply.rows)).toEqual([...cited, ...(lost.includes(DOCUMENTS[4]) ? [] : [["[5]", DOCUMENTS[4].documentId]])]);
    expectUnnamed(reply.text, lost);
    for (const row of reply.rows.filter(({ hidden }) => hidden)) {
      expect(row).toMatchObject(hiddenRow(row.rank));
      // Every other field says nothing either.
      expect(Object.entries(row).filter(([key, value]) => value && !(key in hiddenRow(1)))).toEqual([]);
    }
    expect(reply.answer).toBe(first.answer);
    expect(reply.paragraphs).toEqual(PARAGRAPHS);

    // Nothing stored changed, so with the access back so is every source.
    expect(await storedRows()).toEqual(before);
    expect(await read(ASKER)).toEqual(first);
  });

  it("an admin gets no scores or ids of a hidden one", async () => {
    const reply = await read({ ...ADMIN, departments: [] });
    const hidden = reply.rows.filter((row) => row.hidden);
    expect(hidden).toHaveLength(1);
    expect(Object.entries(hidden[0]).filter(([key, value]) => value && !(key in hiddenRow(1)))).toEqual([]);
    expect(reply.rows[0].rerankScore).toBe(0.81);
  });

  it("a deleted document reads the same as one the person lost, and one published again is back", async () => {
    const first = await read(ASKER);
    const others = DOCUMENTS.filter((document) => document !== DOCUMENTS[1]);
    await publish(others);
    const deleted = await read(ASKER);
    await publish([...others, { ...DOCUMENTS[1], allowedDepartments: ["finance"] }]);
    const lost = await read(ASKER);
    expect(labelled(lost.rows)[1]).toEqual(["[2]", "hidden"]);
    expect(deleted).toEqual(lost);
    await publish(DOCUMENTS);
    expect(await read(ASKER)).toEqual(first);
  });

  it("a cited version the person can't read is hidden, though they can read today's", async () => {
    await publish([{ ...DOCUMENTS[2], accessScope: "public", allowedRoles: [], body: "# Title directors\n\n## Section directors\n\nNew words." }]);
    const reply = await read({ ...ASKER, roles: ["standard"] });
    expect(labelled(reply.rows)[2]).toEqual(["[3]", "hidden"]);
    expectUnnamed(reply.text, [DOCUMENTS[2]]);
    expect(reply.changed).toBeUndefined();
  });

  it("a source whose version was emptied since reads as before, to who may read that version, and opens as today's", async () => {
    await publish([{ ...DOCUMENTS[2], accessScope: "public", allowedRoles: [] }, ...DOCUMENTS.filter((document) => document !== DOCUMENTS[2])]);
    // One document's passages disagree on who may read it, so it's closed to everyone. It must stay closed.
    await env.CORPUS_DB.prepare("UPDATE chunks SET allowed_departments = '[\"finance\"]' WHERE generation_id = ? AND document_id = 'doc-old-engineering'")
      .bind(generationId).run();
    const whole = await read(ASKER);
    expect(labelled(whole.rows)[1]).toEqual(["[2]", "hidden"]);
    const member = await read({ ...ASKER, roles: ["standard"] });
    // Ten more were live since, so the version cited is too old to keep.
    const now = Date.now() + 2 * DISCARD_GRACE_MS;
    await env.CORPUS_DB.prepare("UPDATE corpus_generations SET updated_at = 1 WHERE id = ?").bind(generationId).run();
    for (let n = 0; n < KEPT_GENERATIONS; n += 1) {
      await env.CORPUS_DB.prepare("INSERT INTO corpus_generations (id, state, created_at, updated_at) VALUES (?, 'archived', 2, ?)")
        .bind(`g-between-${crypto.randomUUID()}`, 2 + n).run();
    }
    await runSourcesMaintenance(env as never, now);
    const left = (table: string) =>
      env.CORPUS_DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE generation_id = ?`).bind(generationId).first<{ n: number }>();
    expect([await left("chunks"), await left("document_bodies"), await left("document_versions")]).toEqual([{ n: 0 }, { n: 0 }, { n: 0 }]);
    expect(await read(ASKER)).toEqual(whole);
    // Not a director: the version cited was for directors only, whatever today's says.
    expect(await read({ ...ASKER, roles: ["standard"] })).toEqual(member);
    expect(labelled(member.rows)[2]).toEqual(["[3]", "hidden"]);
  });

  it("when access can't be checked every source is hidden and the answer still comes", async () => {
    const first = await read(ASKER);
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const down = { prepare: () => { throw new Error("D1 is down"); }, batch: () => Promise.reject(new Error("D1 is down")) };
    const check = {
      prepare: (sql: string) => {
        if (sql.includes("json_each(?) p")) throw new Error("D1 is down");
        return env.CORPUS_DB.prepare(sql);
      },
      batch: env.CORPUS_DB.batch.bind(env.CORPUS_DB),
    };
    for (const corpus of [check, ...(read === WAYS[0][1] ? [down] : []), null]) {
      const reply = await read(ASKER, corpus as never);
      expect(labelled(reply.rows)).toEqual([1, 2, 3, 4].map((n) => [`[${n}]`, "hidden"]));
      // Nothing may be lost, so none of them says it is.
      expect(reply.rows.map(({ hidden }) => hidden)).toEqual(["unchecked", "unchecked", "unchecked", "unchecked"]);
      expectUnnamed(reply.text, DOCUMENTS);
      expect(reply.answer).toBe(first.answer);
    }
    expect(logged.mock.calls.flat()).toContain("source_access_check_failed");
  });

  it("reads the corpus as often for one source as for five", async () => {
    const count = async () => {
      let reads = 0;
      const corpus = {
        prepare: (sql: string) => {
          reads += 1;
          return env.CORPUS_DB.prepare(sql);
        },
        batch: env.CORPUS_DB.batch.bind(env.CORPUS_DB),
      };
      await read(ASKER, corpus as never);
      return reads;
    };
    const five = await count();
    await env.OPERATIONS_DB.prepare(`DELETE FROM evidence_snapshots WHERE message_id = ? AND rank > 1`).bind(turn.messageId).run();
    expect(await count()).toBe(five);
  });
});

it("in one chat, a source, the documents questions were about and a refusal's closest documents go and come back together", async () => {
  const about = DOCUMENTS[1];
  const requestId = `old-${crypto.randomUUID()}`;
  const pending = await createPendingTurn(env.OPERATIONS_DB, {
    ownerPrincipalId: MAYA.id,
    conversationId: turn.conversationId,
    requestId,
    question: "Who feeds the office cat?",
    scopeDocumentId: about.documentId,
    now: 3_000,
  });
  await completeTurn(env.OPERATIONS_DB, {
    ownerPrincipalId: MAYA.id,
    assistantMessageId: pending.assistantMessageId,
    requestId,
    rawModelJson: JSON.stringify({ answerType: "insufficient_evidence", paragraphs: [] }),
    evidence: addCitationLabels([
      {
        rank: 1,
        score: 0.4,
        chunkId: `${about.documentId}__section-engineering__000`,
        source: about.sourceName,
        section: "Section engineering",
        text: "The engineering rule holds. Passage engineering.",
        tokenEstimate: 40,
        documentId: about.documentId,
      },
    ]),
    answerModel: "test-model",
    embeddingModel: "fake-embed",
    embeddingDimensions: 8,
    promptVersion: PROMPT_VERSION,
    retrievalConfigVersion: "fake-provider",
    corpusGenerationId: generationId,
    now: 3_001,
  });
  // A question about it that failed: there's no answer, only the document it was about.
  const failed = await createPendingTurn(env.OPERATIONS_DB, {
    ownerPrincipalId: MAYA.id,
    conversationId: turn.conversationId,
    requestId: `${requestId}-failed`,
    question: "And the office dog?",
    scopeDocumentId: about.documentId,
    now: 4_000,
  });
  await failTurn(env.OPERATIONS_DB, {
    ownerPrincipalId: MAYA.id,
    assistantMessageId: failed.assistantMessageId,
    errorCode: "PROVIDER_TEMPORARY",
    now: 4_001,
  });
  const open = async (departments: string[], corpus: Corpus = env.CORPUS_DB) => {
    const { turns } = await loadConversationForUi(env.OPERATIONS_DB, turn.conversationId, MAYA.id, corpus, {
      diagnostics: false,
      reader: { userId: MAYA.id, roles: ASKER.roles, departments },
    });
    const [answered, refused] = turns;
    expect(turns).toHaveLength(3);
    return {
      text: JSON.stringify(turns),
      about: turns.map(({ scopeDocumentId, scopeHidden }) => scopeDocumentId ?? scopeHidden),
      source: labelled(answered.answer!.retrieval.results as ChatEvidenceRow[])[1],
      scopeTitle: refused.scopeTitle,
      closest: refused.closestDocuments?.map(({ title }) => title),
    };
  };
  const shown = await open(ASKER.departments);
  expect(shown).toMatchObject({ about: [undefined, about.documentId, about.documentId], source: ["[2]", about.documentId], scopeTitle: about.title, closest: [about.title] });

  const down = { prepare: () => { throw new Error("D1 is down"); }, batch: () => Promise.reject(new Error("D1 is down")) };
  const lost = await open([]);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const unchecked = await open(ASKER.departments, down as never);
  for (const [reply, why] of [[lost, "lost"], [unchecked, "unchecked"]] as const) {
    expect(reply).toMatchObject({ about: [undefined, why, why], source: ["[2]", "hidden"], scopeTitle: undefined, closest: undefined });
    expectUnnamed(reply.text, [about]);
  }

  expect(await open(ASKER.departments)).toEqual(shown);
});
