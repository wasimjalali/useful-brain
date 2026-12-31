import { signInPathTo } from "@/lib/auth/return-path";
import { fullLoad } from "@/lib/full-load";
import type { PublicAppError } from "@/lib/rag/app-errors";

export const SESSION_ENDED = "Your session has ended. Sign in to continue.";

/** A refused action in words: that the session ended as every page says it, and anything else as it came. */
export function problemText({ code, message }: PublicAppError): string {
  return code === "AUTH_REQUIRED" ? SESSION_ENDED : message;
}

/** Sign-in that comes back to the page on screen. */
export const SIGN_IN = {
  label: "Sign in",
  onClick: () => fullLoad(signInPathTo(`${window.location.pathname}${window.location.search}`)),
};
