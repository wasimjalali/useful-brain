import { brainFetch } from "@/lib/cf/brain-client";

import { allowSignInByIp, type SignInGuardEnv } from "./sign-in-guard";

export type InviteLinkState = "open" | "dead" | "limited" | "unavailable";

/**
 * What the invite page shows when it opens. Only Brain saying the token isn't open makes
 * a link "dead"; a check that couldn't run is "unavailable". Accepting checks again.
 */
export async function checkInviteLink(input: {
  token: string;
  env: SignInGuardEnv;
  headers: Headers;
}): Promise<InviteLinkState> {
  try {
    if (!(await allowSignInByIp(input.env, input.headers))) {
      return "limited";
    }
    const response = await brainFetch("/auth/invite/check", { method: "POST", json: { token: input.token } });
    if (!response.ok) {
      throw new Error(`invite check answered ${response.status}`);
    }
    const { open } = (await response.json()) as { open?: unknown };
    if (typeof open !== "boolean") {
      throw new Error("invite check answered without a result");
    }
    return open ? "open" : "dead";
  } catch (error) {
    console.error("invite link check failed", error);
    return "unavailable";
  }
}
