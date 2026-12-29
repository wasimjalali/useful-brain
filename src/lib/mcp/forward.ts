import { getCloudflareContext } from "@opennextjs/cloudflare";

import { allowSignInByIp, type SignInGuardEnv } from "@/lib/auth/sign-in-guard";
import type { BrainService } from "@/lib/cf/service-binding-identity";

/** What an app may send to each public path, in bytes. Reads (GET) send nothing. */
const BODY_LIMITS = { "/mcp": 64 * 1024, "/oauth/token": 16 * 1024, "/oauth/register": 8 * 1024 } as const;
/** All that reaches Brain. Never a cookie: a signed-in browser must count for nothing here. */
const FORWARDED = ["authorization", "content-type", "accept", "mcp-protocol-version", "origin"];

export type AppPath =
  | keyof typeof BODY_LIMITS
  | "/.well-known/oauth-authorization-server"
  | "/.well-known/oauth-protected-resource/mcp";

type Env = SignInGuardEnv & { BRAIN?: BrainService };

const refuse = (status: number): Response => new Response(null, { status, headers: { "cache-control": "no-store" } });

/** The body, or null once it's over the limit, whatever its declared length. */
async function boundedBody(request: Request, limit: number): Promise<Uint8Array<ArrayBuffer> | null> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    body.set(chunk, at);
    at += chunk.byteLength;
  }
  return body;
}

/**
 * Hands a request from Claude, ChatGPT or another app to Brain, which isn't public and makes every decision. This only
 * bounds it: known headers, a body limit, and for registration (which anyone can call) the per-address limit. The query
 * is dropped, so a token in a URL never gets further.
 */
export async function forwardToBrain(request: Request, path: AppPath): Promise<Response> {
  const env = (await getCloudflareContext({ async: true })).env as Env;
  if (!env.BRAIN) {
    throw new Error("Brain is not bound to this web worker.");
  }
  if (path === "/oauth/register" && !(await allowSignInByIp(env, request.headers, "app-register"))) {
    return refuse(429);
  }
  const body = request.method === "POST" && path in BODY_LIMITS ? await boundedBody(request, BODY_LIMITS[path as keyof typeof BODY_LIMITS]) : undefined;
  if (body === null) {
    return refuse(413);
  }
  const headers = new Headers();
  for (const name of FORWARDED) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  return env.BRAIN.fetch(new Request(`https://brain.internal${path}`, { method: request.method, headers, body }));
}
