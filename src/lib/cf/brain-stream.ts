import { getCloudflareContext } from "@opennextjs/cloudflare";

import { ID_PATTERN } from "@/lib/cf/bounded-id";
import { hostAllowedForRuntime } from "@/lib/cf/loopback-host";
import { isSameOriginRequest } from "@/lib/cf/same-origin";
import {
  createBrainServiceRequest,
  type BrainService,
} from "@/lib/cf/service-binding-identity";

/**
 * PUT a request body to Brain without reading it. The browser's body stream is
 * handed to the service binding as it arrives; Brain checks the declared length. The session cookie travels, nothing else does.
 */
function createBrainStreamRequest(input: {
  incomingHeaders: Headers;
  path: string;
  body: ReadableStream<Uint8Array>;
  contentLength: number;
}): Request {
  const base = createBrainServiceRequest({
    incomingHeaders: input.incomingHeaders,
    path: input.path,
    method: "PUT",
  });
  const headers = new Headers(base.headers);
  headers.set("content-length", String(input.contentLength));
  headers.set("content-type", "application/octet-stream");
  return new Request(base.url, {
    method: "PUT",
    headers,
    body: input.body,
    // Required by fetch when the body is a stream.
    duplex: "half",
  } as RequestInit);
}

function reject(status: number, code: string, message: string): Response {
  return Response.json({ code, message }, { status, headers: { "cache-control": "no-store" } });
}

/** Brain's answer for the browser: its status, body and request id, never stored. */
export function brainReply(upstream: Response): Response {
  const headers = new Headers({ "cache-control": "no-store" });
  for (const name of ["content-type", "x-request-id"]) {
    const value = upstream.headers.get(name);
    if (value) {
      headers.set(name, value);
    }
  }
  return new Response(upstream.body, { status: upstream.status, headers });
}

/** Streams a file from this app's own page to `path` on Brain. It's never buffered here. */
export async function streamUploadToBrain(
  request: Request,
  { ids, path, maxBytes }: { ids: string[]; path: string; maxBytes: number },
): Promise<Response> {
  // A cookie-authenticated write from another site is refused outright.
  if (!isSameOriginRequest(request)) {
    return reject(403, "FORBIDDEN", "This request came from another site.");
  }
  const { env } = await getCloudflareContext({ async: true });
  // The app-wide proxy applies the same guard; this keeps the upload safe on its own.
  if (!hostAllowedForRuntime(env as { LOOPBACK_RUNTIME?: string }, request.headers.get("host") ?? new URL(request.url).host)) {
    return reject(403, "FORBIDDEN", "This request came from another site.");
  }
  if (!ids.every((id) => ID_PATTERN.test(id))) {
    return reject(404, "NOT_FOUND", "That resource was not found.");
  }
  const declared = Number(request.headers.get("content-length") ?? "");
  if (!Number.isInteger(declared) || declared < 1 || declared > maxBytes || !request.body) {
    return reject(400, "VALIDATION_FAILED", "The request is invalid.");
  }
  const brain = (env as { BRAIN?: BrainService }).BRAIN;
  if (!brain) {
    return reject(503, "UNAVAILABLE", "Brain is not bound to this web worker.");
  }
  return brainReply(
    await brain.fetch(
      createBrainStreamRequest({ incomingHeaders: request.headers, path, body: request.body, contentLength: declared }),
    ),
  );
}
