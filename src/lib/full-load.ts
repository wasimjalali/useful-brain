/**
 * Loads a page as a new document, dropping everything this tab remembers (chats, drafts, Next's client cache). Signing
 * in and out go through here: the next person in this tab must never be shown what the last one read.
 */
export function fullLoad(path: string): void {
  window.location.assign(path);
}
