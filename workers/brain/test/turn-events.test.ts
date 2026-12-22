import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";

import type { DirectoryRecord } from "../../../src/lib/auth/principal";
import type { ChatEvidenceRow } from "../../../src/lib/contracts/chat";
import { executeTurn } from "../../../src/lib/brain/execute-turn";
import { runViewAsTurn } from "../../../src/lib/brain/view-as-turn";
import { MAX_TURN_EVENTS, turnChannelName, type TurnEvent } from "../../../src/lib/cf/turn-events";
import { loadConversationForUi, RUNNING_TURN_MAX_AGE_MS } from "../../../src/lib/store/conversation-queries";
import { createPendingTurn } from "../../../src/lib/store/conversations";
import { TURN_EVENTS_RETENTION_MS } from "../src/conversation-lock";
import { MAYA, call, seedChatCorpus } from "./chat-helpers";
import { seedPersonas, seedPrincipals, type PersonaId } from "./seed";

const JORDAN: DirectoryRecord = {
  id: "member-jordan",
  subject: "jordan.ellis@brightwell.example",
  kind: "user",
  roles: ["admin"],
  departments: ["operations"],
};

/** Matches every Brightwell test document's text, so only the ACL decides what comes back. */
const QUESTION = "Equipment Return Policy refund escalation retention";
const RESTRICTED_TITLE = "Equipment Return Policy";

let cookies: Record<PersonaId, string>;

beforeAll(async () => {
  await seedPrincipals();
  cookies = await seedPersonas();
  await seedChatCorpus();
});

function channel(principalId: string, requestId: string) {
  return env.CONVERSATION.getByName(turnChannelName(principalId, requestId));
}

function deps(principal: DirectoryRecord) {
  return {
    operations: env.OPERATIONS_DB,
    corpus: env.CORPUS_DB,
    lockFor: (id: string) => env.CONVERSATION.getByName(id),
    eventsFor: (requestId: string) => channel(principal.id, requestId),
  };
}

/** Reads a Server-Sent Events body until it ends, as the events it carried. */
async function readEvents(body: ReadableStream<Uint8Array>): Promise<TurnEvent[]> {
  const text = await new Response(body).text();
  return text
    .split("\n\n")
    .filter((block) => block.includes("event: turn"))
    .map((block) => JSON.parse(block.split("\n").find((line) => line.startsWith("data: "))!.slice(6)) as TurnEvent);
}

describe("turn channel", () => {
  it("numbers steps in publish order and refuses anything outside the closed union", async () => {
    const stub = channel("member-maya", "chan-order");
    expect(await stub.publish({ kind: "started" })).toEqual({ ok: true, seq: 1 });
    expect(await stub.publish({ kind: "searching", documents: 9 })).toEqual({ ok: true, seq: 2 });
    expect(await stub.publish({ kind: "token", text: "Leave accrues" })).toEqual({ ok: false, status: 400 });
    expect(await stub.publish({ kind: "writing", text: "draft" })).toEqual({ ok: false, status: 400 });
    expect(await stub.publish({ kind: "done" })).toEqual({ ok: true, seq: 3 });
    expect(await stub.publish({ kind: "writing" })).toEqual({ ok: false, status: 409 });
    const events = await stub.turnEvents();
    expect(events.map((event) => [event.seq, event.kind])).toEqual([
      [1, "started"],
      [2, "searching"],
      [3, "done"],
    ]);
    expect(events.every((event) => Number.isInteger(event.at))).toBe(true);
    expect((await stub.turnEvents(2)).map((event) => event.kind)).toEqual(["done"]);
  });

  it("sets a cleanup alarm on the first step, so a turn that never ends is still cleared", async () => {
    const stub = channel("member-maya", "chan-abandoned");
    const before = Date.now();
    expect(await stub.publish({ kind: "started" })).toEqual({ ok: true, seq: 1 });
    const firstAlarm = await runInDurableObject(stub, (_instance, state) => state.storage.getAlarm());
    expect(firstAlarm).not.toBeNull();
    expect(firstAlarm!).toBeGreaterThanOrEqual(before + RUNNING_TURN_MAX_AGE_MS + TURN_EVENTS_RETENTION_MS);
    expect(firstAlarm!).toBeLessThanOrEqual(Date.now() + RUNNING_TURN_MAX_AGE_MS + TURN_EVENTS_RETENTION_MS);

    // A later step keeps it; the terminal step brings it forward to the retention window.
    await stub.publish({ kind: "searching", documents: 2 });
    expect(await runInDurableObject(stub, (_instance, state) => state.storage.getAlarm())).toBe(firstAlarm);
    await stub.publish({ kind: "done" });
    const finalAlarm = await runInDurableObject(stub, (_instance, state) => state.storage.getAlarm());
    expect(finalAlarm!).toBeLessThan(firstAlarm!);

    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect(await stub.turnEvents()).toEqual([]);
  });

  it("reads an empty channel without creating storage", async () => {
    const stub = channel("member-maya", "chan-never-published");
    expect(await stub.turnEvents()).toEqual([]);
    expect(await stub.status()).toEqual({ runId: null });
    expect(await stub.progress()).toEqual({ runId: null, stage: null, count: null });
    expect(await stub.cancelled()).toBe(false);
    expect(await stub.cancel("run-never")).toEqual({ ok: false, status: 409 });
    expect(await stub.release("run-never")).toEqual({ ok: false, status: 409 });
    const tables = await runInDurableObject(stub, (_instance, state) =>
      state.storage.sql
        .exec<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
        .toArray(),
    );
    expect(tables).toEqual([]);
  });

  it("holds at most MAX_TURN_EVENTS steps", async () => {
    const stub = channel("member-maya", "chan-cap");
    for (let i = 0; i < MAX_TURN_EVENTS; i += 1) {
      expect((await stub.publish({ kind: "searching", documents: i })).ok).toBe(true);
    }
    expect(await stub.publish({ kind: "done" })).toEqual({ ok: false, status: 409 });
  });

  it("streams stored steps first, then live ones, and ends after the terminal step", async () => {
    const stub = channel("member-maya", "chan-stream");
    await stub.publish({ kind: "started" });
    const response = await stub.fetch(new Request("https://turn.internal/events?after=0"));
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    await stub.publish({ kind: "reading", passages: 4 });
    await stub.publish({ kind: "done" });
    const events = await readEvents(response.body!);
    expect(events.map((event) => event.kind)).toEqual(["started", "reading", "done"]);
    expect(events.map((event) => event.seq)).toEqual([1, 2, 3]);
  });

  it("a reconnect from a seq gets only the steps after it", async () => {
    const stub = channel("member-maya", "chan-after");
    await stub.publish({ kind: "started" });
    await stub.publish({ kind: "writing" });
    await stub.publish({ kind: "failed" });
    const response = await stub.fetch(new Request("https://turn.internal/events?after=1"));
    expect((await readEvents(response.body!)).map((event) => event.kind)).toEqual(["writing", "failed"]);
  });
});

