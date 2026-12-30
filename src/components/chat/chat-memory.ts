import type { ConversationView } from "@/lib/contracts/chat";

import { messageIdOf, unsavedTurnId, type ChatTurnState, type RunningTurn } from "./turn-model";

/** A conversation as a chat view paints it. */
export type ChatPaint = { id: string; title?: string; turns: ChatTurnState[]; running?: RunningTurn | null };

const MAX_CHATS = 40;

/**
 * What this tab last showed of each saved chat, newest last. A revisit paints it at once and then settles on what Brain
 * has stored (use-saved-chat.ts). It lives in this document only: signing in or out loads a new one, and AppShell drops
 * it when the person's access changes or View as starts or ends.
 */
const chats = new Map<string, ChatPaint>();

export function rememberChat(chat: ChatPaint): void {
  chats.delete(chat.id);
  // The ids Brain stores them under, so settling updates the turns in place. "turn_" ids are this view's own.
  const turns = chat.turns.map((turn, index) => ({ ...turn, id: messageIdOf(turn) ?? unsavedTurnId(index) }));
  const retried = chat.turns.findIndex((turn) => turn.id === chat.running?.retryOf);
  chats.set(chat.id, {
    ...chat,
    turns,
    ...(chat.running && retried >= 0 ? { running: { ...chat.running, retryOf: turns[retried].id } } : {}),
  });
  if (chats.size > MAX_CHATS) chats.delete(chats.keys().next().value!);
}

export function recallChat(id: string): ChatPaint | null {
  return chats.get(id) ?? null;
}

export function forgetChat(id: string): void {
  chats.delete(id);
}

export function forgetChats(): void {
  chats.clear();
}

export function paintOf(view: ConversationView): ChatPaint {
  return { id: view.id, title: view.title, turns: view.turns as ChatTurnState[], running: view.running ?? null };
}
