import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it, vi } from "vitest";

import questionsFile from "../../../content/brightwell/questions.json";
import { canAccessChunk, type Principal } from "../../../src/lib/acl/access";
import { executeTurn } from "../../../src/lib/brain/execute-turn";
import type { ClosestDocument } from "../../../src/lib/contracts/chat";
import { brightwellSeedDocuments } from "../../../src/lib/eval/brightwell-seed";
import { loadClosestDocuments } from "../../../src/lib/store/closest-documents";
import { loadConversationForUi } from "../../../src/lib/store/conversation-queries";
import { promoteGeneration } from "../../../src/lib/store/corpus-d1";
import { seedCorpusDocuments } from "../../../src/lib/store/corpus-seed";
import { call, MAYA, seedChatCorpus } from "./chat-helpers";
import { seedPersonas, seedPrincipals, type PersonaId } from "./seed";

let cookies: Record<PersonaId, string>;

type Answer = {
  conversationId: string;
  assistantMessageId: string;
  structuredAnswer: { answerType: string };
  retrieval: { results: Array<{ documentId: string | null }> };
  closestDocuments?: ClosestDocument[];
};

async function ask(cookie: string, question: string, requestId: string, extra: Record<string, unknown> = {}): Promise<Answer> {
  const response = await call("/turns", cookie, { json: { question, requestId, ...extra } });
  expect(response.status).toBe(200);
  return (await response.json()) as Answer;
}

async function reopen(turn: Answer, cookie: string) {
  const text = await (await call(`/conversations/${turn.conversationId}`, cookie)).text();
  const { turns } = JSON.parse(text) as { turns: Array<{ answerType: string; closestDocuments?: ClosestDocument[] }> };
  return { text, turn: turns[0] };
}

const titles = (documents: ClosestDocument[] | undefined) => (documents ?? []).map(({ title }) => title);

/** Restricts one document, catalog and chunks alike, for the length of `during`. */
async function restricted(documentId: string, during: () => Promise<void>) {
  const set = (scope: string, departments: string) =>
    env.CORPUS_DB.batch(
      ["document_catalog", "chunks"].map((table) =>
        env.CORPUS_DB.prepare(`UPDATE ${table} SET access_scope = ?, allowed_departments = ? WHERE document_id = ?`).bind(
          scope,
          departments,
          documentId,
        ),
      ),
    );
  await set("department", '["finance"]');
  try {
    await during();
  } finally {
    await set("public", "[]");
  }
}

beforeAll(async () => {
  await seedPrincipals();
  cookies = await seedPersonas();
  await seedChatCorpus();
});

