import { loadConversationViewAction } from "@/app/chat-actions";
import { SavedChatSession } from "@/components/chat/saved-chat-session";

import { chatPageProps } from "../chat-page-props";

export const dynamic = "force-dynamic";

export default async function ConversationPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const result = await loadConversationViewAction(id);
  return (
    <SavedChatSession
      {...chatPageProps}
      initialConversation={result.ok ? result.data : null}
      key={id}
      loadError={result.ok ? null : result.error.message}
    />
  );
}
