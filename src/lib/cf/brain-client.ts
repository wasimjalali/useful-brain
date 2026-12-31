import { getCloudflareContext } from "@opennextjs/cloudflare";
import { headers } from "next/headers";

import { parseQuestionLimit } from "@/lib/contracts/question-limits";
import { AppError, type FailedTurnRef } from "@/lib/rag/app-errors";
import {
  createBrainServiceRequest,
  type BrainService,
} from "@/lib/cf/service-binding-identity";

type CloudflareEnv = {
  BRAIN?: BrainService;
};

export async function brainFetch(
  path: string,
  init: { method?: string; json?: unknown } = {},
): Promise<Response> {
  let brain: BrainService | undefined;
  try {
    const { env } = await getCloudflareContext({ async: true });
    brain = (env as CloudflareEnv).BRAIN;
  } catch {
    brain = undefined;
  }
  if (!brain) {
    throw new AppError(
      "INTERNAL_ERROR",
      "Brain is not bound to this web worker.",
      true,
    );
  }
  const incoming = await headers();
  const incomingHeaders = new Headers();
  const assertion = incoming.get("cf-access-jwt-assertion");
  if (assertion) {
    incomingHeaders.set("cf-access-jwt-assertion", assertion);
  }
  const cookie = incoming.get("cookie");
  if (cookie) {
    incomingHeaders.set("cookie", cookie);
  }
  const requestId = incoming.get("x-request-id");
  if (requestId) {
    incomingHeaders.set("x-request-id", requestId);
  }
  const body = init.json === undefined ? null : JSON.stringify(init.json);
  return brain.fetch(
    createBrainServiceRequest({
      incomingHeaders,
      path,
      method: init.method ?? (body ? "POST" : "GET"),
      body,
    }),
  );
}

export async function brainJson<T>(
  path: string,
  init: { method?: string; json?: unknown } = {},
): Promise<T> {
  const response = await brainFetch(path, init);
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    throw brainError(response.status, payload);
  }
  return payload as T;
}

/** A failed Brain response (its status and parsed body, null when it wasn't JSON) as the app's error. */
export function brainError(status: number, payload: unknown): AppError {
  const record = payload && typeof payload === "object" ? (payload as { code?: string; message?: string }) : {};
  const code = record.code === "RATE_LIMITED"
    ? "RATE_LIMITED"
    : record.code === "DAILY_LIMIT"
      ? "DAILY_LIMIT"
    : record.code === "CANCELLED"
      ? "CANCELLED"
    : record.code === "VALIDATION_FAILED"
      ? "VALIDATION_FAILED"
      : record.code === "FORBIDDEN"
        ? "FORBIDDEN"
        : record.code === "AUTH_REQUIRED"
          ? "AUTH_REQUIRED"
          : record.code === "NOT_FOUND"
            ? "NOT_FOUND"
            : record.code === "FILE_GONE"
              ? "FILE_GONE"
              : record.code === "UNAVAILABLE"
                ? "PROVIDER_TEMPORARY"
                : "INTERNAL_ERROR";
  return new AppError(
    code,
    typeof record.message === "string" ? record.message : "The request could not be completed.",
    status >= 500 || code === "RATE_LIMITED" || code === "PROVIDER_TEMPORARY" || code === "CANCELLED",
    failedTurnRef((payload as { turn?: unknown } | null)?.turn),
    parseQuestionLimit((payload as { limit?: unknown } | null)?.limit),
  );
}

const MAX_TURN_REF_ID = 200;

/** Only two bounded id strings pass; anything else in the field is dropped. */
function failedTurnRef(value: unknown): FailedTurnRef | undefined {
  if (!value || typeof value !== "object") {
    return undefined;
  }
  const { conversationId, assistantMessageId } = value as Record<string, unknown>;
  const valid = (id: unknown): id is string =>
    typeof id === "string" && id.length > 0 && id.length <= MAX_TURN_REF_ID;
  return valid(conversationId) && valid(assistantMessageId)
    ? { conversationId, assistantMessageId }
    : undefined;
}
