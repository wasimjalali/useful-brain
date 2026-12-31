/**
 * The public sign-in surfaces (password sign-in, invite accept and password reset links) are gated
 * here, in the web Worker, before Brain sees the request: a per-IP rate limit,
 * then a Cloudflare Turnstile token checked with Siteverify. Staging has no
 * outer Access gate, so this is what keeps bots off the sign-in page.
 *
 * Configuration is all or nothing. With none of the five values set (local
 * dev, tests, the e2e stack) the guard is off. With some but not all set it
 * throws, so a half-configured deployment fails closed instead of quietly
 * skipping the check.
 */

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const MAX_TOKEN_LENGTH = 2048;
const SITEVERIFY_TIMEOUT_MS = 10_000;

export type SignInAction = "login" | "invite" | "reset";

type RateLimiter = { limit(input: { key: string }): Promise<{ success: boolean }> };

export type SignInGuardEnv = {
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  TURNSTILE_HOSTNAMES?: string;
  AUTH_IP_LIMIT?: RateLimiter;
  /** Invite and reset links have their own, wider limit: a password can be guessed, a link's token can't. */
  LINK_IP_LIMIT?: RateLimiter;
};

type GuardConfig = {
  siteKey: string;
  secret: string;
  hostnames: Set<string>;
  limiter: RateLimiter;
  linkLimiter: RateLimiter;
};

/** What a request counts against, each per IP. */
type Budget = "auth" | "link" | "app-register";

export class SignInGuardConfigError extends Error {
  constructor(missing: string[]) {
    super(`sign-in guard is partly configured; missing ${missing.join(", ")}`);
    this.name = "SignInGuardConfigError";
  }
}

function guardConfig(env: SignInGuardEnv): GuardConfig | null {
  const siteKey = env.TURNSTILE_SITE_KEY?.trim() ?? "";
  const secret = env.TURNSTILE_SECRET_KEY ?? "";
  const hostnames = new Set(
    (env.TURNSTILE_HOSTNAMES ?? "")
      .split(",")
      .map((hostname) => hostname.trim())
      .filter(Boolean),
  );
  const present = {
    TURNSTILE_SITE_KEY: siteKey !== "",
    TURNSTILE_SECRET_KEY: secret !== "",
    TURNSTILE_HOSTNAMES: hostnames.size > 0,
    AUTH_IP_LIMIT: env.AUTH_IP_LIMIT !== undefined,
    LINK_IP_LIMIT: env.LINK_IP_LIMIT !== undefined,
  };
  const missing = Object.entries(present)
    .filter(([, isSet]) => !isSet)
    .map(([name]) => name);
  if (missing.length === Object.keys(present).length) {
    return null;
  }
  if (missing.length > 0) {
    throw new SignInGuardConfigError(missing);
  }
  return { siteKey, secret, hostnames, limiter: env.AUTH_IP_LIMIT as RateLimiter, linkLimiter: env.LINK_IP_LIMIT as RateLimiter };
}

/** The public site key for the sign-in pages, or null when the guard is off. */
export function turnstileSiteKey(env: SignInGuardEnv): string | null {
  return guardConfig(env)?.siteKey ?? null;
}

function clientIpOf(headers: Headers): string {
  return headers.get("cf-connecting-ip") ?? "unknown";
}

async function underIpLimit(config: GuardConfig, headers: Headers, budget: Budget): Promise<boolean> {
  const { success } = await (budget === "link" ? config.linkLimiter : config.limiter).limit({ key: `${budget}:${clientIpOf(headers)}` });
  return success;
}

/**
 * The per-IP limit on its own, for a page load, which has no Turnstile token to check.
 * True when the guard is off. Throws on a partly configured guard.
 */
export async function allowByIp(env: SignInGuardEnv, headers: Headers, budget: Exclude<Budget, "auth">): Promise<boolean> {
  const config = guardConfig(env);
  return config ? underIpLimit(config, headers, budget) : true;
}

function refuse(status: number, code: string, message: string): Response {
  return Response.json({ code, message }, { status });
}

export const RATE_LIMITED_MESSAGE = "Too many attempts. Wait a minute and try again.";
export const NOT_VERIFIED_MESSAGE = "We couldn't check that you're not a bot. Try again.";
export const VERIFY_UNAVAILABLE_MESSAGE = "Sign-in is unavailable right now. Try again in a moment.";

/**
 * Returns a refusal to send back, or null when the request may go on to Brain.
 * Rate limiting runs first, so a flood never reaches Siteverify.
 */
export async function guardSignIn(input: {
  request: Request;
  env: SignInGuardEnv;
  action: SignInAction;
  token: unknown;
  fetchImpl?: typeof fetch;
}): Promise<Response | null> {
  let config: GuardConfig | null;
  try {
    config = guardConfig(input.env);
  } catch (error) {
    console.error(error);
    return refuse(503, "INTERNAL_ERROR", VERIFY_UNAVAILABLE_MESSAGE);
  }
  if (!config) {
    return null;
  }
  if (!(await underIpLimit(config, input.request.headers, input.action === "login" ? "auth" : "link"))) {
    return refuse(429, "RATE_LIMITED", RATE_LIMITED_MESSAGE);
  }
  const clientIp = clientIpOf(input.request.headers);
  const token = input.token;
  if (typeof token !== "string" || token.length === 0 || token.length > MAX_TOKEN_LENGTH) {
    return refuse(403, "FORBIDDEN", NOT_VERIFIED_MESSAGE);
  }
  let result: { success?: unknown; action?: unknown; hostname?: unknown };
  try {
    const response = await (input.fetchImpl ?? fetch)(SITEVERIFY_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      signal: AbortSignal.timeout(SITEVERIFY_TIMEOUT_MS),
      body: new URLSearchParams({
        secret: config.secret,
        response: token,
        ...(clientIp === "unknown" ? {} : { remoteip: clientIp }),
      }),
    });
    if (!response.ok) {
      throw new Error(`siteverify answered ${response.status}`);
    }
    result = (await response.json()) as typeof result;
  } catch (error) {
    console.error("turnstile siteverify failed", error);
    return refuse(503, "INTERNAL_ERROR", VERIFY_UNAVAILABLE_MESSAGE);
  }
  if (
    result.success !== true ||
    result.action !== input.action ||
    typeof result.hostname !== "string" ||
    !config.hostnames.has(result.hostname)
  ) {
    return refuse(403, "FORBIDDEN", NOT_VERIFIED_MESSAGE);
  }
  return null;
}

/**
 * Reads a sign-in request body once, runs the guard on its `turnstileToken`,
 * and hands back the body without that field for Brain.
 */
export async function readGuardedSignIn(input: {
  request: Request;
  env: SignInGuardEnv;
  action: SignInAction;
  fetchImpl?: typeof fetch;
}): Promise<{ refusal: Response } | { payload: Record<string, unknown> }> {
  let body: Record<string, unknown> = {};
  try {
    const parsed: unknown = await input.request.json();
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      body = parsed as Record<string, unknown>;
    }
  } catch {
    body = {};
  }
  const { turnstileToken, ...payload } = body;
  const refusal = await guardSignIn({ ...input, token: turnstileToken });
  return refusal ? { refusal } : { payload };
}
