import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import worker from "../src";
import { seedPersonas, seedPrincipals, type PersonaId } from "./seed";

const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;
const sessionEnv = { ...env, IDENTITY_MODE: "session", LOOPBACK_RUNTIME: "false", LOOPBACK_SUBJECT: "" };
const PATH = "/admin/connectors/state";

async function post(body: string, cookie?: string): Promise<Response> {
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new IncomingRequest(`https://brain.internal${PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
      body,
    }),
    sessionEnv,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

async function row(connectorId: string) {
  return env.OPERATIONS_DB.prepare(
    "SELECT status, revoked_at, revoked_by FROM connector_states WHERE connector_id = ?",
  )
    .bind(connectorId)
    .first<{ status: string; revoked_at: number | null; revoked_by: string | null }>();
}

let cookies: Record<PersonaId, string>;
beforeAll(async () => {
  await seedPrincipals();
  cookies = await seedPersonas();
});

afterEach(async () => {
  await env.OPERATIONS_DB.prepare(
    `UPDATE connector_states SET status = 'active', revoked_at = NULL, revoked_by = NULL`,
  ).run();
});

describe("POST /admin/connectors/state", () => {
  const revoke = JSON.stringify({ connectorId: "action-sink", status: "revoked" });

  it("needs a session and refuses members, changing nothing", async () => {
    expect((await post(revoke)).status).toBe(401);
    expect((await post(revoke, cookies["member-maya"])).status).toBe(403);
    expect((await post(revoke, cookies["member-priya"])).status).toBe(403);
    expect((await row("action-sink"))?.status).toBe("active");
  });

  it("revokes and restores a seeded connector, recording who revoked it", async () => {
    const before = Date.now();
    const revoked = await post(revoke, cookies["member-jordan"]);
    expect(revoked.status).toBe(200);
    expect(revoked.headers.get("cache-control")).toBe("no-store");
    const body = (await revoked.json()) as { connectorId: string; status: string; revokedAt: number };
    expect(body).toMatchObject({ connectorId: "action-sink", status: "revoked" });
    expect(body.revokedAt).toBeGreaterThanOrEqual(before);
    expect(await row("action-sink")).toEqual({
      status: "revoked",
      revoked_at: body.revokedAt,
      revoked_by: "member-jordan",
    });
    // Revoking again keeps the first revoke time.
    const again = (await (await post(revoke, cookies["member-jordan"])).json()) as { revokedAt: number };
    expect(again.revokedAt).toBe(body.revokedAt);

    const restored = await post(
      JSON.stringify({ connectorId: "action-sink", status: "active" }),
      cookies["member-jordan"],
    );
    expect(restored.status).toBe(200);
    expect(await row("action-sink")).toEqual({ status: "active", revoked_at: null, revoked_by: null });
    // One audit row per change: the second revoke changed nothing.
    const { results } = await env.OPERATIONS_DB.prepare(
      `SELECT action, target_id, admin_principal_id FROM admin_audit WHERE target_type = 'connector' ORDER BY rowid`,
    ).all();
    expect(results).toEqual(
      ["connector.revoke", "connector.restore"].map((action) => ({ action, target_id: "action-sink", admin_principal_id: "member-jordan" })),
    );
  });

  it("validates its input and changes nothing on a bad request", async () => {
    for (const body of [
      "not json",
      "null",
      "[]",
      JSON.stringify({}),
      JSON.stringify({ connectorId: "action-sink" }),
      JSON.stringify({ status: "revoked" }),
      JSON.stringify({ connectorId: "action-sink", status: "disabled" }),
      JSON.stringify({ connectorId: "action-sink", status: "Revoked" }),
      JSON.stringify({ connectorId: "action-sink", status: "revoked", revokedBy: "member-maya" }),
      JSON.stringify({ connectorId: 7, status: "revoked" }),
      JSON.stringify({ connectorId: "../action-sink", status: "revoked" }),
      JSON.stringify({ connectorId: "x".repeat(200), status: "revoked" }),
    ]) {
      const response = await post(body, cookies["member-jordan"]);
      expect(response.status, body).toBe(400);
    }
    expect((await row("action-sink"))?.status).toBe("active");
  });

  it("refuses an unknown connector without creating a row", async () => {
    const response = await post(
      JSON.stringify({ connectorId: "github", status: "revoked" }),
      cookies["member-jordan"],
    );
    expect(response.status).toBe(404);
    expect(await row("github")).toBeNull();
  });

  it("only answers POST", async () => {
    const ctx = createExecutionContext();
    const response = await worker.fetch(
      new IncomingRequest(`https://brain.internal${PATH}`, { headers: { cookie: cookies["member-jordan"] } }),
      sessionEnv,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    expect(response.status).toBe(404);
  });
});
