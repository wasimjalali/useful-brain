import { activityHref } from "@/app/(app)/admin/activity/mappers";
import type { CardState, EvalsSummaryView, SystemRowView, ToFixSummaryView } from "@/lib/contracts/admin-insights-view";
import { ADD_DOCUMENTS, NOTHING_LIVE } from "@/lib/empty-library";
import type { OverviewResponse } from "@/lib/contracts/admin-metrics";
import { QUESTIONS_PER_COMPANY } from "@/lib/contracts/question-limits";

/** Answers that failed over the last 7 days, whatever the page's period: the status is about now. */
export type RecentAnswers = {
  questions: number;
  failed: number;
  /** The company's questions today; left out where no daily limit holds. */
  today?: number;
};

export type ProblemView = {
  id: string;
  name: string;
  detail: string;
  /** `faint`: worth knowing, but nothing is failing. */
  tone: "faint" | "warning" | "danger";
  /** The screen where it can be looked into; null when the app has none. */
  href: string | null;
};

/** `href`: where the headline leads, when it counts what there is to fix. */
export type StatusView = { headline: string; href: string | null; note: string | null; problems: ProblemView[] };

const RECENT_DAYS = 7;
/** From here on, today's questions are nearly used up. */
const NEARLY = QUESTIONS_PER_COMPANY * 0.9;

/** Rows as mapHealth names them, `<service>-<detail>`. */
const NO_LIVE_INDEX = "vector_index-no_active_generation";
const UNUSED_YET = new Set([NO_LIVE_INDEX, "openrouter-no_calls_yet"]);

export function mapRecentAnswers({ daily, questionsToday }: Pick<OverviewResponse, "daily" | "questionsToday">): RecentAnswers {
  const days = daily.slice(-RECENT_DAYS);
  return {
    questions: days.reduce((sum, day) => sum + day.questions, 0),
    failed: days.reduce((sum, day) => sum + day.errors, 0),
    ...(questionsToday === undefined ? {} : { today: questionsToday }),
  };
}

const TONE = { idle: "faint", warning: "warning", error: "danger" } as const;
const WORST_FIRST = ["danger", "warning", "faint"];

/** So a detail starts with an ordinary word, never with a name. */
const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/**
 * The page's answer. An empty library leads, then what there is to fix; it only says everything is healthy when that list is empty and every
 * check it speaks for came back: a part that couldn't load is never counted as fine.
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
      if (row.status === "ok" || (row.status === "idle" && !row.href) || (nothingLive && UNUSED_YET.has(row.id))) continue;
      problems.push({
        id: row.id,
        name: row.name,
        detail: lowerFirst(row.detail ?? "Not healthy"),
        tone: TONE[row.status],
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
  const today = answers.ok ? (answers.data.today ?? 0) : 0;
  if (today >= NEARLY) {
    const usedUp = today >= QUESTIONS_PER_COMPANY;
    const limit = QUESTIONS_PER_COMPANY.toLocaleString("en");
    problems.push({
      id: "questions-today",
      name: usedUp ? "Today's questions are used up" : "Today's questions are nearly used up",
      detail: usedUp
        ? `all ${limit} are asked, so nobody can ask another before midnight UTC`
        : `${today.toLocaleString("en")} of the company's ${limit} asked, and the count starts again at midnight UTC`,
      tone: usedUp ? "danger" : "warning",
      href: null,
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
  problems.sort((a, b) => WORST_FIRST.indexOf(a.tone) - WORST_FIRST.indexOf(b.tone));

  const unknown = !system.ok || !answers.ok || evals?.ok === false;
  const more = "Some checks couldn't load, so there may be more.";
  if (nothingLive) {
    return { headline: NOTHING_LIVE, href: "/admin/sources", note: unknown || !toFix.ok ? `${ADD_DOCUMENTS} ${more}` : ADD_DOCUMENTS, problems };
  }
  if (toFix.ok && toFix.data.total > 0) {
    const { headline, detail } = toFix.data;
    return { headline, href: "/admin/to-fix", note: unknown ? `${detail}. ${more}` : detail, problems };
  }
  const needed = problems.filter((problem) => problem.tone !== "faint").length;
  if (needed > 0) {
    return {
      headline: needed === 1 ? "1 thing needs a look" : `${needed} things need a look`,
      href: null,
      note: unknown || !toFix.ok ? more : null,
      problems,
    };
  }
  if (unknown || !toFix.ok) {
    return { headline: "Some checks couldn't load", href: null, note: toFix.ok && problems.length === 0 ? "Nothing else needs a look." : null, problems };
  }
  return {
    headline: problems.length > 0 ? "Nothing urgent" : "Everything is healthy",
    href: null,
    note:
      answers.data.questions === 0
        ? `No questions in the last ${RECENT_DAYS} days`
        : `No failed questions in the last ${RECENT_DAYS} days`,
    problems,
  };
}
