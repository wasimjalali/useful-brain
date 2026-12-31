import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { Metadata } from "next";
import { headers } from "next/headers";

import { loadSignInBranding } from "@/app/auth-branding";
import { InviteAcceptForm } from "@/components/auth/invite-accept-form";
import { LinkNotice } from "@/components/auth/link-notice";
import { checkLink } from "@/lib/auth/one-time-link-state";
import { turnstileSiteKey, type SignInGuardEnv } from "@/lib/auth/sign-in-guard";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { referrer: "no-referrer", title: (await loadSignInBranding()).productName };
}

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const { env } = await getCloudflareContext({ async: true });
  const guardEnv = env as SignInGuardEnv;
  const { state } = await checkLink({ kind: "invite", token, env: guardEnv, headers: await headers() });
  const branding = await loadSignInBranding();
  if (state !== "open") {
    return <LinkNotice branding={branding} kind="invite" state={state} />;
  }
  return <InviteAcceptForm branding={branding} token={token} turnstileSiteKey={turnstileSiteKey(guardEnv)} />;
}
