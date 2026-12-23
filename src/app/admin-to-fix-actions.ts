"use server";

import { brainJson } from "@/lib/cf/brain-client";
import type { DocumentChangeResponse } from "@/lib/contracts/sources";
import type { CloseQuestionBody, CloseQuestionResponse } from "@/lib/contracts/to-fix";
import { actionFailure, actionSuccess, type ActionResult } from "@/lib/rag/app-errors";

/** Closes one question: its requests get the outcome, or it's put aside when nobody sent one. */
export async function closeQuestionAction(input: CloseQuestionBody): Promise<ActionResult<CloseQuestionResponse>> {
  try {
    return actionSuccess(await brainJson<CloseQuestionResponse>("/admin/to-fix/close", { method: "POST", json: input }));
  } catch (error) {
    return actionFailure(error, { code: "INTERNAL_ERROR", message: "Couldn't close the question.", retryable: true });
  }
}

/** Gives an overdue document a new Review by date, a year from today, in the draft. */
export async function stillCorrectAction(documentId: string): Promise<ActionResult<DocumentChangeResponse>> {
  try {
    return actionSuccess(
      await brainJson<DocumentChangeResponse>(`/admin/documents/${encodeURIComponent(documentId)}/reviewed`, {
        method: "POST",
      }),
    );
  } catch (error) {
    return actionFailure(error, { code: "INTERNAL_ERROR", message: "Couldn't save the new date.", retryable: true });
  }
}
