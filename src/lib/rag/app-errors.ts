import type { QuestionLimit } from "../contracts/question-limits";

export type AppErrorCode =
  | "AUTH_REQUIRED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  /** The question's own file was removed or has run out. */
  | "FILE_GONE"
  | "RATE_LIMITED"
  /** The person's or the company's questions for today are used up. */
  | "DAILY_LIMIT"
  | "PROVIDER_TEMPORARY"
  | "VALIDATION_FAILED"
  | "INTERNAL_ERROR"
  | "CANCELLED";

/** The stored turn a failed persisted turn belongs to, so Retry stays in its conversation. */
export type FailedTurnRef = { conversationId: string; assistantMessageId: string };

export type PublicAppError = {
  code: AppErrorCode;
  message: string;
  retryable: boolean;
  turn?: FailedTurnRef;
  /** Set with DAILY_LIMIT. */
  limit?: QuestionLimit;
};

export type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: PublicAppError };

/** Shown when a server action call itself fails (offline, a deploy, a crash), so nothing was confirmed saved. */
export const ACTION_REJECTED_MESSAGE = "Couldn't save the change. Try again.";

/**
 * A rejected server action call as the failure result actions already answer with, so the screen shows it like any
 * other failure. The error is logged, never swallowed.
 */
export function rejectedAction(what: string, error: unknown): { ok: false; error: PublicAppError } {
  console.error(`${what}_rejected`, error);
  return { ok: false, error: { code: "INTERNAL_ERROR", message: ACTION_REJECTED_MESSAGE, retryable: true } };
}

/**
 * Opening a chat that is gone or belongs to someone else. Brain refuses both the same way, and this says something
 * true of each without telling which.
 */
export const CHAT_UNAVAILABLE_MESSAGE = "You can't open this chat. It was deleted or belongs to someone else.";

export class AppError extends Error implements PublicAppError {
  readonly code: AppErrorCode;
  readonly retryable: boolean;
  readonly turn?: FailedTurnRef;
  readonly limit?: QuestionLimit;

  constructor(code: AppErrorCode, message: string, retryable: boolean, turn?: FailedTurnRef, limit?: QuestionLimit) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.retryable = retryable;
    if (turn) {
      this.turn = turn;
    }
    if (limit) {
      this.limit = limit;
    }
  }
}

const DEFAULT_PUBLIC_ERROR: PublicAppError = {
  code: "INTERNAL_ERROR",
  message: "The request could not be completed.",
  retryable: false,
};

export function toPublicAppError(
  error: unknown,
  fallback: PublicAppError = DEFAULT_PUBLIC_ERROR,
): PublicAppError {
  if (error instanceof AppError) {
    return {
      code: error.code,
      message: error.message,
      retryable: error.retryable,
      ...(error.turn ? { turn: error.turn } : {}),
      ...(error.limit ? { limit: error.limit } : {}),
    };
  }

  if (error instanceof Error) {
    if (error.message.includes("AUTH_REQUIRED")) {
      return {
        code: "AUTH_REQUIRED",
        message: "Sign in to continue.",
        retryable: false,
      };
    }
    if (error.message.includes("FORBIDDEN")) {
      return {
        code: "FORBIDDEN",
        message: "You do not have permission to perform this action.",
        retryable: false,
      };
    }
  }

  return fallback;
}

export function actionSuccess<T>(data: T): ActionResult<T> {
  return { ok: true, data };
}

export function actionFailure(
  error: unknown,
  fallback?: PublicAppError,
): ActionResult<never> {
  return {
    ok: false,
    error: toPublicAppError(error, fallback),
  };
}
