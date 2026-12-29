/** The blank chat's draft. It has no id until its first question is sent. */
export const NEW_CHAT = "new";

/**
 * Questions typed and not sent, one per chat plus the blank chat's, in this tab only. They live in this document, so
 * signing in or out (a new document) drops them.
 */
const drafts = new Map<string, { text: string; repeatOf?: string }>();

export function readDraft(chat: string): string {
  return drafts.get(chat)?.text ?? "";
}

/**
 * `repeatOf` is the answer of this chat whose question `text` asks again. Any later write without it drops it: Brain
 * asks that answer's saved question whatever the text says, so an edited draft must never carry it.
 */
export function writeDraft(chat: string, text: string, repeatOf?: string): void {
  if (text) drafts.set(chat, { text, repeatOf });
  else drafts.delete(chat);
}

/** A question that never went out, back in the field ahead of what was typed there since. */
export const unsentThen = (question: string, typed: string) => (typed.trim() ? `${question}\n${typed}` : question);

/** The answer this chat's draft asks again, only while the draft is still exactly `text`. */
export function draftRepeatOf(chat: string, text: string): string | undefined {
  const draft = drafts.get(chat);
  return draft?.text === text ? draft.repeatOf : undefined;
}
