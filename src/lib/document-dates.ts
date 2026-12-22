import type { DocumentDates } from "./contracts/library";
import { effectiveLabel } from "./library/mappers";

/** What a document past its Review by date says, everywhere it says it. */
export const REVIEW_OVERDUE_LABEL = "Review overdue";

/**
 * Whether a document is past its Review by date. It compares calendar dates, not moments: a document is due on that
 * day and overdue from the next one. "Today" is the UTC day, like every other day the app shows (`utcDayLabel`), so
 * the server and every reader agree on it wherever they are.
 */
export function isReviewOverdue(reviewBy: string | null, now: number = Date.now()): boolean {
  return reviewBy !== null && reviewBy < new Date(now).toISOString().slice(0, 10);
}

/** A document's dates in one line: "Effective 1 Jan 2025, no review date". */
export function datesPhrase({ effectiveDate, reviewBy }: DocumentDates): string {
  if (effectiveDate === null) {
    return reviewBy === null ? "No dates" : `Review by ${effectiveLabel(reviewBy)}, no effective date`;
  }
  return `Effective ${effectiveLabel(effectiveDate)}, ${reviewBy === null ? "no review date" : `review by ${effectiveLabel(reviewBy)}`}`;
}

export function sameDates(left: DocumentDates, right: DocumentDates): boolean {
  return left.effectiveDate === right.effectiveDate && left.reviewBy === right.reviewBy;
}
