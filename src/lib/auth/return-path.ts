import { ID_PATTERN } from "@/lib/cf/bounded-id";
import { AUTHORIZE_PATH } from "@/lib/contracts/connected-apps";

const MAX_LENGTH = 8192;
const MAX_TEXT = 300;

/** An open document or evidence panel (evidence-url.ts). */
const READER = ["evidence", "doc", "c", "section", "m"];

/**
 * The pages sign-in can come back to, each with the parameters it reads. A page or parameter is left out until it's
 * named here. Never add one that changes who is asking (`viewAs` is left out for that), or that changes anything on load
 * beyond marking the person's own things as seen, as the Library's `view=requests` does.
 */
const PAGES: readonly (readonly [path: RegExp, params: readonly string[]])[] = [
  [/^\/chat$/, [...READER, "scope"]],
  [/^\/chat\/[A-Za-z0-9][\w.-]{0,127}$/, READER],
  [/^\/library$/, ["doc", "view"]],
  [/^\/tickets\/SUP-[1-9]\d{0,9}$/, []],
  [/^\/admin\/activity$/, ["view", "kind", "person", "outcome", "feedback", "range"]],
  [/^\/admin\/evals$/, ["run"]],
  [/^\/admin\/overview$/, ["range"]],
  [/^\/admin\/people$/, []],
  [/^\/admin\/sources$/, ["upload", "question"]],
  [/^\/admin\/to-fix$/, []],
];

/** Settings opens over every page. */
const ANYWHERE = ["settings"];

/** Parameters that hold words. Every other one is an id, a number or a fixed word, and all of those fit ID_PATTERN. */
const TEXT = ["section", "question"];

function fits(name: string, value: string): boolean {
  if (!TEXT.includes(name)) return ID_PATTERN.test(value);
  return value !== "" && value.length <= MAX_TEXT && !/\p{Cc}/u.test(value);
}

/**
 * The request header that carries the page's own address from the proxy to the pages, which can't see it in a layout.
 * The proxy sets it from the address alone and removes a caller's own.
 */
export const LINKED_PAGE_HEADER = "x-linked-page";

/**
 * An address (path and query) as sign-in may come back to it, or null when it isn't one of PAGES. It's built again from
 * the parts that pass, so an unknown, repeated or odd parameter is dropped and the page still opens.
 */
export function linkedPage(address: string): string | null {
  if (address.length > MAX_LENGTH) return null;
  const [path] = address.split("?", 1);
  const page = PAGES.find(([pattern]) => pattern.test(path));
  if (!page) return null;
  const known = [...page[1], ...ANYWHERE];
  const given = new URLSearchParams(address.slice(path.length));
  const kept = new URLSearchParams();
  for (const name of new Set(given.keys())) {
    const values = known.includes(name) ? given.getAll(name) : [];
    if (values.length === 1 && fits(name, values[0])) kept.append(name, values[0]);
  }
  const query = kept.toString();
  return query ? `${path}?${query}` : path;
}

/**
 * Where sign-in goes next: back to an app's consent page or to one of PAGES, and nowhere else. The app only ever sends
 * an address linkedPage built, so one that would come out different was made by someone else and means the home page.
 */
export function signInReturnPath(next: unknown): string {
  if (typeof next !== "string" || next.length > MAX_LENGTH) return "/";
  if (next.startsWith(`${AUTHORIZE_PATH}?`)) return next;
  const page = linkedPage(next);
  return page !== null && page === next ? page : "/";
}

export function signInPathFor(authorizeQuery: string): string {
  return `/login?${new URLSearchParams({ next: `${AUTHORIZE_PATH}?${authorizeQuery}` })}`;
}

/** Sign-in that comes back to this address. When it isn't one of PAGES it's plain sign-in, which goes home. */
export function signInPathTo(address: string | null): string {
  const page = address === null ? null : linkedPage(address);
  return page === null ? "/login" : `/login?${new URLSearchParams({ next: page })}`;
}
