import { env } from "cloudflare:workers";
import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { beforeAll, describe, expect, it } from "vitest";

import { countReadableDocuments } from "../../../src/lib/acl/access";
import type { DirectoryRecord } from "../../../src/lib/auth/principal";
import { executeTurn } from "../../../src/lib/brain/execute-turn";
import type { ActivityResponse, ActivityTraceResponse } from "../../../src/lib/contracts/admin-metrics";
import type { ToFixResponse } from "../../../src/lib/contracts/to-fix";
import type { OperationsDatabase } from "../../../src/lib/store/conversations";
import { promoteGeneration } from "../../../src/lib/store/corpus-d1";
import { seedCorpusDocuments, type SeedDocumentInput } from "../../../src/lib/store/corpus-seed";
import { call } from "./chat-helpers";
import { seedPrincipals, seedSessionUser } from "./seed";

// Two people with the same grants ask the same question about one document each. Olive's is their own private one,
// Sasha's is shared. What an admin reads about the two is the same.
const FACT = "The harbour office opens at seven on weekdays.";
const GRANTS = { roles: ["standard"], departments: ["support"] };
const person = (id: string): DirectoryRecord => ({ id, subject: `${id}@brightwell.example`, kind: "user", ...GRANTS });
const OLIVE = person("olive");
const SASHA = person("sasha");
const DOCUMENT = { olive: "doc-olive-diary", sasha: "doc-office-hours" } as const;

function document(documentId: string, title: string, access: Partial<SeedDocumentInput>): SeedDocumentInput {
  return {
    documentId,
    title,
    sourceName: title,
    sourcePath: `brightwell/${documentId}.md`,
    accessScope: "department",
    allowedRoles: [],
    allowedDepartments: [],
    body: `# ${title}\n\n## Weekday hours\n\n${FACT}`,
    metadata: { department: "support" },
    ...access,
  };
}

let admin: string;
let generationId: string;

beforeAll(async () => {
  await seedPrincipals();
  for (const { id, subject } of [OLIVE, SASHA]) {
    await seedSessionUser({ id, email: subject, name: "Pat Example", ...GRANTS });
  }
  admin = await seedSessionUser({ id: "admin-ops", email: "ops@brightwell.example", name: "Ops Admin", roles: ["admin"], departments: ["operations"] });
  generationId = (
    await seedCorpusDocuments({
      db: env.CORPUS_DB,
      documents: [
        document(DOCUMENT.olive, "Olive Diary", { accessScope: "private", metadata: { department: "support", owner_user_id: OLIVE.id } }),
        document(DOCUMENT.sasha, "Office Hours", { allowedDepartments: ["support"] }),
      ],
    })
  ).generationId;
  await promoteGeneration(env.CORPUS_DB, generationId);
});

async function ask(asker: DirectoryRecord, requestId: string, answer: string, question = "When does the harbour office open?") {
  const faux = fauxProvider({ provider: "activity-private-faux" });
  faux.setResponses([
    fauxAssistantMessage([fauxToolCall("search_knowledge", { query: "harbour office weekdays" })], { stopReason: "toolUse" }),
    fauxAssistantMessage([fauxText(answer)], { stopReason: "stop" }),
  ]);
  return executeTurn({
    operations: env.OPERATIONS_DB as OperationsDatabase,
    corpus: env.CORPUS_DB as never,
    lockFor: (id) => env.CONVERSATION.getByName(id),
    principal: asker,
    question,
    scopeDocumentId: DOCUMENT[asker.id as keyof typeof DOCUMENT],
    requestId,
    runtime: { model: faux.getModel(), stream: faux.provider.streamSimple as never },
  });
}

async function read<T>(path: string): Promise<T> {
  const response = await call(path, admin);
  expect(response.status).toBe(200);
  return (await response.json()) as T;
}

/** The trace without what differs between any two questions: its message and how long each step took. */
async function trace(messageId: string) {
  const { steps } = await read<ActivityTraceResponse>(`/admin/activity/${messageId}`);
  return steps.map(({ step, seq, detail }) => ({ step, seq, detail }));
}

async function activityRow(messageId: string) {
  const { rows } = await read<ActivityResponse>("/admin/activity?range=7d");
  const row = rows.find((item) => item.messageId === messageId)!;
  return { ...row, messageId: "", createdAt: 0, latencyMs: 0 };
}

const NAMES_IT = /diary|olive|weekday_hours|weekday-hours/i;

