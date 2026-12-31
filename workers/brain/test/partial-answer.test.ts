import { env } from "cloudflare:workers";
import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { beforeAll, describe, expect, it } from "vitest";

import { AGENT_BUDGETS } from "../../../src/lib/agent/budgets";
import { INSUFFICIENT_EVIDENCE_ANSWER, MISSING_PART_OF_ONE_TEXT, MISSING_PART_TEXT } from "../../../src/lib/answer/contract";
import { executeTurn, type ExecuteTurnInput } from "../../../src/lib/brain/execute-turn";
import { runViewAsTurn } from "../../../src/lib/brain/view-as-turn";
import type { ActivityResponse } from "../../../src/lib/contracts/admin-metrics";
import type { ToFixResponse } from "../../../src/lib/contracts/to-fix";
import { promoteGeneration } from "../../../src/lib/store/corpus-d1";
import { loadConversationForUi } from "../../../src/lib/store/conversation-queries";
import type { OperationsDatabase } from "../../../src/lib/store/conversations";
import { seedCorpusDocuments } from "../../../src/lib/store/corpus-seed";
import { call, MAYA } from "./chat-helpers";
import { seedPersonas, seedPrincipals, type PersonaId } from "./seed";

const NDA = "An NDA must be signed before any confidential information is shared.";
const TERM = "Each NDA has a fixed term of three years from signature.";
const QUESTION = "Do partners sign an NDA first, how long does the NDA run, and how quickly does Legal answer on a press release?";

let cookies: Record<PersonaId, string>;

beforeAll(async () => {
  await seedPrincipals();
  cookies = await seedPersonas();
  const seeded = await seedCorpusDocuments({
    db: env.CORPUS_DB,
    documents: [
      {
        documentId: "bw_legal_nda_policy",
        title: "NDA Policy",
        sourceName: "NDA Policy",
        sourcePath: "brightwell/legal/nda-policy.md",
        accessScope: "public",
        allowedRoles: [],
        allowedDepartments: [],
        body: `# NDA Policy\n\n## Signing\n\n${NDA} ${TERM}`,
        metadata: { department: "legal", version: "1.0", effective_date: "2026-01-01" },
      },
    ],
  });
  await promoteGeneration(env.CORPUS_DB, seeded.generationId);
});

/** A turn that searches past the cap (or `searches` times), then ends on two found facts and the not-enough-evidence sentence. */
function input(searches = AGENT_BUDGETS.maxSearchKnowledge + 1): Pick<ExecuteTurnInput, "operations" | "corpus" | "lockFor" | "question" | "requestId" | "runtime"> {
  const faux = fauxProvider({ provider: "partial-answer-faux" });
  faux.setResponses([
    ...Array.from({ length: searches }, () =>
      fauxAssistantMessage([fauxToolCall("search_knowledge", { query: "NDA signed term" })], { stopReason: "toolUse" }),
    ),
    fauxAssistantMessage([fauxText(`${NDA} [1]\n\n${TERM} [1]\n\n${INSUFFICIENT_EVIDENCE_ANSWER}`)], { stopReason: "stop" }),
  ]);
  return {
    operations: env.OPERATIONS_DB as OperationsDatabase,
    corpus: env.CORPUS_DB as never,
    lockFor: (id) => env.CONVERSATION.getByName(id),
    question: QUESTION,
    requestId: `req-${crypto.randomUUID().slice(0, 8)}`,
    runtime: { model: faux.getModel(), stream: faux.provider.streamSimple as never },
  };
}

const PARAGRAPHS = [
  { text: NDA, citations: ["[1]"] },
  { text: TERM, citations: ["[1]"] },
  { text: MISSING_PART_TEXT, citations: [], kind: "missing_part" },
];

describe("an answer with a missing part", () => {
  it("is stored, reloaded, searched and counted as an answered turn", async () => {
    const answer = await executeTurn({ ...input(), principal: MAYA });
    expect(answer.structuredAnswer).toEqual({ answerType: "grounded", paragraphs: PARAGRAPHS });
    expect(answer.refusalReason).toBeUndefined();

    const reloaded = await loadConversationForUi(env.OPERATIONS_DB as OperationsDatabase, answer.conversationId!, MAYA.id);
    expect(reloaded.turns[0].answerType).toBe("grounded");
    expect(reloaded.turns[0].answer?.structuredAnswer.paragraphs).toEqual(PARAGRAPHS);
    expect(reloaded.turns[0].answer?.answer).toContain(MISSING_PART_TEXT);

    const found = await (await call("/search?q=fixed%20term%20signature", cookies["member-maya"])).json();
    expect(JSON.stringify(found)).toContain(answer.conversationId);

    const activity = (await (await call("/admin/activity?range=7d", cookies["member-jordan"])).json()) as ActivityResponse;
    expect(activity.rows.find((row) => row.messageId === answer.assistantMessageId)?.outcome).toBe("answered");
    const toFix = (await (await call("/admin/to-fix", cookies["member-jordan"])).json()) as ToFixResponse;
    expect(toFix.items.filter((item) => item.kind === "question")).toEqual([]);

    // Only a refusal offers a document request.
    const request = await call(`/messages/${answer.assistantMessageId}/request-document`, cookies["member-maya"], { method: "POST" });
    expect(request.status).toBe(400);
  });

  it("is the same when the turn had searches left", async () => {
    const answer = await executeTurn({ ...input(1), principal: MAYA });
    expect(answer.structuredAnswer).toEqual({ answerType: "grounded", paragraphs: PARAGRAPHS });
  });

  it("speaks of the one document when the question was about one, stored or not, also later", async () => {
    const says = [...PARAGRAPHS.slice(0, 2), { text: MISSING_PART_OF_ONE_TEXT, citations: [], kind: "missing_part" }];
    const scoped = { ...input(1), principal: MAYA, scopeDocumentId: "bw_legal_nda_policy" };
    const answer = await executeTurn(scoped);
    expect(answer.structuredAnswer).toEqual({ answerType: "grounded", paragraphs: says });
    const reloaded = await loadConversationForUi(env.OPERATIONS_DB as OperationsDatabase, answer.conversationId!, MAYA.id);
    expect(reloaded.turns[0].answer?.structuredAnswer.paragraphs).toEqual(says);
    const unsaved = await executeTurn({ ...scoped, ...input(1), persistConversation: false });
    expect(unsaved.structuredAnswer.paragraphs).toEqual(says);
  });

  it("says the same in View as", async () => {
    const answer = await runViewAsTurn({
      ...input(),
      admin: { id: "member-jordan", subject: "jordan.ellis@brightwell.example", kind: "user", roles: ["admin"], departments: ["operations"] },
      assumePrincipalId: "member-priya",
    });
    expect(answer.structuredAnswer).toEqual({ answerType: "grounded", paragraphs: PARAGRAPHS });
    expect(answer).not.toHaveProperty("adminDiagnostic");
  });
});
