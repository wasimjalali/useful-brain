import { Type, type Static, type TSchema } from "typebox";
import Value from "typebox/value";

import { parseBoundedId, parseMutatingIdempotencyKey } from "../../../src/lib/cf/bounded-id";
import { CreateTicketParams } from "../../../src/lib/contracts/approvals";
import { argumentFingerprint, gatedConnector, policyGateway } from "../../../src/lib/agent/policy";
import { expireApproval, loadAgentReplay } from "../../../src/lib/store/agent-runs";
import { CONNECTOR_ACTIVE, CONNECTOR_REVOKED_RESULT } from "../../../src/lib/store/connector-states";
import type { OperationsDatabase } from "../../../src/lib/store/conversations";

export type ApprovalResumeMessage = {
  runId: string;
  idempotencyKey: string;
};

export function parseApprovalResumeMessage(value: unknown): ApprovalResumeMessage {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("approval resume message is invalid");
  }
  const message = value as Record<string, unknown>;
  if (
    Object.keys(message).length !== 2 ||
    typeof message.runId !== "string" ||
    typeof message.idempotencyKey !== "string"
  ) {
    throw new Error("approval resume message must contain identifiers only");
  }
  return {
    runId: parseBoundedId(message.runId, "run id"),
    idempotencyKey: parseMutatingIdempotencyKey(message.idempotencyKey),
  };
}

const TitleParams = Type.Object({ title: Type.String({ minLength: 1 }) }, { additionalProperties: false });

/** Per-tool argument schema the durable resume dispatcher accepts. */
const DURABLE_RESUME_SCHEMAS: Record<string, TSchema> = {
  create_draft: TitleParams,
  action_sink_write: TitleParams,
  mcp_create_ticket: TitleParams,
  create_ticket: CreateTicketParams,
};

export const DURABLE_RESUME_TOOLS = new Set(Object.keys(DURABLE_RESUME_SCHEMAS));

function assertSupportedArguments(tool: string, value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("approved tool arguments are invalid");
  }
  const schema = Object.hasOwn(DURABLE_RESUME_SCHEMAS, tool) ? DURABLE_RESUME_SCHEMAS[tool] : undefined;
  if (!schema || !Value.Check(schema, value)) {
    throw new Error("approved tool is not supported by the durable resume dispatcher");
  }
  return value as Record<string, unknown>;
}

export async function resumeApprovedAgentRun(
  db: OperationsDatabase,
  payload: ApprovalResumeMessage,
  now = Date.now(),
): Promise<ResumeResult> {
  const { runId, idempotencyKey } = parseApprovalResumeMessage(payload);
  const run = await loadAgentReplay(db, runId);
  if (!run) {
    throw new Error("approved agent run was not found");
  }
  if (run.status === "completed") {
    if (run.approval?.idempotencyKey !== idempotencyKey) {
      throw new Error("completed run does not match the resume key");
    }
    return { resumed: false, duplicate: true };
  }
  if (run.status === "failed" && run.approval?.status === "expired") {
    return { resumed: false, expired: true };
  }
  // A redelivery after the connector-revoked failure path: already terminal.
  if (run.status === "failed" && run.approval?.status === "rejected" && run.approval.idempotencyKey === idempotencyKey) {
    return { resumed: false, rejected: true };
  }
  if (run.status !== "pending_approval" || !run.approval) {
    throw new Error("agent run is not pending an approval");
  }
  if (
    run.approval.runId !== runId ||
    run.approval.status !== "approved" ||
    run.approval.idempotencyKey !== idempotencyKey
  ) {
    throw new Error("approval is not valid for this run");
  }
  const pendingCalls = run.toolCalls.filter((call) => call.status === "pending_approval");
  if (pendingCalls.length !== 1) {
    throw new Error("agent run must have exactly one pending tool call");
  }
  const call = pendingCalls[0];
  const args = assertSupportedArguments(call.tool, call.normalizedArguments);
  if (
    call.tool !== run.approval.tool ||
    call.argumentFingerprint !== run.approval.argumentFingerprint ||
    argumentFingerprint(args) !== run.approval.argumentFingerprint
  ) {
    throw new Error("pending tool call does not match its approval");
  }
  // Expired, or its requester was removed since approving: the action never runs.
  const requesterRemoved = await db
    .prepare(`SELECT 1 AS removed FROM auth_users WHERE id = ? AND disabled_at IS NOT NULL`)
    .bind(run.principalId)
    .first<{ removed: number }>();
  if (now > run.approval.expiresAt || requesterRemoved) {
    await expireApproval(db, {
      runId,
      storedBinding: run.approval,
      // A removed requester's approval ends as if its window had passed.
      now: requesterRemoved ? Math.max(now, run.approval.expiresAt + 1) : now,
    });
    return { resumed: false, expired: true };
  }
  const policy = policyGateway({
    tool: call.tool,
    principal: { id: run.principalId },
    conversationId: run.conversationId,
    args,
    idempotencyKey,
    now,
    approval: run.approval,
  });
  if (policy.action !== "allow") {
    throw new Error(policy.action === "deny" ? policy.reason : "approval is still pending");
  }

  return commitApprovedResumeWrites(db, {
    runId,
    idempotencyKey,
    tool: call.tool,
    toolCallId: call.id,
    args,
    now,
  });
}

