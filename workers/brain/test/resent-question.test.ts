import { env } from "cloudflare:workers";
import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { beforeEach, beforeAll, describe, expect, it } from "vitest";

import { canAccessChunk } from "../../../src/lib/acl/access";
import type { DirectoryRecord } from "../../../src/lib/auth/principal";
import { executeTurn } from "../../../src/lib/brain/execute-turn";
import { promoteGeneration } from "../../../src/lib/store/corpus-d1";
import { seedCorpusDocuments, type SeedDocumentInput } from "../../../src/lib/store/corpus-seed";
import type { OperationsDatabase } from "../../../src/lib/store/conversations";
import { MAYA } from "./chat-helpers";
import { seedPersonas, seedPrincipals } from "./seed";

const FACT = "Travel bookings close on the first Friday of each month.";
/** A director in Engineering who also owns a document: one document for each way to read. */
const ASKER: DirectoryRecord = { ...MAYA, roles: ["standard", "director"] };
const DOCUMENTS: SeedDocumentInput[] = [
  travel("everyone", { accessScope: "public" }),
  travel("engineering", { accessScope: "department", allowedDepartments: ["engineering"] }),
  travel("directors", { accessScope: "role", allowedRoles: ["director"] }),
  travel("mine", { accessScope: "private", metadata: { owner_user_id: MAYA.id } }),
];

function travel(name: string, access: Partial<SeedDocumentInput> & Pick<SeedDocumentInput, "accessScope">): SeedDocumentInput {
  return {
    documentId: `doc-travel-${name}`,
    title: `Travel for ${name}`,
    sourceName: `Travel ${name}`,
    sourcePath: `brightwell/travel-${name}.md`,
    allowedRoles: [],
    allowedDepartments: [],
    body: `# Travel for ${name}\n\n## Bookings\n\n${FACT}`,
    ...access,
  };
}

async function publish(documents: SeedDocumentInput[]): Promise<void> {
  const { generationId } = await seedCorpusDocuments({ db: env.CORPUS_DB, documents });
  await promoteGeneration(env.CORPUS_DB, generationId);
}

beforeAll(async () => {
  await seedPrincipals();
  await seedPersonas();
});

beforeEach(() => publish(DOCUMENTS));

/** Asks once with the model; sent again with the same id, the stored turn answers and the model is never called. */
function ask(requestId: string, principal: DirectoryRecord, corpus: unknown = env.CORPUS_DB, reply = `${FACT} [1]`) {
  const faux = fauxProvider({ provider: "resent-question-faux" });
  faux.setResponses([
    fauxAssistantMessage([fauxToolCall("search_knowledge", { query: "travel bookings close Friday month" })], { stopReason: "toolUse" }),
    fauxAssistantMessage([fauxText(reply)], { stopReason: "stop" }),
  ]);
  return executeTurn({
    operations: env.OPERATIONS_DB as OperationsDatabase,
    corpus: corpus as never,
    lockFor: (id) => env.CONVERSATION.getByName(id),
    principal,
    question: "When do travel bookings close?",
    requestId,
    runtime: { model: faux.getModel(), stream: faux.provider.streamSimple as never },
  });
}

/** The documents of the sources shown. A cited one the asker can't read keeps its number without naming its document. */
const documentsOf = (answer: Awaited<ReturnType<typeof ask>>) =>
  answer.retrieval.results.flatMap((item) => (item.documentId ? [item.documentId] : [])).sort();

