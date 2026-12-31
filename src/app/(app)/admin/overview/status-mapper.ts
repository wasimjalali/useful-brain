import { activityHref } from "@/app/(app)/admin/activity/mappers";
import type { CardState, EvalsSummaryView, SystemRowView, ToFixSummaryView } from "@/lib/contracts/admin-insights-view";
import { ADD_DOCUMENTS, NOTHING_LIVE } from "@/lib/empty-library";
import type { OverviewDay } from "@/lib/contracts/admin-metrics";

/** Answers that failed over the last 7 days, whatever the page's period: the status is about now. */
export type RecentAnswers = { questions: number; failed: number };

export type ProblemView = {
  id: string;
  name: string;
  detail: string;
  tone: "warning" | "danger";
  /** The screen where it can be looked into; null when the app has none. */
  href: string | null;
};

/** `href`: where the headline leads, when it counts what there is to fix. */
export type StatusView = { headline: string; href: string | null; note: string | null; problems: ProblemView[] };

const RECENT_DAYS = 7;

/** Rows as mapHealth names them, `<service>-<detail>`. */
const NO_LIVE_INDEX = "vector_index-no_active_generation";
const UNUSED_YET = new Set([NO_LIVE_INDEX, "workers_ai-no_calls_yet", "ai_gateway-no_calls_yet"]);

export function mapRecentAnswers(daily: OverviewDay[]): RecentAnswers {
  const days = daily.slice(-RECENT_DAYS);
  return {
    questions: days.reduce((sum, day) => sum + day.questions, 0),
    failed: days.reduce((sum, day) => sum + day.errors, 0),
  };
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/**
 * The page's answer. An empty library leads, then what there is to fix; it only says everything is healthy when every check it speaks for came back: a part that
 * couldn't load is never counted as fine.
 */
export function mapStatus(
  system: CardState<SystemRowView[]>,
  answers: CardState<RecentAnswers>,
  /** Null where there are no evals. */
  evals: CardState<EvalsSummaryView> | null,
  toFix: CardState<ToFixSummaryView>,
): StatusView {
  const problems: ProblemView[] = [];
  const nothingLive = system.ok && system.data.some((row) => row.id === NO_LIVE_INDEX);
  if (system.ok) {
    for (const row of system.data) {
      // With nothing live there's nothing to search or answer yet: that's where to start, not a fault.
      if (row.status === "ok" || (nothingLive && UNUSED_YET.has(row.id))) continue;
      problems.push({
        id: row.id,
        name: row.name,
        detail: lowerFirst(row.detail ?? "Not healthy"),
        tone: row.status === "error" ? "danger" : "warning",
        href: row.href ?? null,
      });
    }
  }
  if (answers.ok && answers.data.failed > 0) {
    const { failed, questions } = answers.data;
    problems.push({
      id: "failed-answers",
      name: failed === 1 ? "1 answer failed" : `${failed} answers failed`,
      detail: `of ${questions} ${questions === 1 ? "question" : "questions"} in the last ${RECENT_DAYS} days`,
      tone: "danger",
      href: activityHref("error"),
    });
  }
  const change = evals?.ok ? evals.data.latest?.change : null;
  if (evals?.ok && evals.data.latest && change && change < 0) {
    const { passed, total } = evals.data.latest;
    problems.push({
      id: "evals",
      name: "Evals dropped",
      detail: `from ${passed - change} to ${passed} of ${total} passed`,
      tone: "warning",
      href: "/admin/evals",
    });
  }
  // The worst first; the order above otherwise.
  problems.sort((a, b) => Number(b.tone === "danger") - Number(a.tone === "danger"));

  const unknown = !system.ok || !answers.ok || evals?.ok === false;
  const more = "Some checks couldn't load, so there may be more.";
  if (nothingLive) {
    return { headline: NOTHING_LIVE, href: "/admin/sources", note: unknown || !toFix.ok ? `${ADD_DOCUMENTS} ${more}` : ADD_DOCUMENTS, problems };
  }
  if (toFix.ok && toFix.data.total > 0) {
    const { headline, detail } = toFix.data;
    return { headline, href: "/admin/to-fix", note: unknown ? `${detail}. ${more}` : detail, problems };
  }
  if (problems.length > 0) {
    return {
      headline: problems.length === 1 ? "1 thing needs a look" : `${problems.length} things need a look`,
      href: null,
      note: unknown || !toFix.ok ? more : null,
      problems,
    };
  }
  if (unknown || !toFix.ok) {
    return { headline: "Some checks couldn't load", href: null, note: toFix.ok ? "Nothing else needs a look." : null, problems };
  }
  return {
    headline: "Everything is healthy",
    href: null,
    note:
      answers.data.questions === 0
        ? `No questions in the last ${RECENT_DAYS} days`
        : `No failed questions in the last ${RECENT_DAYS} days`,
    problems,
  };
}
