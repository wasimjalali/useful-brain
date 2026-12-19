import { getCloudflareContext } from "@opennextjs/cloudflare";

import { readGuardedSignIn, type SignInGuardEnv } from "@/lib/auth/sign-in-guard";
import { proxyLoginRequest } from "@/lib/auth/web-auth-proxy";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const { env } = await getCloudflareContext({ async: true });
  const guarded = await readGuardedSignIn({ request, env: env as SignInGuardEnv, action: "login" });
  if ("refusal" in guarded) {
    return guarded.refusal;
  }
  return proxyLoginRequest(request, guarded.payload);
}
