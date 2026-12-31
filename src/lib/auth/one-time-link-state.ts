import { brainFetch } from "@/lib/cf/brain-client";

import { allowSignInByIp, type SignInGuardEnv } from "./sign-in-guard";

/** The two links someone opens without a session: `/invite/<token>` and `/reset/<token>`. */
export type LinkKind = "invite" | "reset";
export type LinkState = "open" | "dead" | "limited" | "unavailable";

/**
 * What a link's page shows when it opens. Only Brain saying the token isn't open makes a link "dead"; a check that
 * couldn't run is "unavailable". Using the link checks again.
 */
export async function checkLink(input: {
  kind: LinkKind;
  token: string;
  env: SignInGuardEnv;
  headers: Headers;
}): Promise<LinkState> {
  try {
    if (!(await allowSignInByIp(input.env, input.headers))) {
      return "limited";
    }
    const response = await brainFetch(`/auth/${input.kind}/check`, { method: "POST", json: { token: input.token } });
    if (!response.ok) {
      throw new Error(`${input.kind} link check answered ${response.status}`);
    }
    const { open } = (await response.json()) as { open?: unknown };
    if (typeof open !== "boolean") {
      throw new Error(`${input.kind} link check answered without a result`);
    }
    return open ? "open" : "dead";
  } catch (error) {
    console.error("one-time link check failed", error);
    return "unavailable";
  }
}
