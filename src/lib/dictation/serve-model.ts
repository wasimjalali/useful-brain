import { createBrainServiceRequest, type BrainService } from "../cf/service-binding-identity";
import { servedFile } from "./served-files";

const PREFIX = "/api/dictation/model/";

/** What Brain says about the file that the browser needs; nothing else is passed on. */
const PASSED = [
  "accept-ranges",
  "content-disposition",
  "content-length",
  "content-range",
  "content-type",
  "etag",
  "x-request-id",
];

/**
 * GET /api/dictation/model/:file: a file of the speech model, its licence or its notice, or one byte range, from Brain, which checks the
 * session. Null for any other path.
 *
 * Called from src/proxy.ts and not from a route handler on purpose. OpenNext writes a route handler's body with no
 * backpressure (opennextjs-cloudflare#1483), so a browser slower than R2 would leave most of a 206 MB file in this
 * Worker's 128 MB of memory. A response from the proxy keeps Brain's own stream, read only as fast as the browser
 * takes it.
 */
export async function modelFileResponse(request: Request, env: { BRAIN?: BrainService }): Promise<Response | null> {
  const { pathname } = new URL(request.url);
  if (!pathname.startsWith(PREFIX)) {
    return null;
  }
  const headers = new Headers({ "cache-control": "no-store", "x-content-type-options": "nosniff" });
  const refuse = (status: number, code: string, message: string) => Response.json({ code, message }, { status, headers });
  if (request.method !== "GET") {
    headers.set("allow", "GET");
    return refuse(405, "VALIDATION_FAILED", "The request is invalid.");
  }
  const name = pathname.slice(PREFIX.length);
  if (!servedFile(name)) {
    return refuse(404, "NOT_FOUND", "That resource was not found.");
  }
  if (!env.BRAIN) {
    return refuse(503, "UNAVAILABLE", "Brain is not bound to this web worker.");
  }
  const forward = createBrainServiceRequest({ incomingHeaders: request.headers, path: `/dictation/model/${name}` });
  // No other call to Brain carries a range, so these are set here and not in the shared request.
  for (const header of ["range", "if-range"]) {
    const value = request.headers.get(header);
    if (value !== null) {
      forward.headers.set(header, value);
    }
  }
  const upstream = await env.BRAIN.fetch(forward);
  for (const header of PASSED) {
    const value = upstream.headers.get(header);
    if (value !== null) {
      headers.set(header, value);
    }
  }
  return new Response(upstream.body, { status: upstream.status, headers });
}