const STILL_APPROVED_RESUME = `EXISTS (
  SELECT 1 FROM agent_runs r
  JOIN approvals a ON a.run_id = r.id
  WHERE r.id = ?
    AND r.status = 'pending_approval'
    AND a.status = 'approved'
    AND a.idempotency_key = ?
    AND a.expires_at >= ?
)`;

type ResumeResult = { resumed: boolean; duplicate?: boolean; expired?: boolean; rejected?: boolean };

/** The tool call bound to `?` (id, run id, result) was denied by the failure path. */
const REVOKED_DENIAL = `EXISTS (
  SELECT 1 FROM tool_calls
  WHERE id = ? AND run_id = ? AND status = 'denied' AND redacted_result = ?
)`;

/**
 * Commits an approved resume as one `db.batch`, so it ends in exactly one of
 * completed or failed.
 *
 * Every success statement carries `STILL_APPROVED_RESUME` and, for a tool with
 * a connector, `CONNECTOR_ACTIVE`, so the live state check and the effect are
 * one transaction. When the connector isn't active (revoked or missing), the
 * failure statements in the same batch reject the approval, deny the tool call
 * and fail the run instead.
 *
 * This is atomic only while the effect is a row in operations D1, as every
 * durable tool's effect is today. A tool whose effect is a real external write
 * needs its own design for the gap between the check and the call.
 */
export async function commitApprovedResumeWrites(
  db: OperationsDatabase,
  input: {
    runId: string;
    idempotencyKey: string;
    tool: string;
    toolCallId: string;
    args: Record<string, unknown>;
    now: number;
  },
): Promise<ResumeResult> {
  const { runId, idempotencyKey, tool, toolCallId, args, now } = input;
  const connector = gatedConnector(tool);
  const guard = connector ? `${STILL_APPROVED_RESUME} AND ${CONNECTOR_ACTIVE}` : STILL_APPROVED_RESUME;
  const guardBinds: unknown[] = connector ? [runId, idempotencyKey, now, connector] : [runId, idempotencyKey, now];
  const argsJson = JSON.stringify(args);
  const isTicket = tool === "create_ticket";
  const ticketArgs = isTicket ? (assertSupportedArguments(tool, args) as Static<typeof CreateTicketParams>) : null;
  // The ticket number is assigned by the insert, so its result is built in SQL.
  const resultSql = isTicket
    ? `json_object('resumed', json('true'), 'tool', ?, 'ticketId', 'SUP-' || (SELECT seq FROM tickets WHERE idempotency_key = ?))`
    : `?`;
  const resultBinds: unknown[] = isTicket
    ? [tool, idempotencyKey]
    : [JSON.stringify({ resumed: true, tool })];
  const effectStatement = ticketArgs
    ? db
        .prepare(
          `INSERT INTO tickets (
             idempotency_key, run_id, principal_id, desk, priority, customer, subject, created_at
           ) SELECT ?, ?, r.principal_id, ?, ?, ?, ?, ?
           FROM agent_runs r
           WHERE r.id = ? AND ${guard}
           ON CONFLICT(idempotency_key) DO NOTHING`,
        )
        .bind(
          idempotencyKey,
          runId,
          ticketArgs.desk,
          ticketArgs.priority,
          ticketArgs.customer,
          ticketArgs.subject,
          now,
          runId,
          ...guardBinds,
        )
    : db
        .prepare(
          `INSERT INTO synthetic_mutating_effects (
             idempotency_key, tool, normalized_arguments_json, created_at
           ) SELECT ?, ?, ?, ?
           WHERE ${guard}
           ON CONFLICT(idempotency_key) DO NOTHING`,
        )
        .bind(idempotencyKey, tool, argsJson, now, ...guardBinds);
  const statements = [
    effectStatement,
    db
      .prepare(
        `INSERT INTO idempotent_effects (
           idempotency_key, status, result_json, created_at, updated_at
         ) SELECT ?, 'completed', ${resultSql}, ?, ?
         WHERE ${guard}
         ON CONFLICT(idempotency_key) DO UPDATE SET
           status = 'completed', result_json = excluded.result_json,
           updated_at = excluded.updated_at
         WHERE ${guard}`,
      )
      .bind(idempotencyKey, ...resultBinds, now, now, ...guardBinds, ...guardBinds),
    db
      .prepare(
        `UPDATE tool_calls SET status = 'ok', redacted_result = ${resultSql}
         WHERE id = ? AND run_id = ? AND status = 'pending_approval'
           AND ${guard}`,
      )
      .bind(...resultBinds, toolCallId, runId, ...guardBinds),
    db
      .prepare(
        `UPDATE agent_runs SET status = 'completed', updated_at = ?
         WHERE id = ? AND status = 'pending_approval'
           AND ${guard}`,
      )
      .bind(now, runId, ...guardBinds),
  ];
  if (connector) {
    // Failure path. When the success statements ran, the run is completed and
    // none of these match. The tool call is denied first, while the approval
    // still reads approved; the approval and run then key off that denial.
    statements.push(
      db
        .prepare(
          `UPDATE tool_calls SET status = 'denied', redacted_result = ?
           WHERE id = ? AND run_id = ? AND status = 'pending_approval'
             AND ${STILL_APPROVED_RESUME} AND NOT ${CONNECTOR_ACTIVE}`,
        )
        .bind(CONNECTOR_REVOKED_RESULT, toolCallId, runId, runId, idempotencyKey, now, connector),
      db
        .prepare(
          `UPDATE approvals SET status = 'rejected'
           WHERE idempotency_key = ? AND run_id = ? AND status = 'approved'
             AND ${STILL_APPROVED_RESUME} AND ${REVOKED_DENIAL}`,
        )
        .bind(idempotencyKey, runId, runId, idempotencyKey, now, toolCallId, runId, CONNECTOR_REVOKED_RESULT),
      db
        .prepare(
          `UPDATE agent_runs SET status = 'failed', updated_at = ?
           WHERE id = ? AND status = 'pending_approval'
             AND EXISTS (
               SELECT 1 FROM approvals
               WHERE run_id = ? AND idempotency_key = ? AND status = 'rejected'
             )
             AND ${REVOKED_DENIAL}`,
        )
        .bind(now, runId, runId, idempotencyKey, toolCallId, runId, CONNECTOR_REVOKED_RESULT),
    );
  }
  await db.batch(statements);
  const after = await loadAgentReplay(db, runId);
  if (after?.status === "completed") {
    return { resumed: true };
  }
  if (after?.status === "failed" && after.approval?.status === "expired") {
    return { resumed: false, expired: true };
  }
  if (after?.status === "failed" && after.approval?.status === "rejected") {
    return { resumed: false, rejected: true };
  }
  throw new Error("approved resume could not complete");
}

