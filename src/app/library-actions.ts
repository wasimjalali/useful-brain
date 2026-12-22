"use server";

import { brainJson } from "@/lib/cf/brain-client";
import type { DocumentRequestBody, DocumentRequestResponse, OutcomesSeenBody } from "@/lib/contracts/document-requests";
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

/** Your requests showed every outcome up to `through`. */
export async function markOutcomesSeenAction(through: number): Promise<ActionResult<null>> {
  try {
    await brainJson("/document-requests/seen", { method: "POST", json: { through } satisfies OutcomesSeenBody });
    return actionSuccess(null);
  } catch (error) {
    return actionFailure(error, {
      code: "INTERNAL_ERROR",
      message: "Couldn't mark the outcomes as seen.",
      retryable: true,
    });
  }
}
