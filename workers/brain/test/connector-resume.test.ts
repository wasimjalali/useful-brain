import {
  createExecutionContext,
  createMessageBatch,
  getQueueResult,
  waitOnExecutionContext,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it } from "vitest";

import { argumentFingerprint, gatedConnector, toolPolicy, type ApprovalBinding } from "../../../src/lib/agent/policy";
import { PROMPT_VERSION } from "../../../src/lib/answer/contract";
import {
  completeAgentRun,
  createAgentRun,
  decideApproval,
  upsertApproval,
} from "../../../src/lib/store/agent-runs";
import { setConnectorState, type ConnectorStatus } from "../../../src/lib/store/connector-states";
import { createPendingTurn, type OperationsDatabase } from "../../../src/lib/store/conversations";
import { loadTicketByKey } from "../../../src/lib/store/tickets";
import {
  DURABLE_RESUME_TOOLS,
  listRecoverableApprovalResumes,
  resumeApprovedAgentRun,
} from "../src/approval-resume";
import worker from "../src";
import { seedPersonas, seedPrincipals } from "./seed";
import { pendingTicketRun } from "./ticket-helpers";

const SEEDED = ["support-desk", "action-sink", "mcp-northwind"];
type TitleTool = "create_draft" | "mcp_create_ticket" | "action_sink_write";

afterEach(async () => {
  for (const id of SEEDED) {
    await env.OPERATIONS_DB.prepare(
      `INSERT INTO connector_states (connector_id, status, updated_at) VALUES (?, 'active', 0)
       ON CONFLICT(connector_id) DO UPDATE SET status = 'active', revoked_at = NULL, revoked_by = NULL`,
    ).bind(id).run();
  }
});

async function setState(connectorId: string, status: ConnectorStatus) {
  expect(
    await setConnectorState(env.OPERATIONS_DB, { connectorId, status, principalId: "principal-alice", now: Date.now() }),
  ).toMatchObject({ connectorId, status });
}

async function pendingRun(suffix: string, tool: TitleTool): Promise<{ runId: string; binding: ApprovalBinding }> {
  await seedPrincipals();
  const pending = await createPendingTurn(env.OPERATIONS_DB, {
    ownerPrincipalId: "principal-alice",
    requestId: `req-connector-${suffix}`,
    question: "Write through a connector",
    now: 300,
  });
  const runId = `run-connector-${suffix}`;
  await createAgentRun(env.OPERATIONS_DB, {
    runId,
    conversationId: pending.conversationId,
    principalId: "principal-alice",
    model: "phase5-faux",
    promptVersion: PROMPT_VERSION,
    corpusGenerationId: "gen-1",
    now: 301,
  });
  const fingerprint = argumentFingerprint({ title: "alpha" });
  await completeAgentRun(env.OPERATIONS_DB, {
    runId,
    status: "pending_approval",
    toolCalls: [{
      tool,
      argumentFingerprint: fingerprint,
      normalizedArguments: { title: "alpha" },
      redactedResult: "pending_approval",
      status: "pending_approval",
    }],
    now: 302,
  });
  const binding: ApprovalBinding = {
    principalId: "principal-alice",
    conversationId: pending.conversationId,
    tool,
    argumentFingerprint: fingerprint,
    idempotencyKey: `connector-${suffix}`,
    expiresAt: Date.now() + 60_000,
  };
  await upsertApproval(env.OPERATIONS_DB, runId, binding, "pending", Date.now());
  return { runId, binding };
}

function approve(runId: string, binding: ApprovalBinding) {
  return decideApproval(env.OPERATIONS_DB, {
    runId,
    storedBinding: binding,
    eventBinding: binding,
    decision: "approve",
    now: Date.now(),
  });
}

async function approvedRun(suffix: string, tool: TitleTool) {
  const run = await pendingRun(suffix, tool);
  expect(await approve(run.runId, run.binding)).toEqual({ resume: true, idempotencyKey: run.binding.idempotencyKey });
  return run;
}

