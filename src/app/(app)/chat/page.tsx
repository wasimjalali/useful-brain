import { ChatSession } from "@/components/chat/chat-view";

import { chatPageProps, loadChatSuggestions } from "./chat-page-props";

export const dynamic = "force-dynamic";

export default function ChatPage() {
  return (
    <ChatSession
      {...chatPageProps}
      // Not awaited: the chat paints first and the starter questions join when Brain answers.
      suggestions={loadChatSuggestions()}
    />
  );
}
