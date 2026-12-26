import { getCloudflareContext } from "@opennextjs/cloudflare";
import { NextResponse, type NextRequest } from "next/server";

import { hostAllowedForRuntime } from "@/lib/cf/loopback-host";
import { crawlResponse, demoRobotsTag } from "@/lib/demo/demo-crawl";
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
  const crawl = crawlResponse(request, demoEnv);
  if (crawl) {
    return new NextResponse(crawl.body, { status: crawl.status, headers: crawl.headers });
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
  if (robotsTag) {
    response.headers.set("x-robots-tag", robotsTag);
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image).*)"],
};
