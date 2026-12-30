import { getCloudflareContext } from "@opennextjs/cloudflare";

import { cancelGroundedQuestionAction } from "@/app/actions";
import {
  decideApprovalAction,
  loadConversationViewAction,
  loadDocumentAction,
  loadSuggestionsAction,
  requestDocumentAction,
  setFeedbackAction,
  startApprovalAction,
} from "@/app/chat-actions";
import type { ChatActions } from "@/components/chat/chat-view";
import type { SuggestionView } from "@/lib/contracts/chat-view";
import { isDemoMode } from "@/lib/demo/demo-mode";

/**
 * Everything the chat client calls. Both chat routes pass the same set.
 * Asking goes to POST /api/turns (the client's default), not a server action:
 * Next runs a page's actions one at a time, so a running question would hold
 * up Stop and feedback behind it.
 */
export const chatPageProps = {
  cancelAction: cancelGroundedQuestionAction,
  actions: {
    setFeedback: setFeedbackAction,
    requestDocument: requestDocumentAction,
    loadDocument: loadDocumentAction,
    loadConversation: loadConversationViewAction,
    startApproval: startApprovalAction,
    decideApproval: decideApprovalAction,
  } satisfies ChatActions,
};

/** Whether a question can be dictated here. The public demo has no speech model to download (decision 0025). */
export async function dictationOffered(): Promise<boolean> {
  const { env } = await getCloudflareContext({ async: true });
  return !isDemoMode(env as { DEMO_MODE?: string });
}

/**
 * Starter questions the asker can read. A Brain failure shows none rather
 * than a made-up list; the composer still works.
 */
export async function loadChatSuggestions(): Promise<SuggestionView[]> {
  const result = await loadSuggestionsAction();
  return result.ok
    ? result.data.map((suggestion) => ({ question: suggestion.text, department: suggestion.department }))
    : [];
}
