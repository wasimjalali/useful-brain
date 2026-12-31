import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";

import { loadConversationForUi } from "../../../src/lib/store/conversation-queries";
import { call, seedChatCorpus, seedGroundedAnswer } from "./chat-helpers";
import { seedCorpusDocuments } from "../../../src/lib/store/corpus-seed";
import { CORPUS_DOCUMENTS, seedPersonas, seedPrincipals, type PersonaId } from "./seed";

let cookies: Record<PersonaId, string>;
let generationId: string;

beforeAll(async () => {
  await seedPrincipals();
  cookies = await seedPersonas();
  generationId = (await seedChatCorpus()).generationId;
});

type Evidence = {
  chunkId: string;
  text: string;
  source: string;
  documentId: string | null;
  documentTitle: string | null;
  effectiveDate?: string | null;
  reviewBy?: string | null;
};
type Turn = {
  id: string;
  requestId?: string;
  question: string;
  error: string | null;
  cancelled?: boolean;
  errorRetryable?: boolean;
  answerType?: string;
  latencyMs?: number | null;
  passagesRetrieved?: number | null;
  feedback?: "up" | "down" | null;
  documentRequested?: boolean;
  answer: {
    structuredAnswer: { answerType: string };
    retrieval: { results: Evidence[] };
  } | null;
};

async function ask(cookie: string, question: string, requestId: string) {
  const res = await call("/turns", cookie, { json: { question, requestId } });
  return (await res.json()) as { conversationId: string; assistantMessageId: string };
}

async function turnsOf(conversationId: string, cookie: string): Promise<Turn[]> {
  const res = await call(`/conversations/${conversationId}`, cookie);
  expect(res.status).toBe(200);
  return ((await res.json()) as { turns: Turn[] }).turns;
}

