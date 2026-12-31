import { writeOperationalLog } from "../../../../src/lib/cf/operational-log";
import { withRequestId } from "../../../../src/lib/cf/request-id";
import { WorkerForbiddenError, WorkerNotFoundError, WorkerValidationError } from "../../../../src/lib/cf/worker-errors";
import { countActiveDocuments } from "../../../../src/lib/acl/access";
import { requireAdmin } from "../../../../src/lib/auth/admin";
import type { DirectoryRecord } from "../../../../src/lib/auth/principal";
import {
  isDepartment,
  isReadRole,
  ACCESS_DEPARTMENTS,
  ACCESS_ROLES,
  PEOPLE_QUERY_MAX,
  type CreateInviteResponse,
  type GroupsResponse,
  type OpenInvitesResponse,
  type PeopleChangeReason,
  type PeopleChangeResponse,
  type PeopleCountResponse,
  type PeopleResponse,
} from "../../../../src/lib/contracts/people";
import type { SqlExecutor } from "../../../../src/lib/store/corpus-d1";
import type { OperationsDatabase } from "../../../../src/lib/store/conversations";
import {
  createInvite,
  InviteActorForbiddenError,
  InviteRequestError,
  listOpenInvites,
  renewInvite,
  revokeInvite,
  type InviteChangeOutcome,
} from "../../../../src/lib/store/invites";
import { erasePerson } from "../../../../src/lib/store/erase-person";
import { createResetLink } from "../../../../src/lib/store/password-resets";
import {
  countPeople,
  listGroups,
  listPeople,
  reenablePerson,
  removePerson,
  setPersonAccess,
  setPersonRole,
  type PeopleChangeOutcome,
} from "../../../../src/lib/store/people";

import { refreshAutoPublishers } from "./admin-drive";

type PeopleEnv = { CORPUS_DB?: unknown; OPERATIONS_DB: unknown };

const ID_PATTERN = "[A-Za-z0-9][A-Za-z0-9._-]{0,127}";
const PERSON_CHANGE = new RegExp(`^/admin/people/(${ID_PATTERN})/(role|access|remove|reenable|erase)$`);
const PERSON_RESET_LINK = new RegExp(`^/admin/people/(${ID_PATTERN})/reset-link$`);
const INVITE_ITEM = new RegExp(`^/admin/invites/(${ID_PATTERN})$`);
const INVITE_RENEW = new RegExp(`^/admin/invites/(${ID_PATTERN})/renew$`);

const REFUSALS: Record<PeopleChangeReason | "stale", string> = {
  last_admin: "Keep at least one admin. Make someone else an admin first.",
  self: "You can't change your own role or remove yourself.",
  removed: "This person was removed. Re-enable them first.",
  not_removed: "This person isn't removed.",
  own_password: "Change your own password in Settings, Account.",
  invite_closed: "This invite was already accepted or revoked.",
  stale: "Something changed. Reload and try again.",
};

function json(body: unknown, requestId: string, status = 200): Response {
  const response = Response.json(body, { status, headers: withRequestId(new Headers(), requestId) });
  response.headers.set("cache-control", "no-store");
  return response;
}

function conflict(reason: PeopleChangeReason | "stale", requestId: string): Response {
  return json(
    {
      code: "CONFLICT",
      message: REFUSALS[reason],
      retryable: false,
      ...(reason === "stale" ? {} : { reason }),
      requestId,
    },
    requestId,
    409,
  );
}

