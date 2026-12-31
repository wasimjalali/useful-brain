import { proxyGuardedAuth } from "@/lib/auth/web-auth-proxy";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  return proxyGuardedAuth(request, "invite", "/auth/invite/accept");
}
