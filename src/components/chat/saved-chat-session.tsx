"use client";

import { ChatSession, type ChatViewProps } from "./chat-view";
import { AssistantTurn } from "./conversation-turn";

/**
 * A saved chat. Its answers are in the page's first HTML, so the code that draws them loads with the page: fetched
 * late, React would swap them for a loading line while it hydrates.
 */
export function SavedChatSession(props: Omit<ChatViewProps, "turnView">) {
  return <ChatSession {...props} turnView={AssistantTurn} />;
}