describe("a refusal's closest documents", () => {
  const QUESTION = "refund escalation retention procedure";

  it("come with the answer and again when the chat is reopened, and the turn stays a refusal", async () => {
    const turn = await ask(cookies["member-maya"], QUESTION, "closest-stored");
    expect(turn.structuredAnswer.answerType).toBe("insufficient_evidence");
    expect(turn.closestDocuments).toHaveLength(3);
    const read = new Set(turn.retrieval.results.map(({ documentId }) => documentId));
    for (const { documentId, section } of turn.closestDocuments!) {
      expect(read).toContain(documentId);
      expect(section).toBe("Summary");
    }

    const { turn: reopened } = await reopen(turn, cookies["member-maya"]);
    expect(reopened.closestDocuments).toEqual(turn.closestDocuments);
    expect(reopened.answerType).toBe("insufficient_evidence");
    const row = await env.OPERATIONS_DB.prepare(`SELECT answer_type FROM messages WHERE id = ?`)
      .bind(turn.assistantMessageId)
      .first();
    expect(row).toEqual({ answer_type: "insufficient_evidence" });
  });

  it("lose a document, title and all, once the person can't read it, and get it back with their access", async () => {
    const turn = await ask(cookies["member-maya"], QUESTION, "closest-revoked");
    const [lost] = turn.closestDocuments!;
    await restricted(lost.documentId, async () => {
      const { text, turn: reopened } = await reopen(turn, cookies["member-maya"]);
      expect(text).not.toContain(lost.title);
      expect(text).not.toContain(lost.documentId);
      expect(titles(reopened.closestDocuments)).toEqual(expect.arrayContaining(titles(turn.closestDocuments!.slice(1))));
    });
    expect((await reopen(turn, cookies["member-maya"])).turn.closestDocuments).toEqual(turn.closestDocuments);
  });

  it("a question about one document names it only while the person can read it", async () => {
    const scopeDocumentId = "doc-public-security";
    const { conversationId } = await ask(cookies["member-maya"], "Who feeds the office cat?", "scope-title", { scopeDocumentId });
    const read = async () => {
      const { turns } = (await (await call(`/conversations/${conversationId}`, cookies["member-maya"])).json()) as {
        turns: Array<{ answerType: string; scopeTitle?: string }>;
      };
      return turns[0];
    };
    const { title } = (await env.CORPUS_DB.prepare("SELECT title FROM document_catalog WHERE document_id = ?")
      .bind(scopeDocumentId)
      .first<{ title: string }>())!;
    expect(await read()).toMatchObject({ answerType: "insufficient_evidence", scopeTitle: title });
    await restricted(scopeDocumentId, async () => expect(await read()).not.toHaveProperty("scopeTitle"));
  });

  it("are absent alike for a question about a hidden document and one about nothing", async () => {
    const hidden = await ask(cookies["member-maya"], "budget approval finance limit", "closest-hidden");
    const nothing = await ask(cookies["member-maya"], "zyxwv quasar plimsoll", "closest-nothing");
    expect((await ask(cookies["member-maya"], QUESTION, "closest-some")).closestDocuments).toBeDefined();
    for (const turn of [hidden, nothing]) {
      expect(turn.structuredAnswer.answerType).toBe("insufficient_evidence");
      expect(turn).not.toHaveProperty("closestDocuments");
      const { text, turn: reopened } = await reopen(turn, cookies["member-maya"]);
      expect(reopened).not.toHaveProperty("closestDocuments");
      expect(text).not.toContain("Budget Approval Policy");
    }
  });

  it("in View as are only what the admin and the person can both read", async () => {
    // Priya's own document answers best for her, and Jordan can't read it.
    const question = "escalate P0 tickets escalation";
    const own = await ask(cookies["member-priya"], question, "closest-priya");
    expect(titles(own.closestDocuments)).toContain("Support Playbook");
    const viewed = await ask(cookies["member-jordan"], question, "closest-view-as", { assumePrincipalId: "member-priya" });
    expect(viewed.structuredAnswer.answerType).toBe("insufficient_evidence");
    expect(viewed.retrieval.results.map(({ documentId }) => documentId)).toContain("doc-support-playbook");
    expect(titles(viewed.closestDocuments)).not.toContain("Support Playbook");
  });

  it("drop a section the live document no longer has, and keep the document under today's title", async () => {
    const turn = await ask(cookies["member-maya"], QUESTION, "closest-renamed");
    const [first, ...others] = turn.closestDocuments!;
    expect(first.section).toBe("Summary");
    const live = `WHERE document_id = ? AND generation_id = (SELECT active_generation_id FROM corpus_state)`;
    const stored = await env.CORPUS_DB.prepare(`SELECT title, headings_json FROM document_catalog ${live}`)
      .bind(first.documentId)
      .first<{ title: string; headings_json: string }>();
    const write = (title: string, headings: string) =>
      env.CORPUS_DB.prepare(`UPDATE document_catalog SET title = ?, headings_json = ? ${live}`)
        .bind(title, headings, first.documentId)
        .run();
    await write("Renamed Policy", '["Renamed"]');
    try {
      const { turn: reopened } = await reopen(turn, cookies["member-maya"]);
      expect(reopened.closestDocuments).toEqual([{ ...first, title: "Renamed Policy", section: null }, ...others]);
    } finally {
      await write(stored!.title, stored!.headings_json);
    }
  });

  it("never cost the person their refusal when they can't be read, fresh or reopened", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    // Only this lookup joins the live generation to a list of ids it was given.
    const corpus = {
      prepare: (sql: string) => {
        if (sql.includes("c.document_id AS document_id, c.title AS title")) throw new Error("D1 is down");
        return env.CORPUS_DB.prepare(sql);
      },
      batch: env.CORPUS_DB.batch.bind(env.CORPUS_DB),
    };
    try {
      const answer = await executeTurn({
        operations: env.OPERATIONS_DB as never,
        corpus: corpus as never,
        lockFor: (id) => env.CONVERSATION.getByName(id),
        principal: MAYA,
        question: QUESTION,
        requestId: "closest-down",
      });
      expect(answer.structuredAnswer.answerType).toBe("insufficient_evidence");
      expect(answer).not.toHaveProperty("closestDocuments");
      expect(logged.mock.calls).toEqual([["closest_documents_load_failed"]]);

      const { turns } = await loadConversationForUi(env.OPERATIONS_DB, answer.conversationId!, MAYA.id, corpus as never, {
        reader: { userId: MAYA.id, roles: MAYA.roles, departments: MAYA.departments },
      });
      expect(turns).toMatchObject([{ question: QUESTION, answerType: "insufficient_evidence" }]);
      expect(turns[0]).not.toHaveProperty("closestDocuments");
      expect(logged.mock.calls).toEqual([["closest_documents_load_failed"], ["closest_documents_load_failed"]]);
    } finally {
      logged.mockRestore();
    }
  });
});

