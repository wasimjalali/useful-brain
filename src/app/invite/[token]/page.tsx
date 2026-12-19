import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { Metadata } from "next";

import { loadWorkspaceBranding } from "@/app/shell-data";
import { InviteAcceptForm } from "@/components/auth/invite-accept-form";
import { turnstileSiteKey, type SignInGuardEnv } from "@/lib/auth/sign-in-guard";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { referrer: "no-referrer", title: (await loadWorkspaceBranding()).productName };
}

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const { env } = await getCloudflareContext({ async: true });
  return (
    <InviteAcceptForm
      branding={await loadWorkspaceBranding()}
      token={token}
      turnstileSiteKey={turnstileSiteKey(env as SignInGuardEnv)}
    />
  );
}
