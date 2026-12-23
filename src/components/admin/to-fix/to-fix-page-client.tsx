"use client";

import { addAnswerAction, closeQuestionAction, draftAnswerAction, stillCorrectAction } from "@/app/admin-to-fix-actions";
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
      }}
      view={view}
    />
  );
}
