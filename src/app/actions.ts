"use server";


import { brainJson } from "@/lib/cf/brain-client";
import type { AskInput, ConversationTitle, TurnRequestBody } from "@/lib/contracts/chat";
import { actionFailure, actionSuccess, AppError, type ActionResult } from "@/lib/rag/app-errors";
import type { GroundedAnswerResponse } from "@/lib/rag/grounded-answer";

const MAX_QUESTION_LENGTH = 2000;

import type { WorkspaceIdentity } from "@/lib/contracts/shell";

export type { WorkspaceIdentity };

export async function askGroundedQuestion(input: AskInput): Promise<ActionResult<GroundedAnswerResponse>> {
  const question = input.question.trim();

  if (input.retryOfMessageId) {
    try {
      return actionSuccess(
        await brainJson<GroundedAnswerResponse>("/turns", {
          method: "POST",
          json: { retryOfMessageId: input.retryOfMessageId, requestId: input.requestId } satisfies TurnRequestBody,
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
          chatFileId: input.chatFileId,
          assumePrincipalId: input.assumePrincipalId,
          // A View as answer reads no earlier turns, so there's no place in the chat to name.
          repeatOfMessageId: input.assumePrincipalId ? undefined : input.repeatOfMessageId,
        } satisfies TurnRequestBody,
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
): Promise<ActionResult<{ conversationId: string; runId: string }>> {
  try {
    return actionSuccess(
      await brainJson<{ conversationId: string; runId: string }>("/cancel", {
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

export async function renameConversationAction(
  conversationId: string,
  title: string,
): Promise<ActionResult<ConversationTitle>> {
  try {
    return actionSuccess(
      await brainJson<ConversationTitle>(`/conversations/${encodeURIComponent(conversationId)}`, {
        method: "PATCH",
        json: { title } satisfies ConversationTitle,
      }),
    );
  } catch (error) {
    return actionFailure(error, {
      code: "INTERNAL_ERROR",
      message: "Couldn't rename the chat. Try again.",
      retryable: true,
    });
  }
}

export async function deleteConversationAction(conversationId: string) {
  try {
    await brainJson(`/conversations/${encodeURIComponent(conversationId)}`, { method: "DELETE" });
    return actionSuccess(null);
  } catch (error) {
    return actionFailure(error, {
      code: "INTERNAL_ERROR",
      message: "The conversation could not be deleted.",
      retryable: true,
    });
  }
}

/** Ends the session. The caller then loads /login as a new document, so nothing this tab kept outlives the session. */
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
}