describe("what an admin reads about a question answered from a private document", () => {
  it("is the same as for one answered from a shared document, in Activity's row and trace", async () => {
    const [olive, sasha] = [await ask(OLIVE, "ap-olive", `${FACT} [1]`), await ask(SASHA, "ap-sasha", `${FACT} [1]`)];
    expect(olive.structuredAnswer.answerType).toBe("grounded");
    expect(olive.retrieval.results.map(({ documentId }) => documentId)).toEqual([DOCUMENT.olive]);
    expect(await activityRow(olive.assistantMessageId!)).toEqual(await activityRow(sasha.assistantMessageId!));
    const steps = await trace(olive.assistantMessageId!);
    expect(steps).toEqual(await trace(sasha.assistantMessageId!));
    expect(JSON.stringify(steps)).not.toMatch(NAMES_IT);
    const shared = await countReadableDocuments(env.CORPUS_DB, generationId, { userId: "", ...GRANTS });
    expect(steps.find(({ step }) => step === "retrieve")?.detail).toMatchObject({ shared, searches: 1 });
    expect(steps.find(({ step }) => step === "rerank")?.detail).toEqual({ floor: expect.any(Number), score1: expect.any(Number) });
    // Olive's own chat still says what it was answered from.
    expect(olive.retrieval.results[0]).toMatchObject({ documentTitle: "Olive Diary", text: FACT });
  });

  it("stores no passage id, however short, so nothing needs hiding later", async () => {
    // A trace drops a value over 64 characters, as these ids are, so this one is short enough to be stored.
    const rename = (from: string, to: string) => env.CORPUS_DB.prepare(`UPDATE chunks SET chunk_id = ? WHERE chunk_id = ?`).bind(to, from).run();
    const { chunk_id: id } = (await env.CORPUS_DB.prepare(`SELECT chunk_id FROM chunks WHERE document_id = ?`)
      .bind(DOCUMENT.olive)
      .first<{ chunk_id: string }>())!;
    await rename(id, "olive-diary__000");
    const { assistantMessageId, retrieval } = await ask(OLIVE, "ap-stored", `${FACT} [1]`).finally(() => rename("olive-diary__000", id));
    expect(retrieval.results).toHaveLength(1);
    const { results } = await env.OPERATIONS_DB.prepare(`SELECT detail_json FROM turn_steps WHERE message_id = ?`)
      .bind(assistantMessageId)
      .all<{ detail_json: string }>();
    expect(results.length).toBeGreaterThan(0);
    expect(JSON.stringify(results)).not.toMatch(NAMES_IT);
    expect(JSON.stringify(results)).not.toMatch(/chunk\d|readable/);
  });

  it("is the same in To fix when both vote it down or get no answer", async () => {
    for (const [asker, key] of [[OLIVE, "olive"], [SASHA, "sasha"]] as const) {
      const voted = await ask(asker, `ap-down-${key}`, `${FACT} [1]`, `Is the ${key === "olive" ? "north" : "south"} harbour office open?`);
      await env.OPERATIONS_DB.prepare(
        `INSERT INTO message_feedback (message_id, principal_id, value, reason, created_at) VALUES (?, ?, 'down', 'wrong', ?)`,
      )
        .bind(voted.assistantMessageId, asker.id, Date.now())
        .run();
      await ask(asker, `ap-none-${key}`, "I do not have enough retrieved evidence to answer that question.", `Who runs the ${key === "olive" ? "north" : "south"} harbour office?`);
    }
    const { items } = await read<ToFixResponse>("/admin/to-fix");
    const about = (side: string) =>
      items
        .flatMap((item) => (item.kind === "question" && item.wordings[0].includes(side) ? [item] : []))
        .map((item) => ({ ...item, id: "", lastAt: 0, wordings: item.wordings.map((wording) => wording.replace(side, "")) }))
        .sort((a, b) => a.wordings[0].localeCompare(b.wordings[0]));
    expect(about("north")).toHaveLength(2);
    expect(about("north")).toEqual(about("south"));
    expect(JSON.stringify(items)).not.toMatch(NAMES_IT);
  });
});

describe("a trace stored before", () => {
  it("shows neither passage ids nor the old count, whatever they were, and keeps the rest", async () => {
    const { assistantMessageId } = await ask(SASHA, "ap-old", `${FACT} [1]`);
    await env.OPERATIONS_DB.prepare(`DELETE FROM turn_steps WHERE message_id = ?`).bind(assistantMessageId).run();
    const old: Array<[string, Record<string, unknown>]> = [
      ["retrieve", { mode: "hybrid", generation: "g-1", readable: 3, candidates: 2, searches: 1 }],
      ["rerank", { floor: 0.05, chunk1: "olive-diary__weekday_hours__000", score1: 0.9, chunk2: "gone__body__000", score2: 0.4 }],
      ["result", { answerType: "grounded" }],
    ];
    await env.OPERATIONS_DB.batch(
      old.map(([step, detail], index) =>
        env.OPERATIONS_DB
          .prepare(`INSERT INTO turn_steps (message_id, seq, step, detail_json) VALUES (?, ?, ?, ?)`)
          .bind(assistantMessageId, index + 1, step, JSON.stringify(detail)),
      ),
    );
    expect((await trace(assistantMessageId!)).map(({ detail }) => detail)).toEqual([
      { mode: "hybrid", generation: "g-1", candidates: 2, searches: 1 },
      { floor: 0.05, score1: 0.9, score2: 0.4 },
      { answerType: "grounded" },
    ]);
  });
});
