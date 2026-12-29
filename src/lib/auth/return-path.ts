import { AUTHORIZE_PATH } from "@/lib/contracts/connected-apps";

const MAX_LENGTH = 8192;

/** Where sign-in goes next: back to an app's consent page, and nowhere else. Anything different means the home page. */
export function signInReturnPath(next: unknown): string {
  return typeof next === "string" && next.length <= MAX_LENGTH && next.startsWith(`${AUTHORIZE_PATH}?`) ? next : "/";
}

export function signInPathFor(authorizeQuery: string): string {
  return `/login?${new URLSearchParams({ next: `${AUTHORIZE_PATH}?${authorizeQuery}` })}`;
}
