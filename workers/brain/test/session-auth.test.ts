import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import worker from "../src";
import { seedPasswordUser, seedPrincipals } from "./seed";

const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;

async function fetchWorker(request: Request, workerEnv: typeof env = env): Promise<Response> {
  const ctx = createExecutionContext();
  const response = await worker.fetch(request, workerEnv, ctx);
  await waitOnExecutionContext(ctx);
  return response;
}

const sessionEnv = {
  ...env,
  IDENTITY_MODE: "session",
  LOOPBACK_RUNTIME: "false",
  LOOPBACK_SUBJECT: "",
};

async function post(path: string, body: unknown): Promise<Response> {
  return fetchWorker(
    new IncomingRequest(`https://brain.internal${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    sessionEnv,
  );
}

describe("email/password sessions", () => {
  beforeEach(async () => {
    await seedPrincipals();
  });

  it("signs an invited account in and isolates whoami to that user", async () => {
    const id = await seedPasswordUser("wasim@example.com", "correct-horse");
    const login = await post("/auth/login", { email: "wasim@example.com", password: "correct-horse" });
    expect(login.status).toBe(200);
    const signedIn = (await login.json()) as { user: { id: string; email: string }; sessionToken: string };
    expect(signedIn.user).toMatchObject({ id, email: "wasim@example.com" });
    expect(signedIn.sessionToken).toMatch(/^[0-9a-f]{64}$/);

    const whoami = await fetchWorker(
      new IncomingRequest("https://brain.internal/whoami", {
        headers: { cookie: `usefulbrain.session=${signedIn.sessionToken}` },
      }),
      sessionEnv,
    );
    expect(whoami.status).toBe(200);
    expect(await whoami.json()).toMatchObject({ id, subject: "wasim@example.com", kind: "user", roles: [] });

    const denied = await fetchWorker(new IncomingRequest("https://brain.internal/whoami"), sessionEnv);
    expect(denied.status).toBe(401);
  });

  it("has no public signup: accounts come only from invites", async () => {
    const response = await post("/auth/signup", { email: "walk-in@example.com", password: "correct-horse" });
    expect(response.status).toBe(401);
    const created = await env.OPERATIONS_DB.prepare(`SELECT COUNT(*) AS n FROM auth_users WHERE email = ?`)
      .bind("walk-in@example.com")
      .first<{ n: number }>();
    expect(created?.n).toBe(0);
  });

  it("rejects a wrong password", async () => {
    await seedPasswordUser("pat@example.com", "correct-horse");
    const wrong = await post("/auth/login", { email: "pat@example.com", password: "not-the-password" });
    expect(wrong.status).toBe(401);
    const login = await post("/auth/login", { email: "pat@example.com", password: "correct-horse" });
    expect(login.status).toBe(200);
  });

  it("refuses a removed account like an unknown one, and a session that outlived the removal gets 401", async () => {
    await seedPasswordUser("removed@example.com", "correct-horse");
    const login = await post("/auth/login", { email: "removed@example.com", password: "correct-horse" });
    expect(login.status).toBe(200);
    const { user, sessionToken } = (await login.json()) as { user: { id: string }; sessionToken: string };
    // Removal deletes sessions; this one stays to stand in for one created mid-removal.
    await env.OPERATIONS_DB.prepare(`UPDATE auth_users SET disabled_at = ? WHERE id = ?`).bind(Date.now(), user.id).run();

    const whoami = await fetchWorker(
      new IncomingRequest("https://brain.internal/whoami", { headers: { cookie: `usefulbrain.session=${sessionToken}` } }),
      sessionEnv,
    );
    expect(whoami.status).toBe(401);

    const removed = await post("/auth/login", { email: "removed@example.com", password: "correct-horse" });
    const unknown = await post("/auth/login", { email: "nobody@example.com", password: "correct-horse" });
    expect(removed.status).toBe(401);
    expect(unknown.status).toBe(401);
    const strip = (body: Record<string, unknown>) => ({ ...body, requestId: undefined });
    expect(strip(await removed.json())).toEqual(strip(await unknown.json()));
    const sessions = await env.OPERATIONS_DB.prepare(`SELECT COUNT(*) AS n FROM auth_sessions WHERE user_id = ?`).bind(user.id).first<{ n: number }>();
    expect(sessions?.n).toBe(1);
  });
});
