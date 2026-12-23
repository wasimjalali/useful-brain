"use server";

import { brainJson } from "@/lib/cf/brain-client";
import type { DocumentChangeResponse } from "@/lib/contracts/sources";
import type {
  AddAnswerBody,
  AddFixBody,
  CloseQuestionBody,
  CloseQuestionResponse,
  DraftAnswerBody,
  DraftAnswerResponse,
  DraftCheckResponse,
  FixAddedResponse,
  MarkFixedBody,
  MarkFixedResponse,
  NotAConflictResponse,
  RecentChangesResponse,
  ReplacementBody,
  ReplacementResponse,
  StartCheckResponse,
  SuggestFixBody,
  SuggestFixResponse,
} from "@/lib/contracts/to-fix";
import { actionFailure, actionSuccess, type ActionResult } from "@/lib/rag/app-errors";

/** `failed` shows when Brain gives no reason of its own. */
async function post<T>(path: string, json: unknown, failed: string): Promise<ActionResult<T>> {
  try {
    return actionSuccess(await brainJson<T>(path, { method: "POST", json }));
  } catch (error) {
    return actionFailure(error, { code: "INTERNAL_ERROR", message: failed, retryable: true });
  }
}

/** Closes one question: its requests get the outcome, or it's put aside when nobody sent one. */
export async function closeQuestionAction(input: CloseQuestionBody): Promise<ActionResult<CloseQuestionResponse>> {
  return post("/admin/to-fix/close", input, "Couldn't close the question.");
}

/** Gives an overdue document a new Review by date, a year from today, in the draft. */
export async function stillCorrectAction(documentId: string): Promise<ActionResult<DocumentChangeResponse>> {
  return post(`/admin/documents/${encodeURIComponent(documentId)}/reviewed`, undefined, "Couldn't save the new date.");
}

/** A first draft of a document that answers a question, from passages this admin can read. */
export async function draftAnswerAction(input: DraftAnswerBody): Promise<ActionResult<DraftAnswerResponse>> {
  return post("/admin/to-fix/draft", input, "Couldn't draft the answer.");
}

/** Puts the edited answer into the open draft as a new document. */
export async function addAnswerAction(input: AddAnswerBody): Promise<ActionResult<FixAddedResponse>> {
  return post("/admin/to-fix/answer", input, "Couldn't add the answer to the draft.");
}

/** New wording for the passage behind a bad answer, from passages this admin can read. */
export async function suggestFixAction(input: SuggestFixBody): Promise<ActionResult<SuggestFixResponse>> {
  return post("/admin/to-fix/suggest", input, "Couldn't suggest a fix.");
}

/** Puts a text document with the accepted wording into the open draft as its new version. */
export async function addFixAction(input: AddFixBody): Promise<ActionResult<FixAddedResponse>> {
  return post("/admin/to-fix/fix", input, "Couldn't add the change to the draft.");
}

/** Makes room in the open draft for a corrected file; the browser then sends its bytes. */
export async function replaceDocumentAction(input: ReplacementBody): Promise<ActionResult<ReplacementResponse>> {
  return post("/admin/to-fix/replacement", input, "Couldn't start the upload.");
}

/** The documents that changed since a question was last asked, for "Mark as fixed". */
export async function recentChangesAction(question: string): Promise<ActionResult<RecentChangesResponse>> {
  return post("/admin/to-fix/changes", { question }, "Couldn't load the documents that changed.");
}

/** Says a document answers a question, so the people who asked are told once it's live. */
export async function markFixedAction(input: MarkFixedBody): Promise<ActionResult<MarkFixedResponse>> {
  return post("/admin/to-fix/fixed", input, "Couldn't mark it as fixed.");
}

/** Compares an open draft's new documents with the rest, or the whole library (null), as this admin reads it. */
export async function checkDocumentsAction(draftId: string | null): Promise<ActionResult<StartCheckResponse>> {
  return post("/admin/to-fix/check", { draftId }, "Couldn't start the check.");
}

/** What the check of an open draft found so far. */
export async function loadDraftCheckAction(draftId: string): Promise<ActionResult<DraftCheckResponse>> {
  try {
    return actionSuccess(await brainJson<DraftCheckResponse>(`/admin/to-fix/draft-check?draft=${encodeURIComponent(draftId)}`));
  } catch (error) {
    return actionFailure(error, { code: "INTERNAL_ERROR", message: "Couldn't load the check.", retryable: true });
  }
}

/** Puts a pair of passages aside until either one changes. */
export async function notAConflictAction(id: string): Promise<ActionResult<NotAConflictResponse>> {
  return post("/admin/to-fix/not-a-conflict", { id }, "Couldn't save that.");
}
