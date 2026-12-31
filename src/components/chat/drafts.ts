/** The blank chat's draft. It has no id until its first question is sent. */
export const NEW_CHAT = "new";

/** The one document a question is about. Without its title until that's known. */
export type AboutDocument = { id: string; title?: string };

/**
 * Questions typed and not sent, one per chat plus the blank chat's, in this tab only, each with the document picked for
 * it. They live in this document, so signing in or out (a new document) drops them.
 */
const drafts = new Map<string, { text: string; repeatOf?: string; about?: AboutDocument }>();

export function readDraft(chat: string): string {
  return drafts.get(chat)?.text ?? "";
}

/** The document picked for this chat's unsent question. */
export function draftAbout(chat: string): AboutDocument | undefined {
  return drafts.get(chat)?.about;
}

/**
 * The chat's whole draft. `repeatOf` is the answer of this chat whose question `text` asks again. Any later write
 * without it drops it: Brain asks that answer's saved question about its own document, whatever the text and the picked
 * document say, so a draft edited in either must never carry it.
 */
export function writeDraft(chat: string, text: string, repeatOf?: string, about?: AboutDocument): void {
  if (text || about) drafts.set(chat, { text, repeatOf, about });
  else drafts.delete(chat);
}

/** What was typed: the picked document stays. */
export function typeDraft(chat: string, text: string): void {
  writeDraft(chat, text, undefined, draftAbout(chat));
}

/** A question that never went out, back in the field ahead of what was typed there since. */
export const unsentThen = (question: string, typed: string) => (typed.trim() ? `${question}\n${typed}` : question);

/** The answer this chat's draft asks again, only while the draft is still exactly `text`. */
export function draftRepeatOf(chat: string, text: string): string | undefined {
  const draft = drafts.get(chat);
  return draft?.text === text ? draft.repeatOf : undefined;
}
