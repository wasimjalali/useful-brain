import { BRAIN_KNOWLEDGE_UNAVAILABLE } from "../agent/host-grounding";
import type { FailedTurnRef } from "../rag/app-errors";
import { AccessJwtError, AccessJwtUnavailable } from "../auth/access-jwt";
import { IdentityConfigError } from "../auth/identity-mode";
import { PrincipalResolutionError } from "../auth/principal";
import {
  AuthInvalidCredentialsError,
  AuthRateLimitedError,
  AuthValidationError,
  SessionRequiredError,
} from "../auth/session-errors";
import { IngestQueueMessageError } from "../ingest/queue-message";
import { BoundedIdError } from "./bounded-id";
import { CHAT_FILE_GONE_MESSAGE } from "../contracts/chat-files";
import type { QuestionLimit } from "../contracts/question-limits";
import { QuestionLimitError } from "../store/question-counts";
import { UnsignedPrincipalError } from "./service-binding-identity";
import { StartupConfigError } from "./startup";

export class WorkerValidationError extends Error {
  constructor(message = "The request is invalid.") {
    super(message);
    this.name = "WorkerValidationError";
  }
}

export class WorkerForbiddenError extends Error {
  constructor() {
    super("FORBIDDEN");
    this.name = "WorkerForbiddenError";
  }
}

export class WorkerNotFoundError extends Error {
  constructor() {
    super("NOT_FOUND");
    this.name = "WorkerNotFoundError";
  }
}

/** A question's own file can't be used. Says the same for one that never was theirs. */
export class WorkerFileGoneError extends Error {
  constructor() {
    super("FILE_GONE");
    this.name = "WorkerFileGoneError";
  }
}

export class WorkerBusyError extends Error {
  constructor(message = "An answer is already in progress.") {
    super(message);
    this.name = "WorkerBusyError";
  }
}

export class WorkerCancelledError extends Error {
  constructor() {
    super("The answer was stopped.");
    this.name = "WorkerCancelledError";
  }
}

/**
 * Retrieval failed for this turn (backend error or search timeout), or an
 * ephemeral turn's run aborted (model error or exhausted wall-time budget).
 * Never a refusal: the client sees the deterministic availability message
 * and may retry.
 */
export class WorkerUnavailableError extends Error {
  constructor() {
    super(BRAIN_KNOWLEDGE_UNAVAILABLE);
    this.name = "WorkerUnavailableError";
  }
}

const failedTurns = new WeakMap<object, FailedTurnRef>();

/**
 * Tags a persisted-turn failure with its owner's conversation and failed
 * assistant message. Only the error response reads the tag; the error keeps
 * its class, so callers still match it with instanceof.
 */
export function markFailedTurn<T>(error: T, turn: FailedTurnRef): T {
  if (typeof error === "object" && error !== null) {
    failedTurns.set(error, { conversationId: turn.conversationId, assistantMessageId: turn.assistantMessageId });
  }
  return error;
}

type WorkerErrorCode =
  | "AUTH_REQUIRED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "FILE_GONE"
  | "UNAVAILABLE"
  | "VALIDATION_FAILED"
  | "INTERNAL_ERROR"
  | "RATE_LIMITED"
  | "DAILY_LIMIT"
  | "CANCELLED";

export type PublicWorkerError = {
  code: WorkerErrorCode;
  message: string;
  retryable: boolean;
  requestId: string;
  turn?: FailedTurnRef;
  /** Set with DAILY_LIMIT. */
  limit?: QuestionLimit;
};

const HOST_LEAK = /https?:\/\/|:\d{2,5}|cloudflareaccess\.com|127\.0\.0\.1/i;

