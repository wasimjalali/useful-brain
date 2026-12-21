import type { ConversationTitle } from "@/lib/contracts/chat";
import type { ActionResult } from "@/lib/rag/app-errors";

import { isActionResult } from "../chat/post-turn";

/**
 * Changes one of the person's chats. A route handler, not a server action: Next drops a pending action's answer when
 * the person navigates, and `keepalive` lets the request finish after the tab that sent it closed.
 */
async function changeChat<T>(id: string, method: "PATCH" | "DELETE", json?: ConversationTitle): Promise<ActionResult<T>> {
  const response = await fetch(`/api/conversations/${encodeURIComponent(id)}`, {
    method,
    // Sent with a DELETE too: the route takes JSON requests only (same-origin.ts).
    headers: { "content-type": "application/json" },
    body: json && JSON.stringify(json),
    keepalive: true,
  });
  const body: unknown = await response.json();
  if (!isActionResult<T>(body)) throw new Error(`The ${method} reply isn't a result.`);
  return body;
}

export const renameChat = (id: string, title: string) => changeChat<ConversationTitle>(id, "PATCH", { title });

export const deleteChat = (id: string) => changeChat<null>(id, "DELETE");
