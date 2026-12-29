import type { AppErrorCode } from "./app-errors";
import type { GroundedAnswerResponse } from "./grounded-answer";

// A single question and its grounded answer (or the error that replaced it).
export type ChatTurn = {
  id: string;
  question: string;
  answer: GroundedAnswerResponse | null;
  error: string | null;
  errorRetryable?: boolean;
  /** Why a failed turn failed, when the copy depends on it. */
  errorCode?: AppErrorCode;
  cancelled?: boolean;
};

// A saved conversation. The full turns (including retrieval evidence) are kept
// so resuming a chat restores the answers, citations and Sources panel exactly.
export type Conversation = {
  id: string;
  title: string;
  turns: ChatTurn[];
  createdAt: number;
  updatedAt: number;
};

/**
 * A new chat's name until the stored one is read. It reads as the stored name (conversations.ts) does, without the dots:
 * the rail's fade does the cutting.
 */
export function deriveConversationTitle(question: string): string {
  const normalized = question.trim().replace(/\s+/g, " ");
  if (!normalized) {
    return "New chat";
  }
  return normalized.length > 60 ? normalized.slice(0, 59) : normalized;
}

export function createId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `id_${Date.now().toString(36)}_${Math.random().toString(16).slice(2)}`;
}
