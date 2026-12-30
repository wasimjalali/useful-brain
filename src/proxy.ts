import { getCloudflareContext } from "@opennextjs/cloudflare";
import { NextResponse, type NextRequest } from "next/server";

import { LINKED_PAGE_HEADER, linkedPage } from "@/lib/auth/return-path";
import { hostAllowedForRuntime } from "@/lib/cf/loopback-host";
import { AUTHORIZE_PATH } from "@/lib/contracts/connected-apps";
import { demoCrawlResponse, demoRobotsTag } from "@/lib/demo/demo-crawl";
import { demoSignInRedirect } from "@/lib/demo/demo-sign-in";
import { modelFileResponse } from "@/lib/dictation/serve-model";

/**
 * The signed-in app's pages. People reach a chat from any of them without a new load, so each is isolated: that gives
 * dictation's speech model its threads (decision 0025). The policy covers this page alone, so frames and links to other
 * sites work as before. Never sign-in, invites, /oauth, /open or the API: a page is left out until it's named here.
 */
const APP_PAGE = /^\/(chat|library|tickets|admin)(\/|$)/;

/**
 * Tells the pages their own address, so sign-in can come back to it. Other requests go on as they came. So does a
 * server action's POST: signing out is the only one that draws its page again, and the next person in the tab must not
 * be sent to the last one's page.
 */
function nextWithLinkedPage(request: NextRequest): NextResponse {
  const { pathname, search } = request.nextUrl;
  const page = request.method === "GET" ? linkedPage(`${pathname}${search}`) : null;
  if (page === null && !request.headers.has(LINKED_PAGE_HEADER)) {
    return NextResponse.next();
  }
  const headers = new Headers(request.headers);
  headers.delete(LINKED_PAGE_HEADER);
  if (page !== null) {
    headers.set(LINKED_PAGE_HEADER, page);
  }
  return NextResponse.next({ request: { headers } });
}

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
  const modelFile = await modelFileResponse(request, env as Parameters<typeof modelFileResponse>[1]);
  if (modelFile) {
    return new NextResponse(modelFile.body, modelFile);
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
  const response = nextWithLinkedPage(request);
  // Another site must not be able to show the consent page in a frame and steal the click. An escaped path can spell
  // the same page (/oauth/%61uthorize), so those are covered too.
  const { pathname } = request.nextUrl;
  if (pathname.startsWith(AUTHORIZE_PATH) || pathname.includes("%")) {
    response.headers.set("x-frame-options", "DENY");
    response.headers.set("content-security-policy", "frame-ancestors 'none'");
  }
  if (APP_PAGE.test(pathname)) {
    response.headers.set("document-isolation-policy", "isolate-and-credentialless");
    response.headers.set("permissions-policy", "microphone=(self)");
  }
  if (robotsTag) {
    response.headers.set("x-robots-tag", robotsTag);
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image).*)"],
};
