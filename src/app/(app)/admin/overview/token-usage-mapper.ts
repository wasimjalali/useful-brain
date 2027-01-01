import type { TokenUsageView } from "@/lib/contracts/admin-insights-view";
import { QUESTIONS_PER_COMPANY } from "@/lib/contracts/question-limits";
import type { OverviewTokenUsage, TokenTotals } from "@/lib/contracts/admin-metrics";
import { modelDisplayName } from "@/lib/labels";

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

/** The cost is left out when no answer reported one, as answers from before OpenRouter didn't. */
function spent({ inputTokens, outputTokens, costUsd }: TokenTotals): string {
  const cost = costUsd === 0 ? "" : ` · ${costUsd < 0.01 ? "under $0.01" : `$${costUsd.toFixed(2)}`}`;
  return `${compact.format(inputTokens)} in · ${compact.format(outputTokens)} out${cost}`;
}

/** Null (no section) with nothing to show: no answer this week recorded its usage and no daily limit holds, as on the demo. */
export function mapTokenUsage(usage: OverviewTokenUsage | undefined, questionsToday?: number): TokenUsageView | null {
  const questions =
    questionsToday === undefined
      ? []
      : [{ id: "questions", name: "Questions today", detail: `${questionsToday.toLocaleString("en")} of ${QUESTIONS_PER_COMPANY.toLocaleString("en")}` }];
  if (!usage || usage.byModel.length === 0) {
    return questions.length > 0 ? { rows: questions } : null;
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
      row.costUsd += model.costUsd;
    } else {
      byName.set(name, { ...model, id: model.model });
    }
  }
  return {
    rows: [
      ...[...byName]
        .sort(([, left], [, right]) => right.inputTokens - left.inputTokens)
        .map(([name, totals]) => ({ id: totals.id, name, detail: spent(totals) })),
      { id: "today", name: "Today", detail: spent(today) },
      ...questions,
    ],
    ...(usage.unreported > 0
      ? { note: `${usage.unreported} ${usage.unreported === 1 ? "answer has" : "answers have"} no recorded usage.` }
      : {}),
  };
}
