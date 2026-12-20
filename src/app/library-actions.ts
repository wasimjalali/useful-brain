"use server";

import { brainJson } from "@/lib/cf/brain-client";
import type { DocumentRequestBody, DocumentRequestResponse } from "@/lib/contracts/document-requests";
import { actionFailure, actionSuccess, type ActionResult } from "@/lib/rag/app-errors";

export async function requestDocumentByQuestionAction(
  question: string,
): Promise<ActionResult<DocumentRequestResponse>> {
  try {
    return actionSuccess(
      await brainJson<DocumentRequestResponse>("/document-requests", {
        method: "POST",
        json: { question } satisfies DocumentRequestBody,
      }),
    );
  } catch (error) {
    return actionFailure(error, {
      code: "INTERNAL_ERROR",
      message: "Couldn't send the request.",
      retryable: true,
    });
  }
}
