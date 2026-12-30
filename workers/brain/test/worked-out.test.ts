import { env } from "cloudflare:workers";
import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { beforeAll, describe, expect, it } from "vitest";

import { executeTurn, type ExecuteTurnInput } from "../../../src/lib/brain/execute-turn";
import { runViewAsTurn } from "../../../src/lib/brain/view-as-turn";
import type { DocumentResponse } from "../../../src/lib/contracts/library";
import { promoteGeneration } from "../../../src/lib/store/corpus-d1";
import { seedCorpusDocuments } from "../../../src/lib/store/corpus-seed";
import type { OperationsDatabase } from "../../../src/lib/store/conversations";
import { call, MAYA } from "./chat-helpers";
import { seedPersonas, seedPrincipals, type PersonaId } from "./seed";

const PRIMARY = "A page that is not acknowledged is sent to the secondary after 10 minutes.";
const SECONDARY = "If the secondary does not acknowledge within a further 10 minutes, the page goes to the engineering manager.";
const SUM = "Worked out from the figures above: 10 minutes + 10 minutes = 20 minutes.";
const PARAGRAPHS = [
  { text: PRIMARY, citations: ["[1]"] },
  { text: SECONDARY, citations: ["[1]"] },
  { text: SUM, citations: ["[1]"], kind: "worked_out" },
];
const DOCUMENT = "bw_engineering_on_call_rotation";

let cookies: Record<PersonaId, string>;

/** Makes this the live version of the policy. */
async function goLive(body: string): Promise<void> {
  const seeded = await seedCorpusDocuments({
    db: env.CORPUS_DB,
    documents: [
      {
        documentId: DOCUMENT,
        title: "On-Call Rotation Policy",
        sourceName: "On-Call Rotation Policy",
        sourcePath: "brightwell/engineering/on-call-rotation.md",
        accessScope: "public",
        allowedRoles: [],
        allowedDepartments: [],
        body: `# On-Call Rotation Policy\n\n## Paging\n\n${body}`,
        metadata: { department: "engineering", version: "2.0", effective_date: "2026-01-12" },
      },
    ],
  });
  await promoteGeneration(env.CORPUS_DB, seeded.generationId);
}

beforeAll(async () => {
  await seedPrincipals();
  cookies = await seedPersonas();
  await goLive(`${PRIMARY} ${SECONDARY}`);
});

/** A turn that searches once and drafts `draft`. `read` gets everything the model was sent. */
function input(draft: string, read?: (sent: string) => void) {
  const faux = fauxProvider({ provider: "worked-out-faux" });
  faux.setResponses([
    fauxAssistantMessage([fauxToolCall("search_knowledge", { query: "page secondary engineering manager" })], { stopReason: "toolUse" }),
    fauxAssistantMessage([fauxText(draft)], { stopReason: "stop" }),
  ]);
  return {
    operations: env.OPERATIONS_DB as OperationsDatabase,
    corpus: env.CORPUS_DB as never,
    lockFor: (id: string) => env.CONVERSATION.getByName(id),
    question: "How many minutes after a page was first sent does it reach the engineering manager?",
    requestId: `req-${crypto.randomUUID().slice(0, 8)}`,
    runtime: {
      model: faux.getModel(),
      stream: ((model, context, options) => {
        read?.(JSON.stringify(context));
        return faux.provider.streamSimple(model, context, options);
      }) as NonNullable<ExecuteTurnInput["runtime"]>["stream"],
    },
  };
}
const DRAFT = `${PRIMARY} [1]\n\n${SECONDARY} [1]\n\nCALC: 10 minutes [1] + 10 minutes [1]`;

describe("an answer with a figure the host worked out", () => {
  it("is stored, reloaded, sent to the next turn and marks only the quoted sentences", async () => {
    const answer = await executeTurn({ ...input(DRAFT), principal: MAYA });
    expect(answer.structuredAnswer).toEqual({ answerType: "grounded", paragraphs: PARAGRAPHS });
    expect(answer.answer).not.toContain("CALC");

    const reload = async () => {
      const response = await call(`/conversations/${answer.conversationId}`, cookies["member-maya"]);
      return ((await response.json()) as { turns: Array<{ answer: typeof answer; changedDocumentIds?: string[] }> }).turns[0];
    };
    expect((await reload()).answer.structuredAnswer.paragraphs).toEqual(PARAGRAPHS);

    const reader = await call(`/documents/${DOCUMENT}?message=${answer.assistantMessageId}`, cookies["member-maya"]);
    expect(((await reader.json()) as DocumentResponse).spans).toHaveLength(2);

    let sent = "";
    await executeTurn({ ...input(DRAFT, (text) => (sent = text)), principal: MAYA, conversationId: answer.conversationId });
    expect(sent).toContain(`${SUM} [1]`);

    // The sum stands in no document. Only a change to a sentence it was read from makes the answer old.
    await goLive(`${PRIMARY} ${SECONDARY} Swaps are made in the calendar.`);
    expect((await reload()).changedDocumentIds).toBeUndefined();
    await goLive(`${PRIMARY} ${SECONDARY.replace("10 minutes", "20 minutes")}`);
    expect((await reload()).changedDocumentIds).toEqual([DOCUMENT]);
    await goLive(`${PRIMARY} ${SECONDARY}`);
  });

  it("says the same in View as", async () => {
    const answer = await runViewAsTurn({
      ...input(DRAFT),
      admin: { id: "member-jordan", subject: "jordan.ellis@brightwell.example", kind: "user", roles: ["admin"], departments: ["operations"] },
      assumePrincipalId: "member-priya",
    });
    expect(answer.structuredAnswer).toEqual({ answerType: "grounded", paragraphs: PARAGRAPHS });
  });
});