export function toPublicWorkerError(error: unknown, requestId: string): PublicWorkerError {
  if (error instanceof WorkerForbiddenError) {
    return {
      code: "FORBIDDEN",
      message: "You cannot access that resource.",
      retryable: false,
      requestId,
    };
  }
  if (error instanceof WorkerNotFoundError) {
    return {
      code: "NOT_FOUND",
      message: "That resource was not found.",
      retryable: false,
      requestId,
    };
  }
  if (error instanceof WorkerFileGoneError) {
    return { code: "FILE_GONE", message: CHAT_FILE_GONE_MESSAGE, retryable: false, requestId };
  }
  if (error instanceof SessionRequiredError) {
    return {
      code: "AUTH_REQUIRED",
      message: "Sign in to continue.",
      retryable: false,
      requestId,
    };
  }
  if (error instanceof AuthInvalidCredentialsError) {
    return {
      code: "AUTH_REQUIRED",
      message: error.message,
      retryable: false,
      requestId,
    };
  }
  if (error instanceof AuthValidationError) {
    return {
      code: "VALIDATION_FAILED",
      message: error.message,
      retryable: false,
      requestId,
    };
  }
  if (error instanceof AuthRateLimitedError) {
    return {
      code: "RATE_LIMITED",
      message: error.message,
      retryable: true,
      requestId,
    };
  }
  if (error instanceof QuestionLimitError) {
    return { code: "DAILY_LIMIT", message: error.message, retryable: false, requestId, limit: error.limit };
  }
  if (error instanceof WorkerBusyError) {
    return {
      code: "RATE_LIMITED",
      message: "An answer is already in progress.",
      retryable: true,
      requestId,
    };
  }
  if (error instanceof WorkerCancelledError) {
    return {
      code: "CANCELLED",
      message: "The answer was stopped.",
      retryable: true,
      requestId,
    };
  }
  if (error instanceof WorkerUnavailableError) {
    return {
      code: "UNAVAILABLE",
      message: BRAIN_KNOWLEDGE_UNAVAILABLE,
      retryable: true,
      requestId,
    };
  }
  if (error instanceof AccessJwtUnavailable) {
    return {
      code: "UNAVAILABLE",
      message: "Identity verification is temporarily unavailable.",
      retryable: true,
      requestId,
    };
  }
  if (
    error instanceof AccessJwtError ||
    error instanceof PrincipalResolutionError ||
    error instanceof UnsignedPrincipalError
  ) {
    return {
      code: "AUTH_REQUIRED",
      message: "Sign in to continue.",
      retryable: false,
      requestId,
    };
  }
  if (
    error instanceof BoundedIdError ||
    error instanceof IngestQueueMessageError ||
    error instanceof WorkerValidationError
  ) {
    return {
      code: "VALIDATION_FAILED",
      message: "The request is invalid.",
      retryable: false,
      requestId,
    };
  }
  if (error instanceof StartupConfigError || error instanceof IdentityConfigError) {
    return {
      code: "INTERNAL_ERROR",
      message: "The worker is not configured to serve this environment.",
      retryable: false,
      requestId,
    };
  }
  return {
    code: "INTERNAL_ERROR",
    message: "The request could not be completed.",
    retryable: false,
    requestId,
  };
}

export function workerErrorResponse(error: unknown, requestId: string): Response {
  const body = toPublicWorkerError(error, requestId);
  if (HOST_LEAK.test(body.message)) {
    body.message = "The request could not be completed.";
    body.code = "INTERNAL_ERROR";
  }
  const turn = typeof error === "object" && error !== null ? failedTurns.get(error) : undefined;
  if (turn) {
    body.turn = turn;
  }
  const status =
    body.code === "AUTH_REQUIRED" || body.code === "FORBIDDEN"
      ? 401
      : body.code === "UNAVAILABLE"
        ? 503
        : body.code === "VALIDATION_FAILED"
          ? 400
          : body.code === "RATE_LIMITED" || body.code === "DAILY_LIMIT"
            ? 429
            : body.code === "CANCELLED"
              ? 409
          : 500;
  return Response.json(body, {
    status: body.code === "FORBIDDEN" ? 403 : body.code === "NOT_FOUND" || body.code === "FILE_GONE" ? 404 : status,
    headers: { "x-request-id": requestId },
  });
}
