import { loadConversationViewAction } from "@/app/chat-actions";
import { SavedChatSession } from "@/components/chat/saved-chat-session";

import { chatPageProps, dictationOffered } from "../chat-page-props";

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
  const [result, dictation] = await Promise.all([loadConversationViewAction(id), dictationOffered()]);
  return (
    <SavedChatSession
      {...chatPageProps}
      conversationId={id}
      dictation={dictation}
      initialConversation={result.ok ? result.data : null}
      key={id}
      loadError={result.ok ? null : result.error.message}
    />
  );
}
