import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { RUNNING_TURN_MAX_AGE_MS } from "../../../src/lib/cf/turn-events";
import { createPendingTurn, failTurn } from "../../../src/lib/store/conversations";
import { call, seedChatCorpus } from "./chat-helpers";
import { seedPersonas, seedPrincipals, type PersonaId } from "./seed";

let cookies: Record<PersonaId, string>;

beforeAll(async () => {
  await seedPrincipals();
  cookies = await seedPersonas();
  await seedChatCorpus();
});

const QUESTION = "How does leave work at Brightwell?";

async function failedTurn(owner: string, requestId: string, errorCode = "CANCELLED", scopeDocumentId?: string) {
  const pending = await createPendingTurn(env.OPERATIONS_DB, {
    ownerPrincipalId: owner,
    requestId,
    question: QUESTION,
    scopeDocumentId,
    now: 1_000,
  });
  await failTurn(env.OPERATIONS_DB, {
    assistantMessageId: pending.assistantMessageId,
    ownerPrincipalId: owner,
    errorCode,
    now: 1_001,
  });
  return pending;
}

const messageRows = async (conversationId: string) =>
  (
    await env.OPERATIONS_DB.prepare(
      `SELECT id, role, status, content, parent_user_message_id FROM messages WHERE conversation_id = ? ORDER BY created_at, id`,
    )
      .bind(conversationId)
      .all<{ id: string; role: string; status: string; content: string; parent_user_message_id: string | null }>()
  ).results;

