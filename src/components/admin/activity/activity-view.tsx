"use client";

import { useRef, useState, useTransition } from "react";

import {
  loadActivityAction,
  loadActivityTraceAction,
  type ActivityPage,
} from "@/app/admin-insights-actions";
import { activityHref, emptyMessage } from "@/app/(app)/admin/activity/mappers";
import type {
  ActivityFeedbackFilterValue,
  ActivityFilterValue,
  TraceStepView,
} from "@/lib/contracts/admin-insights-view";
import { cn } from "@/lib/utils";

import { ActivityEmpty } from "./activity-empty";
import { ActivityError } from "./activity-error";
import { ActivityFilters } from "./activity-filters";
import { ActivitySummary } from "./activity-summary";
import { ActivityTable } from "./activity-table";

type Picked = { outcome: ActivityFilterValue; feedback: ActivityFeedbackFilterValue };

const EVERYTHING: Picked = { outcome: "all", feedback: "any" };

export function ActivityView({ initial, initialOutcome = "all" }: { initial: ActivityPage | null; initialOutcome?: ActivityFilterValue }) {
  const [page, setPage] = useState<ActivityPage | null>(initial);
  /** The filters the rows on screen belong to. */
  const [shown, setShown] = useState<Picked>({ outcome: initialOutcome, feedback: "any" });
  /** The filters just picked, while their rows load: the pick shows at once. */
  const [picked, setPicked] = useState<Picked | null>(null);
  /** The filters that couldn't load, for Retry. The rows on screen stay. */
  const [failed, setFailed] = useState<Picked | null>(
    initial === null ? { outcome: initialOutcome, feedback: "any" } : null,
  );
  const [traces, setTraces] = useState<Record<string, TraceStepView[] | undefined>>({});
  const [traceFailed, setTraceFailed] = useState<Record<string, boolean | undefined>>({});
  const [moreFailed, setMoreFailed] = useState(false);
  const [pending, startTransition] = useTransition();
  /** Counts filter picks, so rows that arrive after a newer pick are dropped instead of shown under it. */
  const picks = useRef(0);

  function pick(next: Picked) {
    setPicked(next);
    picks.current += 1;
    const mine = picks.current;
    startTransition(async () => {
      const result = await loadActivityAction({ ...next, cursor: null });
      if (mine !== picks.current) return;
      setPicked(null);
      if (!result.ok) {
        setFailed(next);
        return;
      }
      setFailed(null);
      setMoreFailed(false);
      setShown(next);
      setPage(result.data);
      // A reload or a copied link keeps the outcome, without loading the page again now.
      window.history.replaceState(null, "", activityHref(next.outcome));
    });
  }

  function loadMore(cursor: string | null) {
    const mine = picks.current;
    startTransition(async () => {
      const result = await loadActivityAction({ ...shown, cursor });
      if (mine !== picks.current) return;
      setMoreFailed(!result.ok);
      if (result.ok) {
        setPage((prev) => (prev ? { ...result.data, rows: [...prev.rows, ...result.data.rows] } : result.data));
      }
    });
  }

  function loadTrace(id: string) {
    if (traces[id]) return;
    setTraceFailed((prev) => ({ ...prev, [id]: false }));
    void loadActivityTraceAction(id).then((result) => {
      if (result.ok) {
        setTraces((prev) => ({ ...prev, [id]: result.data }));
      } else {
        setTraceFailed((prev) => ({ ...prev, [id]: true }));
      }
    });
  }

  const error = failed ? <ActivityError onRetry={() => pick(failed)} retrying={picked !== null} /> : null;
  if (!page) return error;

  const { outcome, feedback } = picked ?? shown;
  const unfiltered = shown.outcome === "all" && shown.feedback === "any";
  if (page.rows.length === 0 && unfiltered && !picked) {
    return (
      <>
        {error}
        <ActivityEmpty message={emptyMessage("all")} />
      </>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <ActivitySummary feedback={shown.feedback} filters={page.filters} value={outcome} />
      <ActivityFilters
        feedback={feedback}
        feedbackFilters={page.feedbackFilters}
        filters={page.filters}
        onChange={(value) => pick({ outcome: value, feedback })}
        onFeedbackChange={(value) => pick({ outcome, feedback: value })}
        value={outcome}
      />
      {error}
      <div
        aria-busy={picked !== null}
        className={cn("transition-opacity duration-(--app-dur-tone)", picked && "opacity-50")}
      >
        {page.rows.length === 0 ? (
          <ActivityEmpty message={emptyMessage(shown.outcome, shown.feedback)} onShowAll={() => pick(EVERYTHING)} />
        ) : (
          <ActivityTable
            hasMore={page.nextCursor !== null}
            loadMoreFailed={moreFailed}
            loadTrace={loadTrace}
            loadingMore={pending}
            onLoadMore={() => loadMore(page.nextCursor)}
            rows={page.rows}
            traceFailed={traceFailed}
            traces={traces}
          />
        )}
      </div>
    </div>
  );
}
