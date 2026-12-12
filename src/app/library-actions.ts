"use server";

import { brainJson } from "@/lib/cf/brain-client";
import type { DocumentRequestResponse } from "@/lib/contracts/document-requests";
import { actionFailure, actionSuccess, type ActionResult } from "@/lib/rag/app-errors";

export async function requestDocumentAction(
  question: string,
): Promise<ActionResult<DocumentRequestResponse>> {
  try {
    return actionSuccess(
      await brainJson<DocumentRequestResponse>("/document-requests", {
        method: "POST",
        json: { question },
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
