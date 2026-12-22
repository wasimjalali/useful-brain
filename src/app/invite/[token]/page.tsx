import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { Metadata } from "next";
import { headers } from "next/headers";

import { loadWorkspaceBranding } from "@/app/shell-data";
import { InviteAcceptForm } from "@/components/auth/invite-accept-form";
import { InviteLinkNotice } from "@/components/auth/invite-link-notice";
import { checkInviteLink } from "@/lib/auth/invite-link";
import { turnstileSiteKey, type SignInGuardEnv } from "@/lib/auth/sign-in-guard";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { referrer: "no-referrer", title: (await loadWorkspaceBranding()).productName };
}

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const { env } = await getCloudflareContext({ async: true });
  const guardEnv = env as SignInGuardEnv;
  const state = await checkInviteLink({ token, env: guardEnv, headers: await headers() });
  const branding = await loadWorkspaceBranding();
  if (state !== "open") {
    return <InviteLinkNotice branding={branding} state={state} />;
  }
  return <InviteAcceptForm branding={branding} token={token} turnstileSiteKey={turnstileSiteKey(guardEnv)} />;
}