describe("POST /turns { retryOfMessageId }", () => {
  it("is 404 for another member's failed message and an unknown id, and creates nothing", async () => {
    const failed = await failedTurn("member-maya", "retry-src-foreign");
    const before = await messageRows(failed.conversationId);
    for (const id of [failed.assistantMessageId, "m-no-such-message"]) {
      const res = await call("/turns", cookies["member-priya"], {
        json: { retryOfMessageId: id, requestId: `retry-foreign-${id}` },
      });
      expect(res.status).toBe(404);
    }
    expect(await messageRows(failed.conversationId)).toEqual(before);
  });

  it("rejects retrying an answer that did not fail (completed or pending) with 400", async () => {
    const done = await call("/turns", cookies["member-maya"], { json: { question: QUESTION, requestId: "retry-src-done" } });
    const doneBody = (await done.json()) as { assistantMessageId: string };
    const pending = await createPendingTurn(env.OPERATIONS_DB, {
      ownerPrincipalId: "member-maya",
      requestId: "retry-src-pending",
      question: QUESTION,
      now: Date.now(),
    });
    for (const id of [doneBody.assistantMessageId, pending.assistantMessageId]) {
      const res = await call("/turns", cookies["member-maya"], {
        json: { retryOfMessageId: id, requestId: `retry-nonfailed-${id}` },
      });
      expect(res.status).toBe(400);
    }
  });

  it("rejects a malformed retry id", async () => {
    const res = await call("/turns", cookies["member-maya"], {
      json: { retryOfMessageId: { $ne: 1 }, requestId: "retry-malformed" },
    });
    expect(res.status).toBe(400);
  });

  it("re-runs the saved user message, ignores client text and conversation id, and adds no user row", async () => {
    const failed = await failedTurn("member-maya", "retry-src-ok");
    const userMessage = (await messageRows(failed.conversationId)).find((m) => m.role === "user")!;
    const res = await call("/turns", cookies["member-maya"], {
      json: {
        retryOfMessageId: failed.assistantMessageId,
        requestId: "retry-ok-1",
        question: "client resent different text",
        conversationId: "c-someone-else",
      },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      question: string;
      conversationId: string;
      assistantMessageId: string;
    };
    expect(body.question).toBe(QUESTION);
    expect(body.conversationId).toBe(failed.conversationId);
    expect(body.assistantMessageId).not.toBe(failed.assistantMessageId);

    const rows = await messageRows(failed.conversationId);
    expect(rows.filter((m) => m.role === "user")).toHaveLength(1);
    expect(rows.filter((m) => m.role === "assistant").map((m) => m.status).sort()).toEqual(["completed", "failed"]);
    const retried = rows.find((m) => m.id === body.assistantMessageId)!;
    expect(retried.parent_user_message_id).toBe(userMessage.id);
    expect(rows.some((m) => m.content === "client resent different text")).toBe(false);
  });

  it("is idempotent per original message and request id: the same retry replays", async () => {
    const failed = await failedTurn("member-maya", "retry-src-idem");
    const send = () =>
      call("/turns", cookies["member-maya"], {
        json: { retryOfMessageId: failed.assistantMessageId, requestId: "retry-idem-1" },
      });
    const first = (await (await send()).json()) as { assistantMessageId: string };
    const second = await send();
    expect(second.status).toBe(200);
    expect(((await second.json()) as { assistantMessageId: string }).assistantMessageId).toBe(first.assistantMessageId);
    const rows = await messageRows(failed.conversationId);
    expect(rows.filter((m) => m.role === "assistant")).toHaveLength(2);
    expect(rows.filter((m) => m.role === "user")).toHaveLength(1);
  });

  it("the conversation view shows the retried answer once, not the failed attempt beside it", async () => {
    const failed = await failedTurn("member-maya", "retry-src-view");
    await call("/turns", cookies["member-maya"], {
      json: { retryOfMessageId: failed.assistantMessageId, requestId: "retry-view-1" },
    });
    const conversation = (await (await call(`/conversations/${failed.conversationId}`, cookies["member-maya"])).json()) as {
      turns: Array<{ question: string; answer: unknown; error: string | null }>;
    };
    expect(conversation.turns).toHaveLength(1);
    expect(conversation.turns[0].answer).not.toBeNull();
  });

  async function sibling(failed: Awaited<ReturnType<typeof failedTurn>>, id: string, status: string, at: number) {
    const userMessage = (await messageRows(failed.conversationId)).find((m) => m.role === "user")!;
    await env.OPERATIONS_DB.prepare(
      `INSERT INTO messages (id, conversation_id, role, content, status, answer_type, error_code, parent_user_message_id, created_at, updated_at)
       VALUES (?, ?, 'assistant', ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        id,
        failed.conversationId,
        status === "completed" ? "answer" : "",
        status,
        status === "completed" ? "grounded" : null,
        status === "failed" ? "RATE_LIMITED" : null,
        userMessage.id,
        at,
        at,
      )
      .run();
  }
  type View = { turns: Array<{ id: string; answer: unknown; error: string | null }> };
  const viewOf = async (conversationId: string) =>
    (await (await call(`/conversations/${conversationId}`, cookies["member-maya"])).json()) as View;

  it("a retried older question keeps its place in the conversation", async () => {
    const first = await failedTurn("member-maya", "retry-src-order");
    const second = await createPendingTurn(env.OPERATIONS_DB, {
      ownerPrincipalId: "member-maya",
      conversationId: first.conversationId,
      requestId: "retry-order-second",
      question: "Asked second",
      now: 2_000,
    });
    await failTurn(env.OPERATIONS_DB, {
      assistantMessageId: second.assistantMessageId,
      ownerPrincipalId: "member-maya",
      errorCode: "CANCELLED",
      now: 2_001,
    });
    await sibling(first, "retry-order-ok", "completed", 3_000);
    const view = await viewOf(first.conversationId);
    expect(view.turns.map((t) => t.id)).toEqual(["retry-order-ok", second.assistantMessageId]);
  });

  it("keeps a failed attempt, with its Retry, when the only later attempt is still pending", async () => {
    const failed = await failedTurn("member-maya", "retry-src-pendsib", "PROVIDER_TEMPORARY");
    await sibling(failed, "retry-pend-sib", "pending", Date.now());
    const view = await viewOf(failed.conversationId);
    expect(view.turns.map((t) => t.id)).toEqual([failed.assistantMessageId]);
    expect(view.turns[0].error).not.toBeNull();
  });

  it("shows the completed answer, not a newer failed duplicate from a second tab", async () => {
    const failed = await failedTurn("member-maya", "retry-src-twotabs");
    await sibling(failed, "retry-tab-ok", "completed", 2_000);
    await sibling(failed, "retry-tab-late-fail", "failed", 3_000);
    const view = await viewOf(failed.conversationId);
    expect(view.turns.map((t) => t.id)).toEqual(["retry-tab-ok"]);
  });

  it("a retry refused as busy hides neither how the question ended nor its Retry", async () => {
    const stopped = await failedTurn("member-maya", "retry-src-refused");
    // Its error code is RATE_LIMITED.
    await sibling(stopped, "retry-refused-sib", "failed", 2_000);
    expect((await viewOf(stopped.conversationId)).turns).toMatchObject([{ id: stopped.assistantMessageId, cancelled: true }]);
    const res = await call("/turns", cookies["member-maya"], {
      json: { retryOfMessageId: stopped.assistantMessageId, requestId: "retry-refused-1" },
    });
    expect(res.status).toBe(200);
    const view = await viewOf(stopped.conversationId);
    expect(view.turns).toHaveLength(1);
    expect(view.turns[0].answer).not.toBeNull();
  });

  it("lists an answer whose run died as failed, and its Retry takes the chat over from it", async () => {
    const died = await createPendingTurn(env.OPERATIONS_DB, {
      ownerPrincipalId: "member-maya",
      requestId: "retry-src-died",
      question: QUESTION,
      now: Date.now() - RUNNING_TURN_MAX_AGE_MS - 1_000,
    });
    // Its worker is gone, so nothing ever released the chat.
    const lock = env.CONVERSATION.getByName(died.conversationId);
    await lock.acquire(died.assistantMessageId);
    await runInDurableObject(lock, (_instance, state) => {
      state.storage.sql.exec("UPDATE run_lock SET acquired_at = acquired_at - ?", RUNNING_TURN_MAX_AGE_MS + 1_000);
    });
    expect((await viewOf(died.conversationId)).turns).toMatchObject([
      { id: died.assistantMessageId, requestId: "retry-src-died", question: QUESTION, answer: null, errorRetryable: true },
    ]);

    const res = await call("/turns", cookies["member-maya"], {
      json: { retryOfMessageId: died.assistantMessageId, requestId: "retry-died-1" },
    });
    expect(res.status).toBe(200);
    const view = await viewOf(died.conversationId);
    expect(view.turns).toHaveLength(1);
    expect(view.turns[0].answer).not.toBeNull();
  });

  it("refuses to retry a failed message that a later attempt already superseded", async () => {
    const failed = await failedTurn("member-maya", "retry-src-superseded");
    await sibling(failed, "retry-sup-ok", "completed", 2_000);
    const before = await messageRows(failed.conversationId);
    const res = await call("/turns", cookies["member-maya"], {
      json: { retryOfMessageId: failed.assistantMessageId, requestId: "retry-sup-1" },
    });
    expect(res.status).toBe(400);
    expect(await messageRows(failed.conversationId)).toEqual(before);
  });
});

describe("a question about one document", () => {
  const SCOPE = "doc-public-handbook";
  type Answer = {
    conversationId: string;
    assistantMessageId: string;
    retrieval: { results: Array<{ documentId?: string }> };
  };
  const post = (json: Record<string, unknown>) => call("/turns", cookies["member-maya"], { json });
  async function ask(json: Record<string, unknown>) {
    const response = await post(json);
    expect(response.status).toBe(200);
    const answer = (await response.json()) as Answer;
    return { ...answer, documents: [...new Set(answer.retrieval.results.map((item) => item.documentId))] };
  }
  const digests = async (...requestIds: string[]) =>
    (
      await env.OPERATIONS_DB.prepare(
        `SELECT DISTINCT payload_digest FROM request_id_claims WHERE request_id IN (${requestIds.map(() => "?").join(", ")})`,
      )
        .bind(...requestIds)
        .all()
    ).results;

  it("is asked in a chat that already has answers, and the chat then says which questions were about one", async () => {
    const first = await ask({ question: QUESTION, requestId: "scope-later-first" });
    expect(first.documents.length).toBeGreaterThan(1);
    const { conversationId } = first;
    const picked = await ask({ conversationId, question: QUESTION, requestId: "scope-later", scopeDocumentId: SCOPE });
    expect(picked.documents).toEqual([SCOPE]);
    const { turns } = (await (await call(`/conversations/${conversationId}`, cookies["member-maya"])).json()) as {
      turns: Array<{ scopeDocumentId?: string }>;
    };
    expect(turns.map((turn) => turn.scopeDocumentId)).toEqual([undefined, SCOPE]);
  });

  it("is not found in a chat with answers once the person can't read it, and nothing is stored", async () => {
    const { conversationId } = await ask({ question: QUESTION, requestId: "scope-lost-first" });
    const before = await messageRows(conversationId);
    const refused = await post({ conversationId, question: QUESTION, requestId: "scope-lost", scopeDocumentId: "doc-finance-policy" });
    expect(refused.status).toBe(404);
    expect(await messageRows(conversationId)).toEqual(before);
  });

  it("searches every document when the question has none stored, whatever the retry sends", async () => {
    const failed = await failedTurn("member-maya", "scope-none");
    const retried = await ask({
      retryOfMessageId: failed.assistantMessageId,
      requestId: "scope-none-retry",
      scopeDocumentId: SCOPE,
    });
    expect(retried.documents.length).toBeGreaterThan(1);
  });

  it("stays on that document when its failed first turn is retried, and the retry replays", async () => {
    const failed = await failedTurn("member-maya", "scope-failed", "PROVIDER_TEMPORARY", SCOPE);
    const retry = {
      retryOfMessageId: failed.assistantMessageId,
      requestId: "scope-failed-retry",
      scopeDocumentId: "doc-public-security",
    };
    const retried = await ask(retry);
    expect(retried.documents).toEqual([SCOPE]);
    expect(await digests("scope-failed", "scope-failed-retry")).toHaveLength(1);
    expect((await ask(retry)).assistantMessageId).toBe(retried.assistantMessageId);
  });

  it("stays on that document when it's asked again, also from the copy, and a later question doesn't", async () => {
    const first = await ask({ question: QUESTION, requestId: "scope-first", scopeDocumentId: SCOPE });
    const { conversationId } = first;
    const again = await ask({ conversationId, repeatOfMessageId: first.assistantMessageId, requestId: "scope-again" });
    expect(again.documents).toEqual([SCOPE]);
    const copy = await ask({ conversationId, repeatOfMessageId: again.assistantMessageId, requestId: "scope-copy" });
    expect(copy.documents).toEqual([SCOPE]);
    const next = await ask({ conversationId, question: QUESTION, requestId: "scope-next" });
    expect(next.documents.length).toBeGreaterThan(1);
  });

  describe("that was requested", () => {
    let asks = 0;
    beforeEach(() => env.OPERATIONS_DB.prepare(`DELETE FROM document_requests`).run());

    /** Its answer, a refusal unless told otherwise. */
    async function answered(scopeDocumentId: string, answerType = "insufficient_evidence") {
      const first = await ask({ question: QUESTION, requestId: `requested-${(asks += 1)}`, scopeDocumentId: SCOPE });
      await env.OPERATIONS_DB.batch([
        env.OPERATIONS_DB.prepare(`UPDATE messages SET answer_type = ? WHERE id = ?`).bind(answerType, first.assistantMessageId),
        env.OPERATIONS_DB.prepare(
          `UPDATE messages SET scope_document_id = ? WHERE id = (SELECT parent_user_message_id FROM messages WHERE id = ?)`,
        ).bind(scopeDocumentId, first.assistantMessageId),
      ]);
      return first;
    }
    const request = async (messageId: string) =>
      expect((await call(`/messages/${messageId}/request-document`, cookies["member-maya"], { json: {} })).status).toBe(200);
    /** Resolved after every refusal so far, unless told when. */
    const resolve = (status: string, at = Date.now() + 1_000) =>
      env.OPERATIONS_DB.prepare(`UPDATE document_requests SET status = ?, resolved_at = ?`).bind(status, at).run();
    const repeat = (of: Answer) => ({
      conversationId: of.conversationId,
      repeatOfMessageId: of.assistantMessageId,
      requestId: `requested-${(asks += 1)}`,
    });

    it.each(["open", "declined"])("stays on it while the request is %s, and is 404 once it can't be read", async (status) => {
      const refusal = await answered(SCOPE);
      await request(refusal.assistantMessageId);
      if (status !== "open") await resolve(status);
      expect((await ask(repeat(refusal))).documents).toEqual([SCOPE]);

      const restricted = await answered("doc-finance-policy");
      expect((await post(repeat(restricted))).status).toBe(404);
    });

    it("searches everything the person can read once it was answered, also from a retry of that copy", async () => {
      const refusal = await answered("doc-finance-policy");
      await request(refusal.assistantMessageId);
      await resolve("answered");
      const again = await ask(repeat(refusal));
      expect(again.documents.length).toBeGreaterThan(1);
      expect(again.documents).not.toContain("doc-finance-policy");

      await env.OPERATIONS_DB.prepare(`UPDATE messages SET status = 'failed', error_code = 'CANCELLED' WHERE id = ?`)
        .bind(again.assistantMessageId)
        .run();
      const retried = await ask({ retryOfMessageId: again.assistantMessageId, requestId: `requested-${(asks += 1)}` });
      expect(retried.documents.length).toBeGreaterThan(1);
    });

    it("widens every refusal of the same words from before the outcome, and none from after it", async () => {
      const [requested, before, after] = [await answered(SCOPE), await answered(SCOPE), await answered(SCOPE)];
      await request(requested.assistantMessageId);
      const outcomeAt = Date.now() + 1_000;
      await resolve("answered", outcomeAt);
      await env.OPERATIONS_DB.prepare(`UPDATE messages SET created_at = ? WHERE id = ?`).bind(outcomeAt, after.assistantMessageId).run();
      expect((await ask(repeat(before))).documents.length).toBeGreaterThan(1);
      expect((await ask(repeat(after))).documents).toEqual([SCOPE]);
    });

    it("replays a request id as it was first sent when the request is answered in between", async () => {
      const refusal = await answered(SCOPE);
      await request(refusal.assistantMessageId);
      const sent = repeat(refusal);
      const first = await ask(sent);
      await resolve("answered");
      expect((await ask(sent)).assistantMessageId).toBe(first.assistantMessageId);
    });

    it("widens an answer that was voted down and then fixed, not another answer to the same words", async () => {
      const [votedDown, other] = [await answered(SCOPE, "grounded"), await answered(SCOPE, "grounded")];
      // As a fix that goes live records it for someone who never sent a request.
      await env.OPERATIONS_DB.prepare(
        `INSERT INTO document_requests (id, principal_id, message_id, question, question_normalized, created_at, status, resolved_at)
         VALUES ('dr-voted', 'member-maya', ?, ?, lower(?), 1, 'answered', 2)`,
      )
        .bind(votedDown.assistantMessageId, QUESTION, QUESTION)
        .run();
      expect((await ask(repeat(votedDown))).documents.length).toBeGreaterThan(1);
      expect((await ask(repeat(other))).documents).toEqual([SCOPE]);
    });
  });

  it("is 404 when the person can't read that document any more, and stores nothing", async () => {
    // A document Maya has no rights to: what a saved question holds once its document is restricted.
    const failed = await failedTurn("member-maya", "scope-restricted", "CANCELLED", "doc-finance-policy");
    const answered = await failedTurn("member-maya", "scope-restricted-answered", "CANCELLED", "doc-finance-policy");
    await env.OPERATIONS_DB.prepare(`UPDATE messages SET status = 'completed', error_code = NULL WHERE id = ?`)
      .bind(answered.assistantMessageId)
      .run();
    const before = [await messageRows(failed.conversationId), await messageRows(answered.conversationId)];
    const retried = await post({ retryOfMessageId: failed.assistantMessageId, requestId: "scope-restricted-retry" });
    expect(retried.status).toBe(404);
    const repeated = await post({
      conversationId: answered.conversationId,
      repeatOfMessageId: answered.assistantMessageId,
      requestId: "scope-restricted-again",
    });
    expect(repeated.status).toBe(404);
    expect([await messageRows(failed.conversationId), await messageRows(answered.conversationId)]).toEqual(before);
  });

  it("keeps the document when a claimed request is stored on its second try", async () => {
    const pending = await failedTurn("member-maya", "scope-claimed", "CANCELLED", SCOPE);
    // Only the claim is left, as when the first try stopped before its messages were stored.
    await env.OPERATIONS_DB.prepare(`DELETE FROM messages WHERE conversation_id = ?`).bind(pending.conversationId).run();
    const failed = await failedTurn("member-maya", "scope-claimed", "CANCELLED", SCOPE);
    expect(failed.assistantMessageId).toBe(pending.assistantMessageId);
    const retried = await ask({ retryOfMessageId: failed.assistantMessageId, requestId: "scope-claimed-retry" });
    expect(retried.documents).toEqual([SCOPE]);
  });
});
