"use client";

import { useState, useTransition } from "react";

import {
  loadActivityAction,
  loadActivityTraceAction,
  type ActivityPage,
} from "@/app/admin-insights-actions";
import { emptyMessage } from "@/app/(app)/admin/activity/mappers";
import type {
  ActivityFeedbackFilterValue,
  ActivityFilterValue,
  TraceStepView,
} from "@/lib/contracts/admin-insights-view";

import { ActivityEmpty } from "./activity-empty";
import { ActivityError } from "./activity-error";
import { ActivityFilters } from "./activity-filters";
import { ActivityTable } from "./activity-table";

export function ActivityView({ initial }: { initial: ActivityPage | null }) {
  const [page, setPage] = useState<ActivityPage | null>(initial);
  const [failed, setFailed] = useState(initial === null);
  const [filter, setFilter] = useState<ActivityFilterValue>("all");
  const [feedback, setFeedback] = useState<ActivityFeedbackFilterValue>("any");
  // A refresh of the page (it was painted from the browser's cache) brings newer rows, unless a filter is on.
  const [seenInitial, setSeenInitial] = useState(initial);
  if (initial !== seenInitial) {
    setSeenInitial(initial);
    if (initial && filter === "all" && feedback === "any") {
      setPage(initial);
      setFailed(false);
    }
  }
  const [traces, setTraces] = useState<Record<string, TraceStepView[] | undefined>>({});
  const [traceFailed, setTraceFailed] = useState<Record<string, boolean | undefined>>({});
  const [moreFailed, setMoreFailed] = useState(false);
  const [pending, startTransition] = useTransition();

  function fetchPage(outcome: ActivityFilterValue, rated: ActivityFeedbackFilterValue, cursor: string | null) {
    startTransition(async () => {
      const result = await loadActivityAction({ outcome, feedback: rated, cursor });
      if (!result.ok) {
        // A failed Load more keeps the rows already on screen.
        if (cursor) {
          setMoreFailed(true);
        } else {
          setFailed(true);
        }
        return;
      }
      setFailed(false);
      setMoreFailed(false);
      setFilter(outcome);
      setFeedback(rated);
      setPage((prev) =>
        cursor && prev
          ? { ...result.data, rows: [...prev.rows, ...result.data.rows] }
          : result.data,
      );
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

  if (failed || !page) {
    return <ActivityError onRetry={() => fetchPage(filter, feedback, null)} />;
  }

  return (
    <div className="flex flex-col gap-5">
      <ActivityFilters
        feedback={feedback}
        feedbackFilters={page.feedbackFilters}
        filters={page.filters}
        onChange={(value) => fetchPage(value, feedback, null)}
        onFeedbackChange={(value) => fetchPage(filter, value, null)}
        value={filter}
      />
      {page.rows.length === 0 && filter === "all" && feedback === "any" ? (
        <ActivityEmpty message={emptyMessage("all")} />
      ) : page.rows.length === 0 ? (
        <ActivityEmpty message={emptyMessage(filter, feedback)} onShowAll={() => fetchPage("all", "any", null)} />
      ) : (
        <ActivityTable
          hasMore={page.nextCursor !== null}
          loadMoreFailed={moreFailed}
          loadTrace={loadTrace}
          loadingMore={pending}
          onLoadMore={() => fetchPage(filter, feedback, page.nextCursor)}
          rows={page.rows}
          traceFailed={traceFailed}
          traces={traces}
        />
      )}
    </div>
  );
}
