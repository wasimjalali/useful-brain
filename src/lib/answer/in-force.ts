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

const YEAR = /^(?:fy)?(?:19|20)\d\d$/u;
const VERSION = /^(?:v|ver|version|rev|revision)\d+(?:\.\d+)*$/u;
const VERSION_WORD = /^(?:v|ver|version|rev|revision)$/u;
const NUMBER = /^\d+(?:\.\d+)*$/u;

/**
 * What a document's title shares with other versions of the same policy: "Travel Policy 2025" and "Travel Policy v2
 * (final)" are both "travel policy". Case, punctuation and years don't count. A version, "draft" or "final" is left
 * out only where it marks the document (at the end, or "Draft:" in front), so "Final Pay Policy" isn't "Pay Policy".
 * Null when nothing else is left.
 */
export function policyFamily(title: string): string | null {
  const words =
    title
      .normalize("NFKC")
      .toLowerCase()
      .replace(/^\s*(?:\[draft\]|\(draft\)|draft\s*:|draft\s+[-\u2013\u2014]\s)/u, " ")
      .match(/\p{L}*\d+(?:\.\d+)+|[\p{L}\p{M}\p{N}]+/gu)
      ?.filter((word) => !YEAR.test(word)) ?? [];
  for (let last = words.at(-1); last !== undefined; last = words.at(-1)) {
    if (last === "draft" || last === "final" || VERSION.test(last)) {
      words.pop();
    } else if (last === "version" && ["draft", "final"].includes(words.at(-2) ?? "")) {
      words.splice(-2);
    } else if (NUMBER.test(last) && (VERSION_WORD.test(words.at(-2) ?? "") || words.at(-2) === "draft")) {
      words.splice(-2);
    } else {
      break;
    }
  }
  return words.length > 0 ? words.join(" ") : null;
}

/** What the version rule needs to know about a piece of evidence. */
export type DatedEvidence = { documentId?: string | null; title?: string | null; inForce?: InForce };

/**
 * Whether this turn's evidence needs the version rule: a document isn't in effect yet, or two documents are versions
 * of one policy. Any other turn sends the model neither the rule nor a status or date.
 */
export function needsInForceRule(evidence: Iterable<DatedEvidence>): boolean {
  const documentOf = new Map<string, string>();
  for (const { documentId, title, inForce } of evidence) {
    if (inForce?.status === "not yet in effect") return true;
    const family = title ? policyFamily(title) : null;
    if (!family || !documentId) continue;
    if ((documentOf.get(family) ?? documentId) !== documentId) return true;
    documentOf.set(family, documentId);
  }
  return false;
}

/**
 * The version rule, in the system prompt of every pass that reads evidence (search, repair and coverage) when
 * `needsInForceRule`. An old and a current version are both past their date, so between those the later date decides.
 */
export const IN_FORCE_RULE = [
  "Every evidence item gives its document's status today (in effect, not yet in effect or unknown) and its effective date.",
  "Use them only to choose between versions of the same policy: quote the version in effect, and when more than one is in effect, only the one with the latest effective date.",
  "Never quote a version that is not yet in effect, or an earlier one, unless the question asks about it.",
  "Unknown means no date was recorded, not that the document is old.",
  "A later date never makes a handbook, a guide or a document on another topic a better source than the dedicated policy document.",
  "Status and dates are not evidence: never add them to an answer.",
].join(" ");
