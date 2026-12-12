import type { ActionResult } from "@/lib/rag/app-errors";
import type { GroundedAnswerResponse } from "@/lib/rag/grounded-answer";

import type { AskAction } from "./use-chat-turn";

const FAILED: ActionResult<never> = {
  ok: false,
  error: { code: "INTERNAL_ERROR", message: "The answer could not be generated.", retryable: true },
};

function isActionResult(value: unknown): value is ActionResult<GroundedAnswerResponse> {
  if (!value || typeof value !== "object") return false;
  const record = value as { ok?: unknown; data?: unknown; error?: unknown };
  if (record.ok === true) return record.data !== undefined;
  return record.ok === false && !!record.error && typeof record.error === "object";
}

/**
 * Asks through POST /api/turns (a route handler, so a running answer never
 * holds the page's server actions: Stop and feedback go out at once). The
 * result is the ask action's own; a reply that isn't one is a failure.
 */
export const postTurn: AskAction = async (input) => {
  let response: Response;
  try {
    response = await fetch("/api/turns", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
      cache: "no-store",
    });
  } catch {
    return FAILED;
  }
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  return isActionResult(body) ? body : FAILED;
};
