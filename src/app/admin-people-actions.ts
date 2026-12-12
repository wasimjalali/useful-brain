"use server";

import { brainFetch } from "@/lib/cf/brain-client";
import {
  INVITE_REASONS,
  PEOPLE_CHANGE_REASONS,
  type CreateInviteRequest,
  type CreateInviteResponse,
  type CreateInviteResult,
  type InviteReason,
  type PeopleChangeReason,
  type PeopleChangeResponse,
  type PeopleChangeResult,
  type RenewInviteResult,
  type SetAccessRequest,
  type SetRoleRequest,
} from "@/lib/contracts/people";
import { AppError, toPublicAppError } from "@/lib/rag/app-errors";

type BrainErrorBody = { code?: string; message?: string; reason?: string };

/**
 * Same code mapping as brainJson for every failure the caller doesn't handle itself.
 * An internal error says `failure` when given, never Brain's own text.
 */
function brainFailure(response: Response, body: BrainErrorBody, failure?: string): AppError {
  const code =
    body.code === "RATE_LIMITED"
      ? "RATE_LIMITED"
      : body.code === "FORBIDDEN"
        ? "FORBIDDEN"
        : body.code === "AUTH_REQUIRED"
          ? "AUTH_REQUIRED"
          : body.code === "NOT_FOUND"
            ? "NOT_FOUND"
            : body.code === "VALIDATION_FAILED"
              ? "VALIDATION_FAILED"
              : "INTERNAL_ERROR";
  const message =
    code === "INTERNAL_ERROR" && failure
      ? failure
      : typeof body.message === "string"
        ? body.message
        : "The request could not be completed.";
  return new AppError(code, message, response.status >= 500 || code === "RATE_LIMITED");
}

async function readBody(response: Response): Promise<{ payload: unknown; body: BrainErrorBody }> {
  const payload: unknown = await response.json().catch(() => null);
  return { payload, body: payload && typeof payload === "object" ? (payload as BrainErrorBody) : {} };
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
    throw brainFailure(response, body);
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
      return { ok: true, changed: (payload as PeopleChangeResponse).changed === true };
    }
    if (response.status === 409) {
      return { ok: false, error: refusal(body) };
    }
    throw brainFailure(response, body, failure);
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

export async function revokeInviteAction(inviteId: string): Promise<PeopleChangeResult> {
  return peopleChange(`/admin/invites/${encodeURIComponent(inviteId)}`, "DELETE", undefined, "Couldn't revoke the invite.");
}

export async function renewInviteAction(inviteId: string): Promise<RenewInviteResult> {
  try {
    const response = await brainFetch(`/admin/invites/${encodeURIComponent(inviteId)}/renew`, { method: "POST", json: {} });
    const { payload, body } = await readBody(response);
    if (response.ok) {
      return { ok: true, data: payload as CreateInviteResponse };
    }
    if (response.status === 409) {
      return { ok: false, error: refusal(body) };
    }
    throw brainFailure(response, body, "Couldn't make a new link.");
  } catch (error) {
    const { code, message } = toPublicAppError(error, {
      code: "INTERNAL_ERROR",
      message: "Couldn't make a new link.",
      retryable: true,
    });
    return { ok: false, error: { code, message } };
  }
}