describe("over the Brightwell questions", () => {
  const documents = new Map(brightwellSeedDocuments().map((document) => [document.documentId, document]));
  let generationId: string;

  beforeAll(async () => {
    ({ generationId } = await seedCorpusDocuments({ db: env.CORPUS_DB, documents: [...documents.values()] }));
    await promoteGeneration(env.CORPUS_DB, generationId);
  });

  it("name only what the access rules allow, for every question and every principal, whatever the passages hold", async () => {
    const principals = Object.values(questionsFile.principals).map(
      ({ user_id, roles, departments }): Principal => ({ userId: user_id, roles, departments }),
    );
    // Passages no search would mix: the documents this question's own person must never see first, then the ones that
    // answer it, then ten more that together cover the whole corpus.
    const all = [...documents.keys()];
    const refusals = questionsFile.questions.map((question, at) => ({
      id: question.id,
      passages: [
        ...question.forbidden_document_ids,
        ...question.expected_document_ids,
        ...Array.from({ length: 10 }, (_, step) => all[(at * 10 + step) % all.length]),
      ].map((documentId, rank) => ({ documentId, section: "Section", score: 1 - rank / 100, rank })),
    }));
    const allowed = (principal: Principal, documentId: string) => {
      const { accessScope, allowedRoles, allowedDepartments, metadata } = documents.get(documentId)!;
      const ownerUserId = typeof metadata?.owner_user_id === "string" ? metadata.owner_user_id : "";
      return canAccessChunk(principal, { accessScope, allowedRoles, allowedDepartments, ownerUserId, metadata } as never).allowed;
    };
    let [named, left] = [0, 0];
    for (const principal of principals) {
      const closest = await loadClosestDocuments(env.CORPUS_DB, [principal], refusals);
      for (const { id, passages } of refusals) {
        // The oracle's own list: the readable documents in rank order, each once, three at most.
        const unique = [...new Set(passages.map(({ documentId }) => documentId))];
        const expected = unique.filter((documentId) => allowed(principal, documentId)).slice(0, 3);
        expect((closest.get(id) ?? []).map(({ documentId }) => documentId), `${id} as ${principal.userId}`).toEqual(expected);
        named += expected.length;
        left += unique.filter((documentId) => !allowed(principal, documentId)).length;
      }
    }
    expect(refusals).toHaveLength(120);
    expect(named).toBeGreaterThan(1000);
    expect(left).toBeGreaterThan(1000);
  });
});
