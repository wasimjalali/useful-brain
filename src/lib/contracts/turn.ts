/**
 * POST /turns response additions shared by the Brain Worker and the Next.js app.
 * Every field is optional: a plain grounded turn carries none of them.
 */
import type { ApprovalView } from "./approvals";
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
  assumedPerson?: AssumedPersonEcho;
  adminDiagnostic?: AdminDiagnosticMatch[];
};
