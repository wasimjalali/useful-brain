import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { canAccessChunk } from "../acl/access";
import { CHAT_MODEL_ID } from "../models/selection";
import {
  FOLLOW_UP_LOCKED_FILE,
  FOLLOW_UP_TUNING_FILE,
  LOOPBACK_ASKER,
  TURN_KINDS,
  loadBrightwellConversations,
} from "./brightwell-conversations";
import { loadBrightwellCorpus } from "./brightwell-corpus";
import { brightwellOutputPaths } from "./live-brightwell-eval";
import { parseFollowUpArgs, runConversations, summarizeFollowUps } from "./live-follow-up-eval";
import { statesFact } from "./score-northwind-answer";

const documents = new Map(loadBrightwellCorpus().map((document) => [document.documentId, document]));
const locked = loadBrightwellConversations(FOLLOW_UP_LOCKED_FILE);
const tuning = loadBrightwellConversations(FOLLOW_UP_TUNING_FILE);
const flat = (text: string) => text.replace(/\s+/g, " ").trim();

describe("the follow-up conversations", () => {
  it("are 8 locked and 4 tuning ones of 2 or 3 turns, with every kind in both sets and no shared question", () => {
    expect([locked.length, tuning.length]).toEqual([8, 4]);
    for (const set of [locked, tuning]) {
      expect(set.every(({ turns }) => turns.length === 2 || turns.length === 3)).toBe(true);
      expect(new Set(set.flatMap(({ turns }) => turns.map((turn) => turn.kind)))).toEqual(new Set(TURN_KINDS));
    }
    const queries = [...locked, ...tuning].flatMap(({ turns }) => turns.map((turn) => turn.query.toLowerCase()));
    expect(new Set(queries).size).toBe(queries.length);
  });

  it.each([...locked, ...tuning].flatMap(({ turns }) => turns.map((turn) => [turn.questionId, turn] as const)))(
    "%s expects only facts its documents state, in documents the loopback user can read",
    (_, turn) => {
      if (turn.category === "unanswerable") {
        expect([turn.expectedDocumentIds, turn.evidence]).toEqual([[], []]);
        return;
      }
      expect(new Set(turn.evidence.map((item) => item.documentId))).toEqual(new Set(turn.expectedDocumentIds));
      for (const id of turn.expectedDocumentIds) {
        const document = documents.get(id)!;
        expect(canAccessChunk(LOOPBACK_ASKER, { ...document, ownerUserId: document.ownerUserId ?? undefined }).allowed).toBe(true);
        const quotes = turn.evidence.filter((item) => item.documentId === id).map((item) => item.quote);
        for (const quote of quotes) {
          expect(flat(document.text)).toContain(flat(quote));
        }
      }
      const quoted = turn.evidence.map((item) => item.quote).join("\n");
      for (const fact of turn.expectedFacts!) {
        expect(statesFact(quoted, fact), fact[0]).toBe(true);
        expect(statesFact(turn.answer, fact), fact[0]).toBe(true);
      }
    },
  );

  it("refuses a file of single questions and a turn without an expected fact", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "follow-up-"));
    const file = path.join(dir, "set.json");
    const load = (value: unknown) => {
      writeFileSync(file, JSON.stringify(value));
      return () => loadBrightwellConversations(file);
    };
    const turn = { kind: "opening", category: "single_doc", query: "Q?", expected_document_ids: ["bw_a"], expected_facts: [["1"]], evidence: [] };
    const set = (second: object) => ({ conversations: [{ id: "x1", turns: [turn, { ...turn, kind: "pronoun", ...second }] }] });
    try {
      expect(load({ principals: {}, questions: [] })).toThrow(/no conversations/);
      expect(load(set({ expected_facts: [] }))).toThrow(/x1-t2: every turn needs an expected fact/);
      expect(load(set({ expected_facts: [[]] }))).toThrow(/a fact without a spelling/);
      expect(load(set({ kind: "opening" }))).toThrow(/x1-t2: opening isn't a kind/);
      expect(load(set({}))).not.toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("follow-up eval arguments and outputs", () => {
  it("refuses the locked file as a tuning set, and flags it doesn't support", () => {
    expect(() => parseFollowUpArgs(["--live", "http://b", "--questions", FOLLOW_UP_LOCKED_FILE])).toThrow(/tuning sets/);
    expect(() => parseFollowUpArgs(["--live", "http://b", "--resume"])).toThrow(/--resume/);
    expect(() => parseFollowUpArgs(["--live", "http://b", "--first-search", "host"])).toThrow(/--first-search/);
    expect(() => parseFollowUpArgs(["--live", "http://b", "--side-by-side", "2"])).toThrow(/--side-by-side/);
    expect(() => parseFollowUpArgs(["--live", "http://b", "--go-on"])).toThrow(/--go-on/);
    expect(parseFollowUpArgs(["--live", "http://b", "--questions", FOLLOW_UP_TUNING_FILE]).questionsFile).toBe(FOLLOW_UP_TUNING_FILE);
  });

  it("writes apart from the locked single-question run", () => {
    expect(brightwellOutputPaths(CHAT_MODEL_ID, undefined, "follow-up-locked").findings).not.toBe(
      brightwellOutputPaths(CHAT_MODEL_ID).findings,
    );
  });
});

describe("running saved conversations", () => {
  const conversation = locked[0];
  type Body = Record<string, unknown>;

  /** A Brain that saves turns; `fail` makes one attempt end unavailable, `forget` drops the saved turns. */
  function brain(options: { failFirstAttemptOf?: string; forget?: boolean; assumed?: boolean } = {}) {
    const turns: Array<{ question: string; answer: { assistantMessageId: string } }> = [];
    const asked: Body[] = [];
    vi.stubGlobal("setTimeout", (fn: () => void) => {
      fn();
      return 0;
    });
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (url.endsWith("/conversations/c-1")) {
        return Response.json({ id: "c-1", turns: options.forget ? [] : turns });
      }
      const body = JSON.parse(String(init?.body)) as Body;
      asked.push(body);
      if (body.question !== undefined && body.question === options.failFirstAttemptOf) {
        return Response.json(
          { code: "UNAVAILABLE", turn: { conversationId: "c-1", assistantMessageId: "m-failed" } },
          { status: 503 },
        );
      }
      const turn = conversation.turns[turns.length];
      const assistantMessageId = `m-${turns.length + 1}`;
      turns.push({ question: turn.query, answer: { assistantMessageId } });
      return Response.json({
        answer: turn.answer,
        structuredAnswer: { answerType: "grounded", paragraphs: [{ text: turn.answer, citations: ["[1]"] }] },
        retrieval: { results: [{ source: "s", citationLabel: "[1]", documentId: turn.expectedDocumentIds[0] }] },
        conversationId: "c-1",
        assistantMessageId,
        answerModel: CHAT_MODEL_ID,
        promptVersion: "p",
        retrievalConfigVersion: "r",
        ...(options.assumed ? { assumedPrincipal: { userId: "eng_ic" } } : {}),
      });
    });
    return asked;
  }

  const run = () => runConversations([conversation], { brainUrl: "http://brain.test", expectedModel: CHAT_MODEL_ID });

  afterEach(() => vi.unstubAllGlobals());

  it("asks every turn at the given effort, and stops when Brain doesn't confirm it", async () => {
    const asked = brain();
    await expect(
      runConversations([conversation], { brainUrl: "http://brain.test", expectedModel: CHAT_MODEL_ID, effort: "low" }),
    ).rejects.toThrow(/expected reasoning effort low/);
    expect(asked.map((body) => body.evalReasoningEffort)).toEqual(["low"]);
  });

  it("asks every follow-up in the first turn's saved conversation, as no assumed person", async () => {
    const asked = brain();
    const { rows } = await run();
    expect(asked.map((body) => body.conversationId)).toEqual([undefined, "c-1", "c-1"]);
    expect(asked.every((body) => body.persistConversation === true && !("assumePrincipal" in body))).toBe(true);
    expect(rows.map((row) => row.status)).toEqual(["pass", "pass", "pass"]);
    expect(summarizeFollowUps(rows, [conversation])).toMatchObject({
      passed: 3,
      followUps: { scored: 2, passed: 2 },
      byKind: { opening: { scored: 1, passed: 1 }, place: { scored: 2, passed: 2 } },
      conversations: { total: 1, passed: 1 },
    });
  });

  it("retries an unavailable turn as the same saved turn", async () => {
    const asked = brain({ failFirstAttemptOf: conversation.turns[1].query });
    const { rows } = await run();
    expect(asked[2]).toMatchObject({ retryOfMessageId: "m-failed" });
    expect(asked[2].requestId).not.toBe(asked[1].requestId);
    expect(rows).toHaveLength(3);
  });

  it("stops before a follow-up whose earlier answers aren't saved, and on an assumed person's answer", async () => {
    const asked = brain({ forget: true });
    await expect(run()).rejects.toThrow(/fu01-t2: the saved conversation doesn't hold the 1 earlier answer/);
    expect(asked).toHaveLength(1);
    brain({ assumed: true });
    await expect(run()).rejects.toThrow(/assumed person/);
  });
});
