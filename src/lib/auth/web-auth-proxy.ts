import { getCloudflareContext } from "@opennextjs/cloudflare";

import { requestIsSecure, serializeSessionCookie } from "@/lib/auth/session-cookie";
import { readGuardedSignIn, type SignInAction, type SignInGuardEnv } from "@/lib/auth/sign-in-guard";
import { brainFetch } from "@/lib/cf/brain-client";
import { AppError } from "@/lib/rag/app-errors";

async function readJson(response: Response): Promise<Record<string, unknown>> {
  try {
    const payload: unknown = await response.json();
    if (payload && typeof payload === "object" && !Array.isArray(payload)) {
      return payload as Record<string, unknown>;
    }
  } catch {
    return {};
  }
  return {};
}

/**
 * One public auth POST: the sign-in guard, then Brain. Sets the session cookie when Brain opens a session, which
 * sign-in and invite accept do and a reset link doesn't.
 */
export async function proxyGuardedAuth(request: Request, action: SignInAction, path: string): Promise<Response> {
  const { env } = await getCloudflareContext({ async: true });
  const guarded = await readGuardedSignIn({ request, env: env as SignInGuardEnv, action });
  if ("refusal" in guarded) {
    return guarded.refusal;
  }
  let response: Response;
  try {
    response = await brainFetch(path, { method: "POST", json: guarded.payload });
  } catch (error) {
    const message =
      error instanceof AppError ? error.message : "The request could not be completed.";
    return Response.json({ code: "INTERNAL_ERROR", message }, { status: 503 });
  }
  const data = await readJson(response);
  if (!response.ok) {
    return Response.json(
      {
        code: typeof data.code === "string" ? data.code : "INTERNAL_ERROR",
        message: typeof data.message === "string" ? data.message : "The request could not be completed.",
      },
      { status: response.status },
    );
  }
  const sessionToken = typeof data.sessionToken === "string" ? data.sessionToken : null;
  const out = Response.json({ user: data.user ?? null }, { status: response.status });
  if (sessionToken) {
    out.headers.append(
      "Set-Cookie",
      serializeSessionCookie(sessionToken, { secure: requestIsSecure(request) }),
    );
  }
  return out;
}