export async function listRecoverableApprovalResumes(
  db: OperationsDatabase,
  limit = 20,
): Promise<ApprovalResumeMessage[]> {
  const bounded = Math.max(1, Math.min(limit, 20));
  const rows = await db
    .prepare(
      `SELECT a.run_id AS run_id, a.idempotency_key AS idempotency_key
       FROM approvals a
       JOIN agent_runs r ON r.id = a.run_id
       WHERE a.status = 'approved'
         AND r.status = 'pending_approval'
         AND a.run_id IS NOT NULL
         AND a.expires_at >= ?
       ORDER BY a.created_at ASC
       LIMIT ?`,
    )
    .bind(Date.now(), bounded)
    .all<{ run_id: string; idempotency_key: string }>();
  return rows.results.map((row) =>
    parseApprovalResumeMessage({
      runId: row.run_id,
      idempotencyKey: row.idempotency_key,
    }),
  );
}

async function expireOverdueApprovalResumes(
  db: OperationsDatabase,
  now = Date.now(),
  limit = 20,
): Promise<number> {
  const bounded = Math.max(1, Math.min(limit, 20));
  const rows = await db
    .prepare(
      `SELECT a.run_id AS run_id, a.principal_id AS principal_id, a.conversation_id AS conversation_id,
              a.tool AS tool, a.argument_fingerprint AS argument_fingerprint,
              a.idempotency_key AS idempotency_key, a.expires_at AS expires_at
       FROM approvals a
       JOIN agent_runs r ON r.id = a.run_id
       WHERE a.status = 'approved'
         AND r.status = 'pending_approval'
         AND a.expires_at < ?
       ORDER BY a.created_at ASC
       LIMIT ?`,
    )
    .bind(now, bounded)
    .all<{
      run_id: string;
      principal_id: string;
      conversation_id: string;
      tool: string;
      argument_fingerprint: string;
      idempotency_key: string;
      expires_at: number;
    }>();
  for (const row of rows.results) {
    await expireApproval(db, {
      runId: row.run_id,
      storedBinding: {
        principalId: row.principal_id,
        conversationId: row.conversation_id,
        tool: row.tool,
        argumentFingerprint: row.argument_fingerprint,
        idempotencyKey: row.idempotency_key,
        expiresAt: row.expires_at,
      },
      now,
    });
  }
  return rows.results.length;
}

export async function replayRecoverableApprovalResumes(
  db: OperationsDatabase,
  enqueue: (message: ApprovalResumeMessage) => Promise<void>,
  limit = 20,
): Promise<{ enqueued: number }> {
  const messages = await listRecoverableApprovalResumes(db, limit);
  for (const message of messages) {
    await enqueue(message);
  }
  return { enqueued: messages.length };
}

export async function enqueueRecoverableApprovalResumes(
  db: OperationsDatabase,
  queue: { send(message: ApprovalResumeMessage): Promise<unknown> },
  limit = 20,
): Promise<{ enqueued: number }> {
  await expireOverdueApprovalResumes(db, Date.now(), limit);
  return replayRecoverableApprovalResumes(db, async (message) => {
    await queue.send(message);
  }, limit);
}
