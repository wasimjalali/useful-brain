import type { TokenUsageView } from "@/lib/contracts/admin-insights-view";
import { QUESTIONS_PER_COMPANY } from "@/lib/contracts/question-limits";
import type { OverviewTokenUsage, TokenTotals } from "@/lib/contracts/admin-metrics";
import { modelDisplayName } from "@/lib/labels";

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

function inOut(totals: TokenTotals): string {
  return `${compact.format(totals.inputTokens)} in · ${compact.format(totals.outputTokens)} out`;
}

/** Null (no row) until an answer this week recorded its usage: the scripted demo never does. */
export function mapTokenUsage(usage: OverviewTokenUsage | undefined, questionsToday?: number): TokenUsageView | null {
  if (!usage || usage.byModel.length === 0) {
    return null;
  }
  const today = usage.daily[usage.daily.length - 1];
  // A model that was renamed has two ids and one name: one row, numbers added.
  const byName = new Map<string, TokenTotals & { id: string }>();
  for (const model of usage.byModel) {
    const name = modelDisplayName(model.model);
    const row = byName.get(name);
    if (row) {
      row.inputTokens += model.inputTokens;
      row.outputTokens += model.outputTokens;
    } else {
      byName.set(name, { ...model, id: model.model });
    }
  }
  return {
    rows: [
      ...[...byName]
        .sort(([, left], [, right]) => right.inputTokens - left.inputTokens)
        .map(([name, totals]) => ({ id: totals.id, name, detail: inOut(totals) })),
      { id: "today", name: "Today", detail: inOut(today) },
      ...(questionsToday === undefined
        ? []
        : [{ id: "questions", name: "Questions today", detail: `${questionsToday.toLocaleString("en")} of ${QUESTIONS_PER_COMPANY.toLocaleString("en")}` }]),
    ],
    ...(usage.unreported > 0
      ? { note: `${usage.unreported} ${usage.unreported === 1 ? "answer has" : "answers have"} no recorded usage.` }
      : {}),
  };
}