describe("a live turn's steps", () => {
  it("a stored turn sends started, searching, sources, reading, checking and done in order", async () => {
    const answer = await executeTurn({ ...deps(MAYA), principal: MAYA, question: QUESTION, requestId: "ev-order" });
    const events = await channel(MAYA.id, "ev-order").turnEvents();
    const kinds = events.map((event) => event.kind).filter((kind) => kind !== "writing");
    expect(kinds).toEqual(["started", "searching", "sources", "reading", "checking", "done"]);
    expect(events.map((event) => event.seq)).toEqual(events.map((_, index) => index + 1));
    expect(events[0]).toMatchObject({ kind: "started", conversationId: answer.conversationId });
    const sources = events.find((event) => event.kind === "sources");
    expect(sources?.kind === "sources" && sources.count).toBeGreaterThan(0);
  });

  it("names only documents the asker may read: a denied document never reaches an event", async () => {
    const question = "Equipment Return Policy";
    await executeTurn({ ...deps(MAYA), principal: MAYA, question, requestId: "ev-acl-maya" });
    await executeTurn({ ...deps(JORDAN), principal: JORDAN, question, requestId: "ev-acl-jordan" });
    const titlesOf = async (principalId: string, requestId: string) =>
      (await channel(principalId, requestId).turnEvents()).flatMap((event) =>
        event.kind === "sources" ? event.titles : [],
      );
    // Jordan (operations) may read it, so the question does reach it.
    expect(await titlesOf(JORDAN.id, "ev-acl-jordan")).toContain(RESTRICTED_TITLE);
    const maya = await channel(MAYA.id, "ev-acl-maya").turnEvents();
    expect(JSON.stringify(maya)).not.toContain(RESTRICTED_TITLE);
    expect(JSON.stringify(maya)).not.toContain("bw_operations_equipment_return_policy");
  });

  it("View as sends the assumed person's steps: the admin's own grants add no title", async () => {
    const answer = await runViewAsTurn({
      ...deps(JORDAN),
      admin: JORDAN,
      assumePrincipalId: "member-maya",
      question: QUESTION,
      requestId: "ev-view-as",
    });
    // Nothing is stored to read titles back from, so the answer's own evidence names its documents.
    const rows = answer.retrieval.results as ChatEvidenceRow[];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.documentTitle && !row.documentTitle.endsWith(".md"))).toBe(true);
    expect(rows.every((row) => row.effectiveDate === "2026-01-01")).toBe(true);
    const events = await channel(JORDAN.id, "ev-view-as").turnEvents();
    expect(events[0]).toEqual(expect.objectContaining({ kind: "started" }));
    expect(events[0]).not.toHaveProperty("conversationId");
    expect(events.at(-1)?.kind).toBe("done");
    expect(JSON.stringify(events)).not.toContain(RESTRICTED_TITLE);
  });

  it("a cancelled turn ends its channel with cancelled", async () => {
    const lockFor = (id: string) => {
      const real = env.CONVERSATION.getByName(id);
      return {
        acquire: (runId: string) => real.acquire(runId),
        release: (runId: string) => real.release(runId),
        cancelled: async () => true,
      };
    };
    await expect(
      executeTurn({ ...deps(MAYA), lockFor, principal: MAYA, question: QUESTION, requestId: "ev-cancel" }),
    ).rejects.toBeDefined();
    expect((await channel(MAYA.id, "ev-cancel").turnEvents()).at(-1)?.kind).toBe("cancelled");
  });

  it("an eval turn without a channel still answers", async () => {
    const answer = await executeTurn({
      operations: env.OPERATIONS_DB,
      corpus: env.CORPUS_DB,
      lockFor: (id: string) => env.CONVERSATION.getByName(id),
      principal: MAYA,
      question: QUESTION,
      requestId: "ev-no-channel",
      persistConversation: false,
    });
    expect(answer.structuredAnswer).toBeDefined();
  });
});

