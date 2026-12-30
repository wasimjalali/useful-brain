/**
 * Route handlers that change state take JSON from this app's own pages only.
 * A JSON content type makes any cross-site fetch preflight (which no route
 * here answers), and the Origin host must match the Host the request came to.
 * Server actions get the same check from Next; route handlers need it spelled
 * out, since loopback identity sends no cookie a browser could withhold.
 */
export function isSameOriginJsonRequest(request: Request): boolean {
  const type = request.headers.get("content-type") ?? "";
  if (!/^application\/json(\s*;|$)/i.test(type.trim())) {
    return false;
  }
  const host = request.headers.get("host") ?? new URL(request.url).host;
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }
  return request.headers.get("sec-fetch-site") === "same-origin";
}

/**
 * For a body that isn't JSON. Holds behind OpenNext, where request.url carries an internal origin. The browser sets
 * Sec-Fetch-Site and Host itself; a page on another site can't forge either.
 */
export function isSameOriginRequest(request: Request): boolean {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite !== null && fetchSite !== "same-origin" && fetchSite !== "none") {
    return false;
  }
  const origin = request.headers.get("origin");
  if (origin === null) {
    return true;
  }
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    return false;
  }
  const host = request.headers.get("host") ?? new URL(request.url).host;
  return originHost === host;
}
