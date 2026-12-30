import { BoundedIdError, parseBoundedId } from "@/lib/cf/bounded-id";
import { AUTHORIZE_PATH } from "@/lib/contracts/connected-apps";

const MAX_LENGTH = 8192;
const CHAT_PATH = "/chat";
const DOCUMENT_LINK = `${CHAT_PATH}?doc=`;

/**
 * The request header that carries a link's document from the proxy to the pages, which can't see their own address in
 * a layout. The proxy sets it from the address alone and removes a caller's own.
 */
export const LINKED_DOCUMENT_HEADER = "x-linked-document";

function isDocumentId(id: string): boolean {
  try {
    // It trims, and a trimmed id isn't the one in the link.
    return parseBoundedId(id, "document id") === id;
  } catch (error) {
    if (error instanceof BoundedIdError) return false;
    throw error;
  }
}

/**
 * The document a `/chat?doc=<id>` address opens, or null. Other parameters are ignored (ChatGPT can add its own to a
 * link), so only the id goes through sign-in.
 */
export function linkedDocumentId({ pathname, searchParams }: Pick<URL, "pathname" | "searchParams">): string | null {
  const ids = searchParams.getAll("doc");
  return pathname === CHAT_PATH && ids.length === 1 && isDocumentId(ids[0]) ? ids[0] : null;
}

/**
 * Where sign-in goes next: back to an app's consent page or to one document in chat, and nowhere else. A document's
 * address is built here from its checked id. Anything different means the home page.
 */
export function signInReturnPath(next: unknown): string {
  if (typeof next !== "string" || next.length > MAX_LENGTH) return "/";
  if (next.startsWith(`${AUTHORIZE_PATH}?`)) return next;
  const id = next.startsWith(DOCUMENT_LINK) ? next.slice(DOCUMENT_LINK.length) : "";
  return isDocumentId(id) ? `${DOCUMENT_LINK}${id}` : "/";
}

export function signInPathFor(authorizeQuery: string): string {
  return `/login?${new URLSearchParams({ next: `${AUTHORIZE_PATH}?${authorizeQuery}` })}`;
}

/** Sign-in that comes back to this document. Without a valid id it's plain sign-in, which goes home. */
export function signInPathForDocument(id: string | null): string {
  return id !== null && isDocumentId(id) ? `/login?${new URLSearchParams({ next: `${DOCUMENT_LINK}${id}` })}` : "/login";
}
