"use server";

import { brainError, brainFetch } from "@/lib/cf/brain-client";
import {
  INVITE_REASONS,
  PEOPLE_CHANGE_REASONS,
  type CreateInviteRequest,
  type CreateInviteResponse,
  type CreateInviteResult,
  type InviteReason,
  type NewLinkResult,
  type PeopleChangeReason,
  type PeopleChangeResponse,
  type PeopleChangeResult,
  type SetAccessRequest,
  type SetRoleRequest,
} from "@/lib/contracts/people";
import { AppError, toPublicAppError } from "@/lib/rag/app-errors";

type BrainErrorBody = { code?: string; message?: string; reason?: string };

async function readBody(response: Response): Promise<{ payload: unknown; body: BrainErrorBody }> {
  const payload: unknown = await response.json().catch(() => null);
  return { payload, body: payload && typeof payload === "object" ? (payload as BrainErrorBody) : {} };
}

/**
 * brainJson's mapping for a failure the caller doesn't handle itself. One nobody can act on (internal, Brain
 * unavailable) says `failure`, never Brain's own text.
 */
function changeFailure(response: Response, payload: unknown, failure: string): AppError {
  const error = brainError(response.status, payload);
  return error.code === "INTERNAL_ERROR" || error.code === "PROVIDER_TEMPORARY"
    ? new AppError(error.code, failure, error.retryable)
    : error;
}

/** A 409 from Brain names why a People change was refused; its message is written for people. */
function refusal(body: BrainErrorBody): { code: string; message: string; reason?: PeopleChangeReason } {
  const reason = (PEOPLE_CHANGE_REASONS as readonly string[]).includes(body.reason ?? "")
    ? (body.reason as PeopleChangeReason)
    : undefined;
  return {
    code: "CONFLICT",
    message: typeof body.message === "string" ? body.message : "Something changed. Reload and try again.",
    reason,
  };
}

export async function createInviteAction(input: CreateInviteRequest): Promise<CreateInviteResult> {
  try {
    const response = await brainFetch("/admin/invites", {
      method: "POST",
      json: { email: input.email, role: input.role, department: input.department },
    });
    const { payload, body } = await readBody(response);
    if (response.ok) {
      return { ok: true, data: payload as CreateInviteResponse };
    }
    if (response.status === 400 && body.code === "VALIDATION_FAILED") {
      const reason = (INVITE_REASONS as readonly string[]).includes(body.reason ?? "")
        ? (body.reason as InviteReason)
        : undefined;
      return {
        ok: false,
        error: { code: "VALIDATION_FAILED", message: "Couldn't create the invite.", retryable: false, reason },
      };
    }
    throw changeFailure(response, payload, "Couldn't create the invite.");
  } catch (error) {
    return {
      ok: false,
      error: toPublicAppError(error, {
        code: "INTERNAL_ERROR",
        message: "Couldn't create the invite.",
        retryable: true,
      }),
    };
  }
}

async function peopleChange(path: string, method: string, json: unknown, failure: string): Promise<PeopleChangeResult> {
  try {
    const response = await brainFetch(path, { method, json });
    const { payload, body } = await readBody(response);
    if (response.ok) {
      const { changed, finished } = payload as PeopleChangeResponse;
      return { ok: true, changed: changed === true, ...(finished === undefined ? {} : { finished }) };
    }
    if (response.status === 409) {
      return { ok: false, error: refusal(body) };
    }
    throw changeFailure(response, payload, failure);
  } catch (error) {
    const { code, message } = toPublicAppError(error, { code: "INTERNAL_ERROR", message: failure, retryable: true });
    return { ok: false, error: { code, message } };
  }
}

const person = (id: string, change: string) => `/admin/people/${encodeURIComponent(id)}/${change}`;

export async function setRoleAction(personId: string, role: SetRoleRequest["role"]): Promise<PeopleChangeResult> {
  return peopleChange(person(personId, "role"), "PUT", { role } satisfies SetRoleRequest, "Couldn't change the role.");
}

export async function setAccessAction(personId: string, access: SetAccessRequest): Promise<PeopleChangeResult> {
  return peopleChange(
    person(personId, "access"),
    "PUT",
    { roles: access.roles, departments: access.departments } satisfies SetAccessRequest,
    "Couldn't save access.",
  );
}

export async function removePersonAction(personId: string): Promise<PeopleChangeResult> {
  return peopleChange(person(personId, "remove"), "POST", {}, "Couldn't remove them.");
}

export async function reenablePersonAction(personId: string): Promise<PeopleChangeResult> {
  return peopleChange(person(personId, "reenable"), "POST", {}, "Couldn't re-enable them.");
}

export async function erasePersonAction(personId: string): Promise<PeopleChangeResult> {
  return peopleChange(person(personId, "erase"), "POST", {}, "Couldn't erase their data. Try again.");
}

export async function revokeInviteAction(inviteId: string): Promise<PeopleChangeResult> {
  return peopleChange(`/admin/invites/${encodeURIComponent(inviteId)}`, "DELETE", undefined, "Couldn't revoke the invite.");
}

async function newLink(path: string, failure: string): Promise<NewLinkResult> {
  try {
    const response = await brainFetch(path, { method: "POST", json: {} });
    const { payload, body } = await readBody(response);
    if (response.ok) {
      return { ok: true, data: payload as CreateInviteResponse };
    }
    if (response.status === 409) {
      return { ok: false, error: refusal(body) };
    }
    throw changeFailure(response, payload, failure);
  } catch (error) {
    const { code, message } = toPublicAppError(error, { code: "INTERNAL_ERROR", message: failure, retryable: true });
    return { ok: false, error: { code, message } };
  }
}

export async function renewInviteAction(inviteId: string): Promise<NewLinkResult> {
  return newLink(`/admin/invites/${encodeURIComponent(inviteId)}/renew`, "Couldn't make a new link.");
}

export async function createResetLinkAction(personId: string): Promise<NewLinkResult> {
  return newLink(person(personId, "reset-link"), "Couldn't make a reset link.");
}
