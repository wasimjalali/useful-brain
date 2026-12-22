import { readFileSync } from "node:fs";
import path from "node:path";

import type { Principal } from "../acl/access";
import { LOOPBACK_DEPARTMENTS, LOOPBACK_PRINCIPAL_ID, LOOPBACK_ROLES } from "../store/loopback-principal";
import { BRIGHTWELL_ROOT } from "./brightwell-corpus";
import { parseBrightwellQuestion, type BrightwellQuestion } from "./brightwell-questions";
import { EvalCorpusError } from "./northwind-loader";

/** What each turn tests. The opening turn stands on its own; every other kind needs the turns before it. */
export const TURN_KINDS = ["opening", "pronoun", "place", "topic_switch", "correction", "unanswerable"] as const;
export type TurnKind = (typeof TURN_KINDS)[number];

/** One turn, scored like a single question. Its id is the conversation's id and its place, "fu01-t2". */
export type ConversationTurn = BrightwellQuestion & { kind: TurnKind };
export type BrightwellConversation = { conversationId: string; note: string; turns: ConversationTurn[] };

/** Saved conversations belong to the loopback user, so every turn is asked with that user's rights. */
export const LOOPBACK_ASKER: Principal = {
  userId: LOOPBACK_PRINCIPAL_ID,
  roles: [...LOOPBACK_ROLES],
  departments: [...LOOPBACK_DEPARTMENTS],
};

const FIELDS = new Set([
  "kind",
  "category",
  "query",
  "expected_document_ids",
  "must_not_cite_document_ids",
  "expected_facts",
  "answer",
  "evidence",
]);

function loadTurn(id: string, raw: Record<string, unknown>, isFirst: boolean): ConversationTurn {
  for (const key of Object.keys(raw)) {
    if (!FIELDS.has(key)) {
      throw new EvalCorpusError(`${id}: unknown turn field ${key}`);
    }
  }
  const kind = raw.kind as TurnKind;
  if (!TURN_KINDS.includes(kind) || (kind === "opening") !== isFirst) {
    throw new EvalCorpusError(`${id}: ${String(raw.kind)} isn't a kind this turn can have`);
  }
  const question = parseBrightwellQuestion(id, { ...raw, forbidden_document_ids: [], expected_sections: [] }, LOOPBACK_ASKER);
  if (!question.query.trim()) {
    throw new EvalCorpusError(`${id}: a turn needs a question`);
  }
  const unanswerable = question.category === "unanswerable";
  if (unanswerable !== (kind === "unanswerable") || unanswerable !== (question.expectedFacts ?? []).length < 1) {
    throw new EvalCorpusError(`${id}: every turn needs an expected fact, except an unanswerable one`);
  }
  return { ...question, kind };
}

/** Loads one file of conversations. Shape errors throw, so a wrong file never reads as an empty, clean run. */
export function loadBrightwellConversations(file: string): BrightwellConversation[] {
  const payload = JSON.parse(readFileSync(file, "utf8")) as {
    conversations?: Array<{ id?: unknown; note?: unknown; turns?: Array<Record<string, unknown>> }>;
  };
  if (!Array.isArray(payload.conversations) || payload.conversations.length === 0) {
    throw new EvalCorpusError(`${path.basename(file)} has no conversations`);
  }
  const seen = new Set<string>();
  return payload.conversations.map((raw) => {
    const conversationId = String(raw.id ?? "");
    if (!conversationId || seen.has(conversationId)) {
      throw new EvalCorpusError(`conversation id ${conversationId || "(missing)"} is missing or duplicated`);
    }
    seen.add(conversationId);
    if (!Array.isArray(raw.turns) || raw.turns.length < 2) {
      throw new EvalCorpusError(`${conversationId}: a conversation needs at least two turns`);
    }
    return {
      conversationId,
      note: String(raw.note ?? ""),
      turns: raw.turns.map((turn, index) => loadTurn(`${conversationId}-t${index + 1}`, turn, index === 0)),
    };
  });
}

export const FOLLOW_UP_LOCKED_FILE = path.join(BRIGHTWELL_ROOT, "follow-up-questions.json");
export const FOLLOW_UP_TUNING_FILE = path.join(BRIGHTWELL_ROOT, "tuning-follow-up-questions.json");
