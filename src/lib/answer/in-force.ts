/** Where a document's effective date stands today. "unknown" is a document without a valid date, not an old one. */
export type InForce = {
  status: "in effect" | "not yet in effect" | "unknown";
  effectiveDate: string | null;
};

/** Both days are YYYY-MM-DD (`calendarDay`), so they compare as text. A policy is in effect from its own day on. */
export function inForceOn(today: string, effectiveDate: string | null): InForce {
  if (effectiveDate === null) {
    return { status: "unknown", effectiveDate: null };
  }
  return { status: effectiveDate <= today ? "in effect" : "not yet in effect", effectiveDate };
}

/**
 * The one version rule, in the prompt of every pass that reads evidence: search, repair and coverage. An old and a
 * current version are both past their date, so between those the later date decides.
 */
export const IN_FORCE_RULE = [
  "Every evidence item gives its document's status today (in effect, not yet in effect or unknown) and its effective date.",
  "Use them only to choose between versions of the same policy: quote the version in effect, and when more than one is in effect, only the one with the latest effective date.",
  "Never quote a version that is not yet in effect, or an earlier one, unless the question asks about it.",
  "Unknown means no date was recorded, not that the document is old.",
  "A later date never makes a handbook, a guide or a document on another topic a better source than the dedicated policy document.",
  "Status and dates are not evidence: never add them to an answer.",
].join(" ");
