import { signInPathTo } from "@/lib/auth/return-path";
import { fullLoad } from "@/lib/full-load";

export const SESSION_ENDED = "Your session has ended. Sign in to continue.";

/** Sign-in that comes back to the page on screen. */
export const SIGN_IN = {
  label: "Sign in",
  onClick: () => fullLoad(signInPathTo(`${window.location.pathname}${window.location.search}`)),
};
