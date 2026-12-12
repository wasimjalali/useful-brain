import { getCloudflareContext } from "@opennextjs/cloudflare";

import { ChatSession } from "@/components/chat/chat-view";
import { isDemoMode } from "@/lib/demo/demo-mode";

import { chatPageProps, loadChatSuggestions } from "./chat-page-props";

export const dynamic = "force-dynamic";

export default async function ChatPage({
  searchParams,
}: {
  searchParams: Promise<{ scope?: string | string[] }>;
}) {
  const { scope } = await searchParams;
  const { env } = await getCloudflareContext({ async: true });
  return (
    <ChatSession
      {...chatPageProps}
      scopeDocumentId={typeof scope === "string" && scope ? scope : null}
      // Not awaited: the chat paints first and the starter questions join when Brain answers.
      suggestions={loadChatSuggestions()}
      suggestionsAfterAnswers={isDemoMode(env as { DEMO_MODE?: string })}
    />
  );
}
