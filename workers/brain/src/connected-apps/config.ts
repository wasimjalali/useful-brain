import { isDemoMode } from "../../../../src/lib/demo/demo-mode";

/** The one permission an app can hold: search and read what its person can read. */
export const READ_SCOPE = "library:read";

export type ConnectedAppsEnv = {
  IDENTITY_MODE?: string;
  DEMO_MODE?: string;
  /** The web app's own origin, such as https://brain.example.com. Tokens are bound to `<origin>/mcp`. */
  PUBLIC_ORIGIN?: string;
  /** Sign-in codes and tokens (hashed), and the apps that registered themselves. */
  OAUTH_KV?: KVNamespace;
  OPERATIONS_DB: unknown;
  CORPUS_DB?: unknown;
};

/** An environment that can serve connected apps. */
export type ConnectedAppsRuntime = { origin: string; resource: string; env: ConnectedAppsEnv & { OAUTH_KV: KVNamespace } };

/**
 * What connected apps need to run, or null where they never do: outside session identity (loopback trusts whoever
 * calls it), in the public demo, and until the environment has its token store.
 */
export function connectedAppsRuntime(env: ConnectedAppsEnv): ConnectedAppsRuntime | null {
  if (env.IDENTITY_MODE !== "session" || isDemoMode(env) || !env.OAUTH_KV || !env.PUBLIC_ORIGIN) {
    return null;
  }
  const { origin } = new URL(env.PUBLIC_ORIGIN);
  if (origin !== env.PUBLIC_ORIGIN || !origin.startsWith("https://")) {
    throw new Error("PUBLIC_ORIGIN must be an https origin with no path");
  }
  return { origin, resource: `${origin}/mcp`, env: { ...env, OAUTH_KV: env.OAUTH_KV } };
}
