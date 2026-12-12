import type { DirectoryRecord } from "../../../../src/lib/auth/principal";
import { parseBoundedId } from "../../../../src/lib/cf/bounded-id";
import { writeOperationalLog } from "../../../../src/lib/cf/operational-log";
import { withRequestId } from "../../../../src/lib/cf/request-id";
import { MAX_TURN_EVENTS, turnChannelName } from "../../../../src/lib/cf/turn-events";
import { WorkerValidationError } from "../../../../src/lib/cf/worker-errors";

/** The slice of the Brain env this route reads. */
export type TurnEventsEnv = {
  CONVERSATION: { getByName(name: string): { fetch(request: Request): Promise<Response> } };
};

type TurnEventsContext = {
  request: Request;
  path: string;
  env: TurnEventsEnv;
  principal: DirectoryRecord;
  requestId: string;
  started: number;
};

/**
 * GET /turns/:requestId/events?after=<seq>: the live steps of one of the
 * caller's turns as Server-Sent Events, stored steps first. The channel is
 * named by the authenticated principal and the request id, so a caller can
 * only ever open their own turns' channels (another person's request id opens
 * an empty channel of the caller's own). It serves new chats, follow-ups and
 * View as alike, and a reloaded page reattaches with the request id the
 * conversation view names. Returns null for any other path.
 */
export async function handleTurnEventsRoute(context: TurnEventsContext): Promise<Response | null> {
  const { request, path, env, principal, requestId, started } = context;
  const match = path.match(/^\/turns\/([^/]+)\/events$/);
  if (!match || request.method !== "GET") {
    return null;
  }
  const turnRequestId = parseBoundedId(match[1], "request id");
  const afterParam = new URL(request.url).searchParams.get("after");
  const after = afterParam === null ? 0 : Number(afterParam);
  if (!Number.isInteger(after) || after < 0 || after > MAX_TURN_EVENTS) {
    throw new WorkerValidationError();
  }
  const upstream = await env.CONVERSATION.getByName(turnChannelName(principal.id, turnRequestId)).fetch(
    new Request(`https://turn.internal/events?after=${after}`),
  );
  writeOperationalLog({
    requestId,
    principalKind: principal.kind,
    operation: "turn-events",
    status: upstream.ok ? "ok" : "error",
    durationMs: Date.now() - started,
  });
  const headers = withRequestId(new Headers(), requestId);
  headers.set("content-type", "text/event-stream; charset=utf-8");
  headers.set("cache-control", "no-store");
  return new Response(upstream.body, { status: upstream.status, headers });
}