describe("GET /turns/:requestId/events", () => {
  it("replays the caller's own finished turn and ends", async () => {
    await executeTurn({ ...deps(MAYA), principal: MAYA, question: QUESTION, requestId: "ev-route" });
    const response = await call("/turns/ev-route/events", cookies["member-maya"]);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const kinds = (await readEvents(response.body!)).map((event) => event.kind);
    expect(kinds[0]).toBe("started");
    expect(kinds.at(-1)).toBe("done");
  });

  it("another person's request id names a channel of their own, never the asker's", async () => {
    await executeTurn({ ...deps(MAYA), principal: MAYA, question: QUESTION, requestId: "ev-foreign" });
    expect(await channel("member-priya", "ev-foreign").turnEvents()).toEqual([]);
    expect((await channel(MAYA.id, "ev-foreign").turnEvents()).length).toBeGreaterThan(0);
  });

  it("refuses a bad seq or request id, and a request without a session", async () => {
    expect((await call("/turns/ev-route/events?after=-1", cookies["member-maya"])).status).toBe(400);
    expect((await call("/turns/ev-route/events?after=1.5", cookies["member-maya"])).status).toBe(400);
    expect((await call(`/turns/ev-route/events?after=${MAX_TURN_EVENTS + 1}`, cookies["member-maya"])).status).toBe(400);
    expect((await call("/turns/has%20space/events", cookies["member-maya"])).status).toBe(400);
    expect((await call("/turns/ev-route/events")).status).toBe(401);
  });
});

describe("resume after a reload", () => {
  it("the conversation names its running turn, and stops naming it once it ends or goes stale", async () => {
    const pending = await createPendingTurn(env.OPERATIONS_DB, {
      ownerPrincipalId: MAYA.id,
      requestId: "ev-running",
      question: "How does leave work?",
      now: 50_000,
    });
    const view = await loadConversationForUi(env.OPERATIONS_DB, pending.conversationId, MAYA.id, undefined, {
      now: 50_000 + 1_000,
    });
    expect(view.running).toEqual({
      requestId: "ev-running",
      question: "How does leave work?",
      startedAt: expect.any(Number),
    });
    expect(view.running!.startedAt - 50_000).toBeLessThan(1_000);
    expect(view.turns).toEqual([]);

    const stale = await loadConversationForUi(env.OPERATIONS_DB, pending.conversationId, MAYA.id, undefined, {
      now: 50_000 + RUNNING_TURN_MAX_AGE_MS + 1_000,
    });
    expect(stale.running).toBeNull();

    const answered = await executeTurn({
      ...deps(MAYA),
      principal: MAYA,
      question: QUESTION,
      requestId: "ev-after-running",
      conversationId: (await executeTurn({ ...deps(MAYA), principal: MAYA, question: QUESTION, requestId: "ev-first" }))
        .conversationId!,
    });
    const done = await loadConversationForUi(env.OPERATIONS_DB, answered.conversationId!, MAYA.id);
    expect(done.running).toBeNull();
  });

  it("a finished turn carries its steps: names, durations and the search count only", async () => {
    const answer = await executeTurn({ ...deps(MAYA), principal: MAYA, question: QUESTION, requestId: "ev-steps" });
    const response = await call(`/conversations/${answer.conversationId}`, cookies["member-maya"]);
    const view = (await response.json()) as { turns: Array<{ id: string; steps?: unknown }> };
    const turn = view.turns.find((candidate) => candidate.id === answer.assistantMessageId);
    expect(turn?.steps).toEqual({
      searches: expect.any(Number),
      steps: expect.arrayContaining([expect.objectContaining({ step: "retrieve" })]),
    });
    const steps = (turn?.steps as { steps: Array<Record<string, unknown>> }).steps;
    expect(steps.every((step) => Object.keys(step).sort().join(",") === "durationMs,step")).toBe(true);
  });
});
