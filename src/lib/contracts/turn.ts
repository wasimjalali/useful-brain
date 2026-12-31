/**
 * POST /turns response additions shared by the Brain Worker and the Next.js app.
 * Every field is optional: a plain grounded turn carries none of them.
 */
import type { ApprovalView } from "./approvals";
import type { ClosestDocument } from "./chat";
import type { ChatFileAnswer } from "./chat-files";
import type { DocumentReaders } from "./library";

/** View-as echo. Never roles, grant lists or the person's email. */
export type AssumedPersonEcho = {
  id: string;
  displayName: string;
  department: string | null;
  readableDocuments: number;
};

/**
 * Admin-only, view-as only, after a refusal. Title and readers label only: no
 * chunk id, score, text or offset. Never in model context, never logged.
 */
export type AdminDiagnosticMatch = { title: string; readers: DocumentReaders };

export type TurnResponseExtras = {
  /** The proposed action of this assistant message, owner-only. */
  approval?: ApprovalView;
  /** A refusal's closest documents. In View as, only ones the admin and the person can both read. */
  closestDocuments?: ClosestDocument[];
  /** What the asker's own file said, when the question came with one. Never in View as. */
  file?: ChatFileAnswer;
  assumedPerson?: AssumedPersonEcho;
  adminDiagnostic?: AdminDiagnosticMatch[];
};
