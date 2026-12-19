"use server";

import { redirect } from "next/navigation";

import { brainJson } from "@/lib/cf/brain-client";
import { actionFailure, actionSuccess, AppError, type ActionResult } from "@/lib/rag/app-errors";
import type { GroundedAnswerResponse } from "@/lib/rag/grounded-answer";

const MAX_QUESTION_LENGTH = 2000;

import type { WorkspaceIdentity } from "@/lib/contracts/shell";

export type { WorkspaceIdentity };

export async function askGroundedQuestion(input: {
  question: string;
  conversationId: string | null;
  requestId: string;
  assumePrincipal?: { userId: string; roles: string[]; departments: string[] } | null;
  /** Library "Ask about this": limits the first turn to one document. */
  scopeDocumentId?: string;
  /** Admin View as: a principals.id. Brain resolves the grants server-side. */
  assumePrincipalId?: string;
  /** Re-runs the saved question of this failed assistant message. */
  retryOfMessageId?: string;
}): Promise<ActionResult<GroundedAnswerResponse>> {
  const question = input.question.trim();

  if (input.retryOfMessageId) {
    try {
      return actionSuccess(
        await brainJson<GroundedAnswerResponse>("/turns", {
          method: "POST",
          json: { retryOfMessageId: input.retryOfMessageId, requestId: input.requestId },
        }),
      );
    } catch (error) {
      return actionFailure(error, {
        code: "INTERNAL_ERROR",
        message: "The answer couldn't be generated.",
        retryable: false,
      });
    }
  }

  if (!question) {
    return actionFailure(
      new AppError("VALIDATION_FAILED", "Enter a question to get an answer.", false),
    );
  }

  if (question.length > MAX_QUESTION_LENGTH) {
    return actionFailure(
      new AppError(
        "VALIDATION_FAILED",
        `That question is too long. Keep it under ${MAX_QUESTION_LENGTH} characters.`,
        false,
      ),
    );
  }

  try {
    return actionSuccess(
      await brainJson<GroundedAnswerResponse>("/turns", {
        method: "POST",
        json: {
          question,
          conversationId: input.conversationId ?? undefined,
          requestId: input.requestId,
          assumePrincipal: input.assumePrincipal ?? undefined,
          scopeDocumentId: input.scopeDocumentId,
          assumePrincipalId: input.assumePrincipalId,
        },
      }),
    );
  } catch (error) {
    return actionFailure(error, {
      code: "INTERNAL_ERROR",
      message: "The answer couldn't be generated.",
      retryable: false,
    });
  }
}

export async function cancelGroundedQuestionAction(
  requestId: string,
): Promise<ActionResult<{ conversationId: string }>> {
  try {
    return actionSuccess(
      await brainJson<{ conversationId: string }>("/cancel", {
        method: "POST",
        json: { requestId },
      }),
    );
  } catch (error) {
    return actionFailure(error, {
      code: "INTERNAL_ERROR",
      message: "The answer could not be stopped.",
      retryable: true,
    });
  }
}

export async function deleteConversationAction(conversationId: string) {
  try {
    await brainJson(`/conversations/${conversationId}`, { method: "DELETE" });
    return actionSuccess(null);
  } catch (error) {
    return actionFailure(error, {
      code: "INTERNAL_ERROR",
      message: "The conversation could not be deleted.",
      retryable: true,
    });
  }
}

export async function signOutAction() {
  try {
    await brainJson("/auth/logout", { method: "POST", json: {} });
  } catch {
    // Browser cookie is cleared below either way.
  }
  const { cookies } = await import("next/headers");
  const { SESSION_COOKIE_NAME } = await import("@/lib/auth/session-cookie");
  const jar = await cookies();
  jar.delete(SESSION_COOKIE_NAME);
  redirect("/login");
}