async function outcome(runId: string, key: string) {
  const db = env.OPERATIONS_DB;
  const run = await db.prepare("SELECT status FROM agent_runs WHERE id = ?").bind(runId).first<{ status: string }>();
  const approval = await db.prepare("SELECT status FROM approvals WHERE idempotency_key = ?").bind(key).first<{ status: string }>();
  const call = await db
    .prepare("SELECT status, redacted_result FROM tool_calls WHERE run_id = ?")
    .bind(runId)
    .first<{ status: string; redacted_result: string }>();
  const effects = await db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM synthetic_mutating_effects WHERE idempotency_key = ?)
            + (SELECT COUNT(*) FROM idempotent_effects WHERE idempotency_key = ?)
            + (SELECT COUNT(*) FROM tickets WHERE idempotency_key = ?) AS n`,
    )
    .bind(key, key, key)
    .first<{ n: number }>();
  return { run: run?.status, approval: approval?.status, call, effects: effects?.n };
}

const REVOKED = {
  run: "failed",
  approval: "rejected",
  call: { status: "denied", redacted_result: "connector revoked" },
  effects: 0,
};

/** The operations database, counting batches and running `beforeBatch` before the first one. */
function hookedDb(beforeBatch: () => Promise<void> = async () => {}) {
  const db = env.OPERATIONS_DB;
  const seen = { batches: 0 };
  const wrapped: OperationsDatabase = {
    prepare: (query) => db.prepare(query),
    batch: async (statements) => {
      if (seen.batches++ === 0) {
        await beforeBatch();
      }
      return db.batch(statements as D1PreparedStatement[]);
    },
  };
  return { db: wrapped, seen };
}

async function deliver(runId: string, idempotencyKey: string, id: string) {
  const batch = createMessageBatch("useful-brain-approval-resume-development", [{
    id,
    timestamp: new Date(),
    attempts: 1,
    body: { runId, idempotencyKey },
  }]);
  const ctx = createExecutionContext();
  await worker.queue(batch, env, ctx);
  return getQueueResult(batch, ctx);
}

describe("tool policy connectors", () => {
  it("every durable resume tool names its connector, and each gated one has a seeded state row", async () => {
    for (const tool of DURABLE_RESUME_TOOLS) {
      const policy = toolPolicy(tool);
      expect(policy.risk, tool).not.toBe("read");
      expect(policy.connector, tool).toMatch(/^[a-z][a-z-]*$/);
      const connector = gatedConnector(tool);
      if (connector) {
        const row = await env.OPERATIONS_DB.prepare("SELECT status FROM connector_states WHERE connector_id = ?")
          .bind(connector)
          .first<{ status: string }>();
        expect(row?.status, tool).toBe("active");
      }
    }
    expect(gatedConnector("create_draft")).toBeNull();
    expect(gatedConnector("search_knowledge")).toBeNull();
  });
});

describe("approval resume with live connector state", () => {
  it("a connector revoked before resume rejects, denies and fails in one batch, and is acked", async () => {
    const { runId, binding } = await approvedRun("revoked", "mcp_create_ticket");
    await setState("mcp-northwind", "revoked");
    const { db, seen } = hookedDb();
    expect(await resumeApprovedAgentRun(db, { runId, idempotencyKey: binding.idempotencyKey })).toEqual({
      resumed: false,
      rejected: true,
    });
    expect(seen.batches).toBe(1);
    expect(await outcome(runId, binding.idempotencyKey)).toEqual(REVOKED);
    // A redelivery is acked and changes nothing, and the run isn't recoverable.
    expect((await deliver(runId, binding.idempotencyKey, "revoked-again")).explicitAcks).toEqual(["revoked-again"]);
    expect(await outcome(runId, binding.idempotencyKey)).toEqual(REVOKED);
    // Restoring the connector doesn't revive a failed run.
    await setState("mcp-northwind", "active");
    expect((await deliver(runId, binding.idempotencyKey, "revoked-restored")).explicitAcks).toEqual(["revoked-restored"]);
    expect(await outcome(runId, binding.idempotencyKey)).toEqual(REVOKED);
    const recoverable = await listRecoverableApprovalResumes(env.OPERATIONS_DB);
    expect(recoverable.some((message) => message.runId === runId)).toBe(false);
  });

  it("guards the ticket effect the same way", async () => {
    const run = await pendingTicketRun("connector-revoked");
    expect((await approve(run.runId, run.binding)).resume).toBe(true);
    await setState("support-desk", "revoked");
    expect((await deliver(run.runId, run.binding.idempotencyKey, "ticket-revoked")).explicitAcks).toEqual([
      "ticket-revoked",
    ]);
    expect(await loadTicketByKey(env.OPERATIONS_DB, run.binding.idempotencyKey)).toBeNull();
    expect(await outcome(run.runId, run.binding.idempotencyKey)).toEqual(REVOKED);
  });

  it("a missing state row fails closed", async () => {
    const { runId, binding } = await approvedRun("missing", "action_sink_write");
    await env.OPERATIONS_DB.prepare("DELETE FROM connector_states WHERE connector_id = 'action-sink'").run();
    expect((await deliver(runId, binding.idempotencyKey, "missing-row")).explicitAcks).toEqual(["missing-row"]);
    expect(await outcome(runId, binding.idempotencyKey)).toEqual(REVOKED);
  });

  it("an active connector proceeds", async () => {
    const { runId, binding } = await approvedRun("active", "action_sink_write");
    expect((await deliver(runId, binding.idempotencyKey, "active")).explicitAcks).toEqual(["active"]);
    const after = await outcome(runId, binding.idempotencyKey);
    expect(after).toMatchObject({ run: "completed", approval: "approved", call: { status: "ok" } });
    expect(after.effects).toBe(2);
  });

  it("a revoke that lands between the checks and the batch still blocks the effect", async () => {
    const { runId, binding } = await approvedRun("race-revoke", "mcp_create_ticket");
    const { db, seen } = hookedDb(() => setState("mcp-northwind", "revoked"));
    expect(await resumeApprovedAgentRun(db, { runId, idempotencyKey: binding.idempotencyKey })).toEqual({
      resumed: false,
      rejected: true,
    });
    expect(seen.batches).toBe(1);
    expect(await outcome(runId, binding.idempotencyKey)).toEqual(REVOKED);
  });

  it("a restore that lands between the checks and the batch completes once", async () => {
    const { runId, binding } = await approvedRun("race-restore", "mcp_create_ticket");
    await setState("mcp-northwind", "revoked");
    const { db, seen } = hookedDb(() => setState("mcp-northwind", "active"));
    expect(await resumeApprovedAgentRun(db, { runId, idempotencyKey: binding.idempotencyKey })).toEqual({
      resumed: true,
    });
    expect(seen.batches).toBe(1);
    const after = await outcome(runId, binding.idempotencyKey);
    expect(after).toMatchObject({ run: "completed", approval: "approved", call: { status: "ok" }, effects: 2 });
  });

  it("a tool with no connector on its policy is unaffected by connector state", async () => {
    const { runId, binding } = await approvedRun("internal", "create_draft");
    for (const id of SEEDED) {
      await setState(id, "revoked");
    }
    expect((await deliver(runId, binding.idempotencyKey, "internal")).explicitAcks).toEqual(["internal"]);
    expect(await outcome(runId, binding.idempotencyKey)).toMatchObject({ run: "completed", approval: "approved" });
  });
});

describe("approval event with live connector state", () => {
  it("approving through a revoked connector rejects the approval the same way", async () => {
    const { runId, binding } = await pendingRun("event-revoked", "mcp_create_ticket");
    await setState("mcp-northwind", "revoked");
    expect(await approve(runId, binding)).toEqual({ resume: false, reason: "connector revoked" });
    expect(await outcome(runId, binding.idempotencyKey)).toEqual(REVOKED);
    // A repeated event changes nothing.
    expect(await approve(runId, binding)).toEqual({ resume: false, reason: "approval is rejected" });
    expect(await outcome(runId, binding.idempotencyKey)).toEqual(REVOKED);
  });

  it("revoke and restore through the admin route: rejected while revoked, later approvals resume", async () => {
    await seedPrincipals();
    const admin = (await seedPersonas())["member-jordan"];
    const sessionEnv = { ...env, IDENTITY_MODE: "session", LOOPBACK_RUNTIME: "false", LOOPBACK_SUBJECT: "" };
    const post = async (status: ConnectorStatus) => {
      const ctx = createExecutionContext();
      const response = await worker.fetch(
        new Request("https://brain.internal/admin/connectors/state", {
          method: "POST",
          headers: { "content-type": "application/json", cookie: admin },
          body: JSON.stringify({ connectorId: "mcp-northwind", status }),
        }),
        sessionEnv,
        ctx,
      );
      await waitOnExecutionContext(ctx);
      expect(response.status).toBe(200);
    };
    await post("revoked");
    const blocked = await pendingRun("route-revoked", "mcp_create_ticket");
    expect(await approve(blocked.runId, blocked.binding)).toEqual({ resume: false, reason: "connector revoked" });
    await post("active");
    const later = await approvedRun("route-restored", "mcp_create_ticket");
    expect((await deliver(later.runId, later.binding.idempotencyKey, "route-restored")).explicitAcks).toEqual([
      "route-restored",
    ]);
    expect(await outcome(later.runId, later.binding.idempotencyKey)).toMatchObject({ run: "completed" });
    expect(await outcome(blocked.runId, blocked.binding.idempotencyKey)).toEqual(REVOKED);
  });

  it("an internal tool approves whatever the connector states are", async () => {
    for (const id of SEEDED) {
      await setState(id, "revoked");
    }
    const { runId, binding } = await pendingRun("event-internal", "create_draft");
    expect(await approve(runId, binding)).toEqual({ resume: true, idempotencyKey: binding.idempotencyKey });
  });
});
