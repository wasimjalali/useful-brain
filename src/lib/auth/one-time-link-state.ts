import { brainFetch } from "@/lib/cf/brain-client";

import { allowSignInByIp, type SignInGuardEnv } from "./sign-in-guard";

/** The two links someone opens without a session: `/invite/<token>` and `/reset/<token>`. */
export type LinkKind = "invite" | "reset";
export type LinkState = "open" | "dead" | "limited" | "unavailable";
/** `email`: whose account an open reset link is for. An invite has no account yet. */
export type LinkCheck = { state: Exclude<LinkState, "open"> } | { state: "open"; email: string | null };

/**
 * What a link's page shows when it opens. Only Brain saying the token isn't open makes a link "dead"; a check that
 * couldn't run is "unavailable". Using the link checks again.
 */
export async function checkLink(input: {
  kind: LinkKind;
  token: string;
  env: SignInGuardEnv;
  headers: Headers;
}): Promise<LinkCheck> {
  try {
    if (!(await allowSignInByIp(input.env, input.headers))) {
      return { state: "limited" };
    }
    const response = await brainFetch(`/auth/${input.kind}/check`, { method: "POST", json: { token: input.token } });
    if (!response.ok) {
      throw new Error(`${input.kind} link check answered ${response.status}`);
    }
    const { open, email } = (await response.json()) as { open?: unknown; email?: unknown };
    if (typeof open !== "boolean" || (input.kind === "reset" && open && typeof email !== "string")) {
      throw new Error(`${input.kind} link check answered without a result`);
    }
    return open ? { state: "open", email: typeof email === "string" ? email : null } : { state: "dead" };
  } catch (error) {
    console.error("one-time link check failed", error);
    return { state: "unavailable" };
  }
}
