/** The blank chat's draft. It has no id until its first question is sent. */
export const NEW_CHAT = "new";

/**
 * Questions typed and not sent, one per chat plus the blank chat's, in this tab only. They live in this document, so
 * signing in or out (a new document) drops them.
 */
const drafts = new Map<string, string>();

export function readDraft(chat: string): string {
  return drafts.get(chat) ?? "";
}

export function writeDraft(chat: string, text: string): void {
  if (text) drafts.set(chat, text);
  else drafts.delete(chat);
}
