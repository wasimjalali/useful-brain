import type { ConversationTitle } from "@/lib/contracts/chat";
import type { ActionResult } from "@/lib/rag/app-errors";

import { isActionResult } from "../chat/post-turn";

/** Renames a chat. A route handler, not a server action: Next drops a pending action's answer when the person navigates. */
export async function renameChat(id: string, title: string): Promise<ActionResult<ConversationTitle>> {
  const response = await fetch(`/api/conversations/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title } satisfies ConversationTitle),
  });
  const body: unknown = await response.json();
  if (!isActionResult<ConversationTitle>(body)) throw new Error("The rename reply isn't a result.");
  return body;
}