describe("GET /conversations/:id additive fields", () => {
  it("a grounded turn carries metrics, defaults and per-evidence document id and title", async () => {
    const turn = await seedGroundedAnswer({ owner: "member-maya", requestId: "payload-grounded", generationId });
    const [shown] = await turnsOf(turn.conversationId, cookies["member-maya"]);
    expect(shown.requestId).toBe("payload-grounded");
    expect(shown.answerType).toBe("grounded");
    expect(shown.latencyMs).toBe(1234);
    expect(shown.passagesRetrieved).toBe(2);
    expect(shown.feedback).toBeNull();
    expect(shown.documentRequested).toBe(false);

    const stored = (
      await env.OPERATIONS_DB.prepare(
        `SELECT chunk_id, text, document_id FROM evidence_snapshots WHERE message_id = ? ORDER BY rank`,
      )
        .bind(turn.assistantMessageId)
        .all<{ chunk_id: string; text: string; document_id: string | null }>()
    ).results;
    const results = shown.answer!.retrieval.results;
    expect(results).toHaveLength(stored.length);
    for (const [index, row] of results.entries()) {
      expect(row.text).toBe(stored[index].text);
      expect(row.documentId).toBe(stored[index].document_id);
    }
    const handbook = results.find((r) => r.documentId === "doc-public-handbook");
    expect(handbook?.documentTitle).toBe("Employee Handbook");
  });

  it("gives a source with the cited version's effective date and the live review date, only while the reader can read both", async () => {
    // The handbook as an older generation had it; the live one says 2026-01-01 and 2027-01-01.
    const older = await seedCorpusDocuments({
      db: env.CORPUS_DB,
      documents: [{ ...CORPUS_DOCUMENTS[0], metadata: { department: "hr", effective_date: "2024-05-01", review_by: "2025-05-01" } }],
    });
    const turn = await seedGroundedAnswer({ owner: "member-maya", requestId: "payload-dates", generationId: older.generationId });
    const card = async () => {
      const [shown] = await turnsOf(turn.conversationId, cookies["member-maya"]);
      return shown.answer!.retrieval.results[0];
    };
    const restrict = (generation: string, scope: string, departments: string) =>
      env.CORPUS_DB.prepare(
        `UPDATE document_catalog SET access_scope = ?, allowed_departments = ?
         WHERE generation_id = ? AND document_id = 'doc-public-handbook'`,
      )
        .bind(scope, departments, generation)
        .run();
    expect(await card()).toMatchObject({ effectiveDate: "2024-05-01", reviewBy: "2027-01-01" });

    for (const generation of [older.generationId, generationId]) {
      await restrict(generation, "department", '["finance"]');
      const hidden = await card();
      expect(hidden).toMatchObject({ hidden: "lost", citationLabel: "[1]", text: "", source: "", section: "", documentTitle: null });
      expect(hidden).not.toHaveProperty("effectiveDate");
      expect(hidden).not.toHaveProperty("reviewBy");
      await restrict(generation, "public", "[]");
    }
    expect(await card()).toHaveProperty("effectiveDate", "2024-05-01");
  });

  it("hides scores, generation id and chunk ids from a member, and shows them to a diagnostics view", async () => {
    const turn = await seedGroundedAnswer({ owner: "member-maya", requestId: "payload-diag", generationId });
    await env.OPERATIONS_DB.prepare(
      `UPDATE evidence_snapshots SET vector_score = 0.81, keyword_score = 0.62, fused_score = 0.7, rerank_score = 0.93 WHERE message_id = ?`,
    )
      .bind(turn.assistantMessageId)
      .run();
    const res = await call(`/conversations/${turn.conversationId}`, cookies["member-maya"]);
    const raw = await res.text();
    const view = JSON.parse(raw) as { turns: Array<{ answer: { corpusGenerationId?: string | null; retrieval: { results: Array<Record<string, unknown>> } } }> };
    const answer = view.turns[0].answer;
    expect(answer.corpusGenerationId ?? null).toBeNull();
    for (const row of answer.retrieval.results) {
      expect(row.vectorScore ?? null).toBeNull();
      expect(row.keywordScore ?? null).toBeNull();
      expect(row.fusedScore ?? null).toBeNull();
      expect(row.rerankScore ?? null).toBeNull();
      expect(row.score).toBe(0);
      expect(row.chunkId).not.toBe("handbook__chunk_001");
      expect(row.text).toBe("Leave accrues monthly.");
    }
    expect(new Set(answer.retrieval.results.map((r) => r.chunkId)).size).toBe(answer.retrieval.results.length);
    expect(raw).not.toContain("handbook__chunk_001");
    expect(raw).not.toContain(generationId);

    const admin = await loadConversationForUi(env.OPERATIONS_DB, turn.conversationId, "member-maya", env.CORPUS_DB, {
      diagnostics: true,
      reader: { userId: "member-maya", roles: ["standard"], departments: ["engineering"] },
    });
    const shown = admin.turns[0].answer!;
    expect(shown.corpusGenerationId).toBe(generationId);
    expect(shown.retrieval.results[0]).toMatchObject({
      chunkId: "handbook__chunk_001",
      score: 0.8,
      vectorScore: 0.81,
      keywordScore: 0.62,
      fusedScore: 0.7,
      rerankScore: 0.93,
    });
  });

  it("evidence text comes from the stored snapshot even after the live chunks change", async () => {
    const turn = await seedGroundedAnswer({ owner: "member-maya", requestId: "payload-snapshot", generationId });
    await env.CORPUS_DB.prepare(`UPDATE chunks SET content = 'REWRITTEN AFTER THE ANSWER'`).run();
    const [shown] = await turnsOf(turn.conversationId, cookies["member-maya"]);
    expect(shown.answer!.retrieval.results.length).toBeGreaterThan(0);
    for (const row of shown.answer!.retrieval.results) {
      expect(row.text).not.toContain("REWRITTEN");
    }
  });

  it("documentTitle is null when the catalog has no row for that document and generation", async () => {
    const turn = await seedGroundedAnswer({ owner: "member-maya", requestId: "payload-notitle", generationId });
    await env.CORPUS_DB.prepare(`DELETE FROM document_catalog`).run();
    const [shown] = await turnsOf(turn.conversationId, cookies["member-maya"]);
    for (const row of shown.answer!.retrieval.results) {
      expect(row.documentTitle).toBeNull();
    }
  });

  it("reports feedback and a requested document for the owner only", async () => {
    const turn = await ask(cookies["member-priya"], "Zyxwv quasar plimsoll?", "payload-insufficient");
    let [shown] = await turnsOf(turn.conversationId, cookies["member-priya"]);
    expect(shown.answerType).toBe("insufficient_evidence");
    expect(shown.documentRequested).toBe(false);

    await call(`/messages/${turn.assistantMessageId}/feedback`, cookies["member-priya"], { json: { value: "down" } });
    await call(`/messages/${turn.assistantMessageId}/request-document`, cookies["member-priya"], { method: "POST" });
    [shown] = await turnsOf(turn.conversationId, cookies["member-priya"]);
    expect(shown.feedback).toBe("down");
    expect(shown.documentRequested).toBe(true);

    // The same question later on a new answer still reads as requested.
    const again = await ask(cookies["member-priya"], "zyxwv  QUASAR plimsoll?", "payload-insufficient-2");
    const [repeat] = await turnsOf(again.conversationId, cookies["member-priya"]);
    expect(repeat.documentRequested).toBe(true);
    expect(repeat.feedback).toBeNull();

    // Another member's feedback on the same message is never shown to this one.
    const other = await ask(cookies["member-maya"], "Zyxwv quasar plimsoll?", "payload-insufficient-3");
    const [mayaTurn] = await turnsOf(other.conversationId, cookies["member-maya"]);
    expect(mayaTurn.feedback).toBeNull();
    expect(mayaTurn.documentRequested).toBe(false);
  });

  it("does not collapse the stored answer type", async () => {
    const turn = await seedGroundedAnswer({ owner: "member-maya", requestId: "payload-types", generationId });
    await env.OPERATIONS_DB.prepare(`UPDATE messages SET answer_type = 'unavailable' WHERE id = ?`)
      .bind(turn.assistantMessageId)
      .run();
    const [shown] = await turnsOf(turn.conversationId, cookies["member-maya"]);
    expect(shown.answerType).toBe("unavailable");
    expect(shown.answer!.structuredAnswer.answerType).toBe("insufficient_evidence");
  });

  it("a failed turn keeps its id so the client can retry it, and has no metrics", async () => {
    const turn = await seedGroundedAnswer({ owner: "member-maya", requestId: "payload-failed", generationId });
    await env.OPERATIONS_DB.prepare(
      `UPDATE messages SET status = 'failed', error_code = 'CANCELLED', answer_type = NULL WHERE id = ?`,
    )
      .bind(turn.assistantMessageId)
      .run();
    const [shown] = await turnsOf(turn.conversationId, cookies["member-maya"]);
    expect(shown.id).toBe(turn.assistantMessageId);
    expect(shown.requestId).toBe("payload-failed");
    expect(shown.answer).toBeNull();
    expect(shown.cancelled).toBe(true);
    expect(shown.errorRetryable).toBe(true);
  });
});