describe("a finished question sent again with its request id", () => {
  it("gives the same reply while the asker's access is the same, also after the documents were published again", async () => {
    const first = await ask("rq-same", ASKER);
    expect(documentsOf(first)).toEqual(DOCUMENTS.map((document) => document.documentId).sort());
    expect(await ask("rq-same", ASKER)).toEqual(first);
    await publish([...DOCUMENTS, travel("later", { accessScope: "public" })]);
    expect(await ask("rq-same", ASKER)).toEqual(first);
  });

  it.each<[string, Partial<DirectoryRecord>]>([
    ["no department", { departments: [] }],
    ["another department", { departments: ["support"] }],
    ["no director role", { roles: ["standard"] }],
    ["only the admin role", { roles: ["admin"], departments: [] }],
  ])("holds exactly the passages the ACL oracle still allows with %s", async (change, now) => {
    const requestId = `rq-${change.replaceAll(" ", "-")}`;
    const first = await ask(requestId, ASKER);
    const asker = { ...ASKER, ...now };
    const again = await ask(requestId, asker);
    const allowed = DOCUMENTS.filter((document) => canAccessChunk({ userId: asker.id, ...asker }, document).allowed);
    expect(allowed.length).toBeLessThan(DOCUMENTS.length);
    expect(documentsOf(again)).toEqual(allowed.map((document) => document.documentId).sort());
    for (const { documentId, title } of DOCUMENTS.filter((document) => !allowed.includes(document))) {
      expect(JSON.stringify(again)).not.toContain(documentId);
      expect(JSON.stringify(again)).not.toContain(title);
    }
    expect(again.assistantMessageId).toBe(first.assistantMessageId);
    expect(again.structuredAnswer).toEqual(first.structuredAnswer);
    // Nothing stored changed: with the access back, so is the reply.
    expect(await ask(requestId, ASKER)).toEqual(first);
  });

  it("a refusal stays the same refusal, and neither its passages nor its closest documents name one the asker lost", async () => {
    const resend = (now: Partial<DirectoryRecord> = {}) => ask("rq-refusal", { ...ASKER, ...now }, env.CORPUS_DB, "INSUFFICIENT_EVIDENCE");
    // Why it refused is a detail for the evals, sent once and never stored.
    const { refusalReason, ...first } = await resend();
    expect(refusalReason).toBe("model_abstained_with_evidence");
    expect(first.structuredAnswer.answerType).toBe("insufficient_evidence");
    expect(first.closestDocuments!.length).toBeGreaterThan(0);
    expect(await resend()).toEqual(first);

    const lost = { roles: ["admin"], departments: [] };
    const again = await resend(lost);
    expect(again.structuredAnswer).toEqual(first.structuredAnswer);
    const readable = ["doc-travel-everyone", "doc-travel-mine"];
    expect(documentsOf(again)).toEqual(readable);
    expect(again.closestDocuments!.map(({ documentId }) => documentId).sort()).toEqual(readable);
    for (const { documentId, title } of DOCUMENTS.filter((document) => !readable.includes(document.documentId))) {
      expect(JSON.stringify(again)).not.toContain(documentId);
      expect(JSON.stringify(again)).not.toContain(title);
    }
    expect(await resend()).toEqual(first);
  });

  it("leaves out a document whose readers were narrowed, and one that's gone, since", async () => {
    await ask("rq-narrowed", ASKER);
    await publish([
      travel("everyone", { accessScope: "department", allowedDepartments: ["finance"] }),
      ...DOCUMENTS.filter(({ documentId }) => documentId === "doc-travel-engineering"),
    ]);
    expect(documentsOf(await ask("rq-narrowed", ASKER))).toEqual(["doc-travel-engineering"]);
  });

  it("leaves out a version the asker can't read now, though they can read today's", async () => {
    await ask("rq-widened", ASKER);
    await publish([travel("directors", { accessScope: "public" }), DOCUMENTS[0]]);
    expect(documentsOf(await ask("rq-widened", { ...ASKER, roles: ["standard"] }))).toEqual(["doc-travel-everyone"]);
  });

  it("names no document when access can't be checked, or without a corpus", async () => {
    const first = await ask("rq-unchecked", ASKER);
    const failing = {
      prepare: (sql: string) => {
        if (sql.includes("json_each(?) p")) throw new Error("corpus read failed");
        return env.CORPUS_DB.prepare(sql);
      },
      batch: (statements: D1PreparedStatement[]) => env.CORPUS_DB.batch(statements),
    };
    for (const corpus of [failing, null]) {
      const again = await ask("rq-unchecked", ASKER, corpus);
      expect(documentsOf(again)).toEqual([]);
      expect(again.structuredAnswer).toEqual(first.structuredAnswer);
    }
  });
});
