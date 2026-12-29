import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { Metadata } from "next";

import { loadSignInBranding } from "@/app/auth-branding";
import { AuthForm } from "@/components/auth/auth-form";
import { DemoSignInReload } from "@/components/auth/demo-sign-in-reload";
import { signInReturnPath } from "@/lib/auth/return-path";
import { turnstileSiteKey, type SignInGuardEnv } from "@/lib/auth/sign-in-guard";
import { isDemoMode } from "@/lib/demo/demo-mode";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await loadSignInBranding()).productName };
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const { env } = await getCloudflareContext({ async: true });
  if (isDemoMode(env as { DEMO_MODE?: string })) {
    return <DemoSignInReload />;
  }
  return (
    <AuthForm
      branding={await loadSignInBranding()}
      returnTo={signInReturnPath((await searchParams).next)}
      turnstileSiteKey={turnstileSiteKey(env as SignInGuardEnv)}
    />
  );
}
