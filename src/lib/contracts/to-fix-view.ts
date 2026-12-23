/** View models for the admin To fix screen. */

/** One problem as a row: what it is, who it affects, and what an admin can do about it. */
type RowBase = {
  id: string;
  title: string;
  /** What's wrong, in two or three words: "No answer", "Marked outdated", "Review overdue". */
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
  /** The document its bad answers cited most, when this admin can read it. */
  document: { id: string; title: string } | null;
  /** The first thing to try: write what's missing, or correct the document behind a bad answer. */
  step: "answer" | "fix";
  /** The newest event on screen: what putting it aside covers. */
  through: number;
};

export type OverdueRowView = RowBase & { kind: "overdue"; documentId: string };

export type ToFixRowView = QuestionRowView | OverdueRowView;

export type ToFixView = {
  rows: ToFixRowView[];
  /** Problems whose fix is in the open draft: nothing left to do but promote it. */
  waiting: ToFixRowView[];
  draftOpen: boolean;
  canAct: boolean;
};
