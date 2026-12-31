import type { ChatTurnExtras, RunningTurnView } from "@/lib/contracts/chat";
import type { QuestionLimit } from "@/lib/contracts/question-limits";
import type { AdminDiagnosticMatch, AssumedPersonEcho } from "@/lib/contracts/turn";
import type { AppErrorCode } from "@/lib/rag/app-errors";
import type { ChatTurn } from "@/lib/rag/chat-history";

import type { LiveParagraph } from "./live-turn";

/** One question and its outcome, plus everything the stored message adds. */
export type ChatTurnState = ChatTurn &
  Partial<ChatTurnExtras> & {
    /** Id of the failed assistant message, when the server told us. */
    messageId?: string;
    /** Ids of the failed messages this turn was retried from: Brain drops them, an older read may still have one. */
    replaces?: string[];
    /** The answered message this turn asked again, for a Retry of a failure Brain never stored. */
    repeatOf?: string;
    /** The person's own file it was sent with, for a Retry of a failure Brain never stored. */
    chatFileId?: string;
    /** Code of the failure that replaced the answer, when the server gave one. */
    errorCode?: AppErrorCode;
    /** The daily limit that refused it. Brain stored nothing of it. */
    limit?: QuestionLimit;
    assumedPerson?: AssumedPersonEcho;
    adminDiagnostic?: AdminDiagnosticMatch[];
    /** Paragraphs the person read before this turn ended: its answer starts with them, and a failed or stopped turn keeps them. */
    shownEarly?: LiveParagraph[];
  };

/** The question being answered, with what only this tab knows of it. `retryOf` can name a turn Brain never stored. */
export type RunningTurn = RunningTurnView & Pick<ChatTurnState, "repeatOf" | "chatFileId" | "scopeDocumentId" | "scopeHidden">;

const UNSAVED = "unsaved_";

/** Ids of remembered turns Brain never stored: never a message id. */
export const unsavedTurnId = (index: number) => `${UNSAVED}${index}`;
export const isUnsavedTurn = (turn: ChatTurnState) => turn.id.startsWith(UNSAVED);

/** Whether it only stands here. A question retried or asked again is still in the chat as it was before. */
export const isNewQuestion = (turn: ChatTurnState) => !turn.repeatOf && !turn.replaces?.length;

/** Server id of the assistant message behind a turn, or null for a turn Brain never stored. */
export function messageIdOf(turn: ChatTurnState): string | null {
  return turn.answer?.assistantMessageId ?? turn.messageId ?? null;
}

/** Where the running turn stands among `turns`: above the first one asked after it, else last. */
export function runningIndex(turns: ChatTurnState[], running: Pick<RunningTurn, "before"> | null): number {
  const before = running?.before;
  // A card retried here holds the id Brain lists it under in `replaces`.
  const at = before ? turns.findIndex((turn) => messageIdOf(turn) === before || turn.replaces?.includes(before)) : -1;
  return at < 0 ? turns.length : at;
}
