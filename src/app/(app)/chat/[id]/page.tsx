import { loadConversationViewAction } from "@/app/chat-actions";
import { ChatSession } from "@/components/chat/chat-view";

import { chatPageProps } from "../chat-page-props";

export const dynamic = "force-dynamic";
/**
 * Seconds the browser keeps a visited chat's page. Long is safe here and only here: a revisited chat is always read
 * again behind what it paints (use-saved-chat.ts). Other pages use next.config.ts's minute.
 */
export const unstable_dynamicStaleTime = 1800;

export default async function ConversationPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const result = await loadConversationViewAction(id);
  return (
    <ChatSession
      {...chatPageProps}
      conversationId={id}
      initialConversation={result.ok ? result.data : null}
      key={id}
      loadError={result.ok ? null : result.error.message}
    />
  );
}
