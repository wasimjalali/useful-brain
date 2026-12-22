import type { ActivityOutcome } from "@/lib/contracts/admin-insights-view";
import type { StatusTone } from "@/ui/status";

/** How an outcome reads everywhere on Activity: colour only for what went wrong, grey for what went as it should. */
export const OUTCOME_TONE: Record<ActivityOutcome, StatusTone> = {
  answered: "faint",
  no_evidence: "ink",
  invalid_citation: "warning",
  must_retrieve: "warning",
  approved: "faint",
  denied: "muted",
  expired: "muted",
  error: "danger",
};

/** The outcomes that mean Useful Brain itself fell short, not that a question had no answer or was turned down. */
export function wentWrong(outcome: ActivityOutcome): boolean {
  return OUTCOME_TONE[outcome] === "warning" || OUTCOME_TONE[outcome] === "danger";
}
