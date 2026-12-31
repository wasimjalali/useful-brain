import type { DirectoryRecord } from "../../../../src/lib/auth/principal";
import { parseBoundedId } from "../../../../src/lib/cf/bounded-id";
import { writeOperationalLog } from "../../../../src/lib/cf/operational-log";
import { withRequestId } from "../../../../src/lib/cf/request-id";
import { WorkerForbiddenError, WorkerNotFoundError, WorkerValidationError } from "../../../../src/lib/cf/worker-errors";
import type { ConnectedApp, ConnectedAppsResponse } from "../../../../src/lib/contracts/connected-apps";
import { QUESTIONS_PER_PERSON } from "../../../../src/lib/contracts/question-limits";
import { connectedAppsOn, disconnectApp, listConnectedApps } from "../../../../src/lib/store/connected-apps";
import { limitsHold, personQuestionsToday } from "../../../../src/lib/store/question-counts";
import type { OperationsDatabase } from "../../../../src/lib/store/conversations";
import type { ConnectedAppsRuntime } from "../connected-apps/config";
import { decideConnectRequest, describeConnectRequest } from "../connected-apps/oauth";

async function readBody(request: Request): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new WorkerValidationError();
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new WorkerValidationError();
  }
  return body as Record<string, unknown>;
}

/** A person's own connected apps, or null while an admin has it off, for a service or where it can't run. */
export async function ownConnectedApps(
  db: OperationsDatabase,
  runtime: ConnectedAppsRuntime | null,
  principal: DirectoryRecord,
): Promise<ConnectedApp[] | null> {
  if (runtime === null || principal.kind !== "user") return null;
  // Side by side: `/shell` reads this on every page load.
  const [on, apps] = await Promise.all([connectedAppsOn(db), listConnectedApps(db, principal.id, Date.now())]);
  return on ? apps : null;
}

/**
 * A signed-in person's own connected apps: the link and list in Settings (with how many questions they asked today), the consent page and its answer, and
 * Disconnect. Always the caller, resolved from their session: view-as has no path here and an admin sees only their own.
 */
export async function handleConnectedAppsRoute(input: {
  request: Request;
  path: string;
  env: { OPERATIONS_DB: unknown; DEMO_MODE?: string; IDENTITY_MODE?: string };
  runtime: ConnectedAppsRuntime | null;
  principal: DirectoryRecord;
  requestId: string;
  started: number;
}): Promise<Response | null> {
  const { request, path, runtime, principal, requestId, started } = input;
  if (path !== "/connected-apps" && !path.startsWith("/connected-apps/")) {
    return null;
  }
  const db = input.env.OPERATIONS_DB as OperationsDatabase;
  const done = (operation: string, body: unknown): Response => {
    writeOperationalLog({ requestId, principalKind: principal.kind, operation, status: "ok", durationMs: Date.now() - started });
    const response = Response.json(body, { headers: withRequestId(new Headers(), requestId) });
    response.headers.set("cache-control", "no-store");
    return response;
  };

  if (path === "/connected-apps" && request.method === "GET") {
    const [apps, asked] = await Promise.all([
      ownConnectedApps(db, runtime, principal),
      limitsHold(input.env) ? personQuestionsToday(db, principal.id, started) : null,
    ]);
    const access = runtime && apps ? { url: runtime.resource, apps } : null;
    const questions = asked === null ? null : { asked, limit: QUESTIONS_PER_PERSON };
    return done("connected-apps", { access, questions } satisfies ConnectedAppsResponse);
  }
  const on = runtime !== null && principal.kind === "user" && (await connectedAppsOn(db));
  if (request.method !== "POST" || !on) {
    throw new WorkerNotFoundError();
  }
  const body = await readBody(request);
  if (path === "/connected-apps/disconnect") {
    await disconnectApp(db, {
      connectionId: parseBoundedId(body.id, "connection id"),
      principalId: principal.id,
      now: Date.now(),
    });
    return done("connected-app-disconnect", { ok: true });
  }
  if (typeof body.query !== "string") {
    throw new WorkerValidationError();
  }
  if (path === "/connected-apps/consent") {
    return done("connected-app-consent", await describeConnectRequest(runtime, principal, body.query, requestId));
  }
  if (path === "/connected-apps/decision") {
    if (typeof body.approve !== "boolean") {
      throw new WorkerValidationError();
    }
    // Someone else signed in on this browser since the page was shown: it named the other account.
    if (body.accountId !== principal.id) {
      throw new WorkerForbiddenError();
    }
    return done(
      "connected-app-decision",
      await decideConnectRequest(runtime, principal, { query: body.query, approve: body.approve, approvedAt: started }, requestId),
    );
  }
  throw new WorkerNotFoundError();
}
