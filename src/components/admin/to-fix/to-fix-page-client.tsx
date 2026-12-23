"use client";

import {
  addAnswerAction,
  addFixAction,
  closeQuestionAction,
  draftAnswerAction,
  notAConflictAction,
  replaceDocumentAction,
  stillCorrectAction,
  suggestFixAction,
} from "@/app/admin-to-fix-actions";
import { putFileToRoute } from "@/components/admin/sources/upload-flow";
import type { ToFixView } from "@/lib/contracts/to-fix-view";

import { ToFixWorkspace } from "./to-fix-workspace";

/** Binds the server actions so the server page stays a plain component. */
export function ToFixPageClient({ view }: { view: ToFixView }) {
  return (
    <ToFixWorkspace
      actions={{
        closeQuestion: closeQuestionAction,
        stillCorrect: stillCorrectAction,
        draftAnswer: draftAnswerAction,
        addAnswer: addAnswerAction,
        suggestFix: suggestFixAction,
        addFix: addFixAction,
        replaceDocument: replaceDocumentAction,
        putFile: putFileToRoute,
        notAConflict: notAConflictAction,
      }}
      view={view}
    />
  );
}
