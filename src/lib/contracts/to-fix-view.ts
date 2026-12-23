/** View models for the admin To fix screen. */

import type { ToFixConflict } from "./to-fix";

/** One problem as a row: what it is, who it affects, and what an admin can do about it. */
type RowBase = {
  id: string;
  title: string;
  /** What's wrong, in two or three words: "No answer", "Marked outdated", "Review overdue", "Documents disagree". */
  problem: string;
  /** Who it affects and when, after the problem. */
  meta: string;
};

export type QuestionRowView = RowBase & {
  kind: "question";
  wordings: string[];
  askedAfter: string[];
  /** Open requests: exactly what closing it resolves. Empty when nobody sent one. */
  requestIds: string[];
  /** "2 people sent a request." for the window that closes it. */
  requestsLabel: string;
  /** The document its bad answers cited most, when this admin can read it. In the draft: it can't be corrected here now. */
  document: { id: string; title: string; inDraft: boolean } | null;
  /** The first thing to try: write what's missing, correct the document behind a bad answer, or say its change is the fix. */
  step: "answer" | "fix" | "fixed";
  /** The newest event on screen: what putting it aside covers. */
  through: number;
};

export type OverdueRowView = RowBase & {
  kind: "overdue";
  documentId: string;
  /** False when it comes from a connected source: its dates can't be changed here. */
  canConfirm: boolean;
};

/** `title` is the line naming what differs. */
export type ConflictRowView = RowBase & { kind: "conflict"; conflict: ToFixConflict };

export type ToFixRowView = QuestionRowView | OverdueRowView | ConflictRowView;

/** The newest check for documents that disagree: whether one runs now, and a line about the last. */
export type CheckView = { running: boolean; label: string | null };

export type ToFixView = {
  rows: ToFixRowView[];
  /** Problems whose fix is in the open draft: nothing left to do but promote it. */
  waiting: ToFixRowView[];
  draftOpen: boolean;
  canAct: boolean;
};
