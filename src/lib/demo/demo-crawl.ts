import { isDemoMode } from "./demo-mode";

/**
 * Demo only: what search engines may crawl and index on the public demo host.
 *
 * Every app blocks every crawler, which is right for the private app. On the
 * demo a block-everything robots.txt also hid `/open`, the public landing page, and
 * left Google indexing the bare host from outside links without ever reading
 * it ("Indexed, though blocked by robots.txt"). So the demo lets crawlers in,
 * indexes only `/open`, and marks every other page `noindex`, which Google
 * can only see once it may fetch the page. Crawlers never get a demo session
 * (`demo-sign-in.ts` signs in real navigations only), so they see sign-in
 * pages and errors, never demo data.
 *
 * robots.txt is served by the Worker, never as a file in `public/`: Workers
 * static assets answer before the Worker runs, so a static file would win on
 * every host, the demo included.
 */

/** The one page the demo wants in search results. */
export const DEMO_INDEXED_PATH = "/open";

function isIndexedPath(pathname: string): boolean {
  return pathname === DEMO_INDEXED_PATH || pathname === `${DEMO_INDEXED_PATH}/`;
}

/** The private app's robots.txt: no crawler may fetch anything. */
export const PRIVATE_ROBOTS_TXT = "User-agent: *\nDisallow: /\n";

export function demoRobotsTxt(origin: string): string {
  return [
    "User-agent: *",
    "Disallow: /api/",
    "Allow: /",
    "",
    `Sitemap: ${origin}/sitemap.xml`,
    "",
  ].join("\n");
}

export function demoSitemapXml(origin: string): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    `  <url><loc>${origin}${DEMO_INDEXED_PATH}</loc></url>`,
    "</urlset>",
    "",
  ].join("\n");
}

/**
 * The answer for `/robots.txt` on every app (the demo's lets crawlers in, the
 * private app's blocks them all) and for the demo's `/sitemap.xml`, or null
 * when the request is for anything else. The private app has no sitemap.
 */
export function crawlResponse(request: Request, env: { DEMO_MODE?: string }): Response | null {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return null;
  }
  const url = new URL(request.url);
  const demo = isDemoMode(env);
  const headers = { "cache-control": "public, max-age=3600" };
  if (url.pathname === "/robots.txt") {
    return new Response(demo ? demoRobotsTxt(url.origin) : PRIVATE_ROBOTS_TXT, {
      headers: { ...headers, "content-type": "text/plain; charset=utf-8" },
    });
  }
  if (demo && url.pathname === "/sitemap.xml") {
    return new Response(demoSitemapXml(url.origin), {
      headers: { ...headers, "content-type": "application/xml; charset=utf-8" },
    });
  }
  return null;
}

/** The `X-Robots-Tag` a demo response carries, or null for an indexed page or a non-demo app. */
export function demoRobotsTag(pathname: string, env: { DEMO_MODE?: string }): string | null {
  if (!isDemoMode(env) || isIndexedPath(pathname)) {
    return null;
  }
  return "noindex";
}
