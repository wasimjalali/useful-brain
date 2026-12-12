import type { TokenUsageView } from "@/lib/contracts/admin-insights-view";
import type { OverviewTokenUsage, TokenTotals } from "@/lib/contracts/admin-metrics";
import { modelDisplayName } from "@/lib/labels";

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

function inOut(totals: TokenTotals): string {
  return `${compact.format(totals.inputTokens)} in · ${compact.format(totals.outputTokens)} out`;
}

/** Null (no row) until an answer this week recorded its usage: the scripted demo never does. */
export function mapTokenUsage(usage: OverviewTokenUsage | undefined): TokenUsageView | null {
  if (!usage || usage.byModel.length === 0) {
    return null;
  }
  const today = usage.daily[usage.daily.length - 1];
  return {
    rows: [
      ...usage.byModel.map((model) => ({ id: model.model, name: modelDisplayName(model.model), detail: inOut(model) })),
      { id: "today", name: "Today", detail: inOut(today) },
    ],
    ...(usage.unreported > 0
      ? { note: `${usage.unreported} ${usage.unreported === 1 ? "answer has" : "answers have"} no recorded usage.` }
      : {}),
  };
}
