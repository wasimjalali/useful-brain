import { ChatSession } from "@/components/chat/chat-view";

import { chatPageProps, dictationOffered, loadChatSuggestions } from "./chat-page-props";

export const dynamic = "force-dynamic";

export default async function ChatPage() {
  return (
    <ChatSession
      {...chatPageProps}
      dictation={await dictationOffered()}
      // Not awaited: the chat paints first and the starter questions join when Brain answers.
      suggestions={loadChatSuggestions()}
    />
  );
}
