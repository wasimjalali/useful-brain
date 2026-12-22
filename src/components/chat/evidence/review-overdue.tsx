import { REVIEW_OVERDUE_LABEL } from "@/lib/document-dates";
import { StatusLabel } from "@/ui/status-label";

/** A document past its Review by date, on its quote card and in the reader. */
export function ReviewOverdue() {
  return <StatusLabel tone="warning">{REVIEW_OVERDUE_LABEL}</StatusLabel>;
}
