import { getCloudflareContext } from "@opennextjs/cloudflare";
import { NextResponse, type NextRequest } from "next/server";

import { hostAllowedForRuntime } from "@/lib/cf/loopback-host";
import { AUTHORIZE_PATH } from "@/lib/contracts/connected-apps";
import { demoCrawlResponse, demoRobotsTag } from "@/lib/demo/demo-crawl";
import { demoSignInRedirect } from "@/lib/demo/demo-sign-in";

/**
 * App-wide DNS-rebinding guard (pages, server actions and route handlers). In
 * loopback mode only loopback Host values are served; session mode passes through.
 */
export async function proxy(request: NextRequest): Promise<NextResponse> {
  const { env } = await getCloudflareContext({ async: true });
  const host = request.headers.get("host") ?? request.nextUrl.host;
  if (!hostAllowedForRuntime(env as { LOOPBACK_RUNTIME?: string }, host)) {
    return new NextResponse("Forbidden", { status: 403, headers: { "cache-control": "no-store" } });
  }
  const demoEnv = env as Parameters<typeof demoSignInRedirect>[1];
  const demoCrawl = demoCrawlResponse(request, demoEnv);
  if (demoCrawl) {
    return new NextResponse(demoCrawl.body, { status: demoCrawl.status, headers: demoCrawl.headers });
  }
  const robotsTag = demoRobotsTag(request.nextUrl.pathname, demoEnv);
  const demoSignIn = await demoSignInRedirect(request, demoEnv);
  if (demoSignIn) {
    const response = new NextResponse(demoSignIn.body, { status: demoSignIn.status, headers: demoSignIn.headers });
    if (robotsTag) {
      response.headers.set("x-robots-tag", robotsTag);
    }
    return response;
  }
  const response = NextResponse.next();
  // Another site must not be able to show the consent page in a frame and steal the click. An escaped path can spell
  // the same page (/oauth/%61uthorize), so those are covered too.
  const { pathname } = request.nextUrl;
  if (pathname.startsWith(AUTHORIZE_PATH) || pathname.includes("%")) {
    response.headers.set("x-frame-options", "DENY");
    response.headers.set("content-security-policy", "frame-ancestors 'none'");
  }
  if (robotsTag) {
    response.headers.set("x-robots-tag", robotsTag);
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image).*)"],
};