async function readObject(request: Request): Promise<Record<string, unknown>> {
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

/** The search text, page start and role filter of `GET /admin/people`, or a 400. */
function pageParams(url: string): { query: string; offset: number; admins: boolean } {
  const params = new URL(url).searchParams;
  const query = (params.get("q") ?? "").trim();
  const offset = params.get("offset") ?? "0";
  const role = params.get("role");
  if (query.length > PEOPLE_QUERY_MAX || !/^\d{1,6}$/.test(offset) || (role !== null && role !== "admin")) {
    throw new WorkerValidationError("That search isn't valid.");
  }
  return { query, offset: Number(offset), admins: role === "admin" };
}

/** A list of distinct names from the access vocabulary, or a 400. */
function vocabularyList(value: unknown, isKnown: (name: unknown) => boolean, max: number): string[] {
  if (!Array.isArray(value) || value.length > max || !value.every(isKnown)) {
    throw new WorkerValidationError("Choose from the listed roles and departments.");
  }
  return [...new Set(value as string[])];
}

function changeResponse(outcome: PeopleChangeOutcome, requestId: string): Response {
  switch (outcome.status) {
    case "changed":
    case "unchanged":
      return json({ changed: outcome.status === "changed" } satisfies PeopleChangeResponse, requestId);
    case "refused":
      return conflict(outcome.reason, requestId);
    case "not_found":
      throw new WorkerNotFoundError();
    case "forbidden":
      throw new WorkerForbiddenError();
  }
}

function inviteRefusal(outcome: Exclude<InviteChangeOutcome, { status: "changed" }>, requestId: string): Response {
  switch (outcome.status) {
    case "closed":
      return conflict("invite_closed", requestId);
    case "not_found":
      throw new WorkerNotFoundError();
    case "forbidden":
      throw new WorkerForbiddenError();
  }
}

/**
 * People, groups and invites. Admin only (the /admin gate runs first; this checks again),
 * and every write is refused in the demo before it gets here. Returns null for paths it
 * does not own.
 */
export async function handleAdminPeopleRoute(input: {
  request: Request;
  path: string;
  env: PeopleEnv;
  principal: DirectoryRecord;
  requestId: string;
  started: number;
}): Promise<Response | null> {
  const { request, path, env, principal, requestId, started } = input;
  const method = request.method;
  const personChange = method !== "GET" ? PERSON_CHANGE.exec(path) : null;
  const resetLink = method === "POST" ? PERSON_RESET_LINK.exec(path) : null;
  const inviteItem = method === "DELETE" ? INVITE_ITEM.exec(path) : null;
  const inviteRenew = method === "POST" ? INVITE_RENEW.exec(path) : null;
  const owned =
    (method === "GET" &&
      (path === "/admin/people" ||
        path === "/admin/people/count" ||
        path === "/admin/groups" ||
        path === "/admin/invites")) ||
    (method === "POST" && path === "/admin/invites") ||
    (personChange !== null &&
      (method === (personChange[2] === "role" || personChange[2] === "access" ? "PUT" : "POST"))) ||
    resetLink !== null ||
    inviteItem !== null ||
    inviteRenew !== null;
  if (!owned) {
    return null;
  }
  requireAdmin(principal);
  const operations = env.OPERATIONS_DB as OperationsDatabase;
  const corpus = env.CORPUS_DB as SqlExecutor | undefined;
  const context = { actorId: principal.id, requestId };
  const done = (operation: string) =>
    writeOperationalLog({
      requestId,
      principalKind: principal.kind,
      operation,
      status: "ok",
      durationMs: Date.now() - started,
    });

  if (personChange?.[2] === "erase") {
    const { outcome, finished } = await erasePerson(operations, personChange[1], context);
    if (outcome.status !== "changed" && outcome.status !== "unchanged") {
      return changeResponse(outcome, requestId);
    }
    done("admin-person-erase");
    return json({ changed: outcome.status === "changed", finished } satisfies PeopleChangeResponse, requestId);
  }

  if (personChange) {
    const [, personId, change] = personChange;
    let outcome: PeopleChangeOutcome;
    if (change === "role") {
      const body = await readObject(request);
      if (body.role !== "admin" && body.role !== "member") {
        throw new WorkerValidationError("Choose admin or member.");
      }
      outcome = await setPersonRole(operations, { personId, role: body.role }, context);
    } else if (change === "access") {
      const body = await readObject(request);
      outcome = await setPersonAccess(
        operations,
        {
          personId,
          roles: vocabularyList(body.roles, isReadRole, ACCESS_ROLES.length),
          departments: vocabularyList(body.departments, isDepartment, ACCESS_DEPARTMENTS.length),
        },
        context,
      );
    } else if (change === "remove") {
      outcome = await removePerson(operations, personId, context);
    } else {
      outcome = await reenablePerson(operations, personId, context);
      if (outcome.status === "unchanged") {
        outcome = { status: "refused", reason: "not_removed" };
      }
    }
    if (change !== "access" && env.CORPUS_DB) {
      // A Drive folder stops publishing by itself with its admin. The change above is saved either way: if this
      // fails, the maintenance run does it within minutes.
      await refreshAutoPublishers(env.CORPUS_DB as SqlExecutor, env).catch(() =>
        writeOperationalLog({
          requestId,
          principalKind: principal.kind,
          operation: "drive-auto-publishers",
          status: "error",
          durationMs: Date.now() - started,
          errorCode: "REFRESH_FAILED",
        }),
      );
    }
    const response = changeResponse(outcome, requestId);
    done(`admin-person-${change}`);
    return response;
  }

  if (resetLink) {
    const outcome = await createResetLink(operations, resetLink[1], context);
    if (outcome.status !== "changed") {
      return changeResponse(outcome, requestId);
    }
    done("admin-person-reset-link");
    return json(outcome.link satisfies CreateInviteResponse, requestId, 201);
  }

  if (inviteItem) {
    const outcome = await revokeInvite(operations, inviteItem[1], context);
    if (outcome.status !== "changed") {
      return inviteRefusal(outcome, requestId);
    }
    done("admin-invite-revoke");
    return json({ changed: true } satisfies PeopleChangeResponse, requestId);
  }

  if (inviteRenew) {
    const outcome = await renewInvite(operations, inviteRenew[1], context);
    if (outcome.status !== "changed") {
      return inviteRefusal(outcome, requestId);
    }
    done("admin-invite-renew");
    return json(outcome.invite satisfies CreateInviteResponse, requestId, 201);
  }

  if (path === "/admin/invites" && method === "GET") {
    const invites = await listOpenInvites(operations);
    done("admin-invites");
    return json({ invites } satisfies OpenInvitesResponse, requestId);
  }

  if (path === "/admin/invites") {
    const body = await readObject(request);
    try {
      const invite: CreateInviteResponse = await createInvite(operations, {
        email: body.email,
        role: body.role,
        department: body.department,
        createdBy: principal.id,
        requestId,
      });
      done("admin-invite-create");
      return json(invite, requestId, 201);
    } catch (error) {
      if (error instanceof InviteActorForbiddenError) {
        throw new WorkerForbiddenError();
      }
      if (error instanceof InviteRequestError) {
        return json(
          {
            code: "VALIDATION_FAILED",
            message: error.message,
            retryable: false,
            reason: error.reason,
            requestId,
          },
          requestId,
          400,
        );
      }
      throw error;
    }
  }

  if (path === "/admin/people/count") {
    // The corpus total is admin-only, like this route; no member-facing count reads it.
    const [counts, documents] = await Promise.all([
      countPeople(operations),
      corpus ? countActiveDocuments(corpus, principal.id) : { activeDocuments: 0, uploadedDocuments: 0 },
    ]);
    done("admin-people-count");
    return json(
      { total: counts.total, enabledTotal: counts.enabled, ...documents } satisfies PeopleCountResponse,
      requestId,
    );
  }
  if (path === "/admin/people") {
    const view = await listPeople(operations, corpus, principal.id, pageParams(request.url));
    done("admin-people");
    return json(view satisfies PeopleResponse, requestId);
  }
  const groups = await listGroups(operations, corpus);
  done("admin-groups");
  return json({ groups } satisfies GroupsResponse, requestId);
}
