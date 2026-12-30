"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, useTransition } from "react";

import {
  loadActivityAction,
  loadActivityTraceAction,
  type ActivityPage,
} from "@/app/admin-insights-actions";
import { activityHref, emptyMessage, parseFeedbackFilter, parseOutcome } from "@/app/(app)/admin/activity/mappers";
import { replaceFilters, useAddressWrite, useShell } from "@/components/shell/shell-context";
import type {
  ActivityFeedbackFilterValue,
  ActivityFilterValue,
  TraceStepView,
} from "@/lib/contracts/admin-insights-view";
import type { AdminRange } from "@/lib/contracts/admin-metrics";
import { rejectedAction } from "@/lib/rag/app-errors";
import { cn } from "@/lib/utils";
import { HEADLINE } from "@/ui/panel";
import { RetryAlert } from "@/ui/retry-alert";

import { ActivityEmpty } from "./activity-empty";
import { ActivityError } from "./activity-error";
import { ActivityFilters } from "./activity-filters";
import { ActivitySummary, ToFixLink } from "./activity-summary";
import { ActivityTable } from "./activity-table";
import { withNewer } from "./with-newer";

type Picked = { outcome: ActivityFilterValue; feedback: ActivityFeedbackFilterValue };

const EVERYTHING: Picked = { outcome: "all", feedback: "any" };

const same = (a: Picked, b: Picked) => a.outcome === b.outcome && a.feedback === b.feedback;

/** A call that never reached the server (offline, a deploy) fails like any other load, not on the error page. */
function load(filters: Picked, cursor: string | null, range: AdminRange) {
  return loadActivityAction({ ...filters, cursor, range }).catch((error: unknown) => rejectedAction("activity_load", error));
}

export function ActivityView({
  initial,
  initialOutcome = "all",
  initialFeedback = "any",
  range = "7d",
  toFix,
}: {
  /** The first page of `initialOutcome`, or null if it couldn't load. A refresh or a link brings another while mounted. */
  initial: ActivityPage | null;
  initialOutcome?: ActivityFilterValue;
  initialFeedback?: ActivityFeedbackFilterValue;
  /** The window `initial` was read for. It comes from the link and no filter changes it. */
  range?: AdminRange;
  /** How much there is to fix; null when it couldn't be read. */
  toFix: number | null;
}) {
  const router = useRouter();
  const { switching } = useShell();
  const writeAddress = useAddressWrite(switching);
  const params = useSearchParams();
  const url: Picked = {
    outcome: parseOutcome(params.get("outcome") ?? undefined),
    feedback: parseFeedbackFilter(params.get("feedback") ?? undefined),
  };
  const first: Picked = { outcome: initialOutcome, feedback: initialFeedback };
  const [page, setPage] = useState<ActivityPage | null>(initial);
  /** The filters the rows on screen belong to. */
  const [shown, setShown] = useState<Picked>(first);
  /** For a write that runs late: by then another page may have put other rows up. */
  const shownNow = useRef(shown);
  useLayoutEffect(() => {
    shownNow.current = shown;
  }, [shown]);
  const [shownRange, setShownRange] = useState(range);
  /** The filters just picked, while their rows load: the pick shows at once. */
  const [picked, setPicked] = useState<Picked | null>(null);
  /** The filters that couldn't load, for Retry. The rows on screen stay. */
  const [failed, setFailed] = useState<Picked | null>(initial === null ? first : null);
  const [traces, setTraces] = useState<Record<string, TraceStepView[] | undefined>>({});
  const [traceFailed, setTraceFailed] = useState<Record<string, boolean | undefined>>({});
  const [moreFailed, setMoreFailed] = useState(false);
  const [pending, startTransition] = useTransition();
  const [seenInitial, setSeenInitial] = useState(initial);
  if (initial !== seenInitial) {
    setSeenInitial(initial);
    // Rows for other filters than the URL's were asked for before a pick moved on, and a pick in flight brings its own.
    if (same(url, first) && !picked) {
      if (!same(shown, first) || shownRange !== range) {
        // A link to another list.
        setFailed(initial ? null : first);
        if (initial) {
          setShown(first);
          setShownRange(range);
          setPage(initial);
          setMoreFailed(false);
        }
      } else if (initial) {
        // The same list, read again behind a kept copy. A failed read keeps the rows on screen.
        setPage(withNewer(page, initial));
        if (failed && same(failed, first)) setFailed(null);
      }
    }
  }
  // Next's kept copy of this page is from before a pick changed the URL, so going Back can paint another outcome's rows.
  const [staleCopy] = useState(!same(url, first));
  useEffect(() => {
    if (staleCopy) router.refresh();
  }, [router, staleCopy]);
  /** Counts filter picks, so rows that arrive after a newer pick are dropped instead of shown under it. */
  const picks = useRef(0);

  function pick(next: Picked) {
    setPicked(next);
    picks.current += 1;
    const mine = picks.current;
    startTransition(async () => {
      const result = await load(next, null, range);
      if (mine !== picks.current) return;
      setPicked(null);
      if (!result.ok) {
        setFailed(next);
        return;
      }
      setFailed(null);
      setMoreFailed(false);
      setShown(next);
      setShownRange(range);
      setPage(result.data);
      // A reload or a copied link keeps the filters, without loading the page again now. Not over a page on its way.
      writeAddress((late) => replaceFilters(activityHref(next.outcome, next.feedback, range), late && !same(shownNow.current, next)));
    });
  }

  function loadMore(cursor: string | null) {
    const mine = picks.current;
    startTransition(async () => {
      const result = await load(shown, cursor, shownRange);
      if (mine !== picks.current) return;
      setMoreFailed(!result.ok);
      if (result.ok) {
        // A refresh may have started the list over meanwhile: these rows then don't follow what's on screen.
        setPage((prev) =>
          prev?.nextCursor === cursor ? { ...result.data, rows: [...prev.rows, ...result.data.rows] } : prev,
        );
      }
    });
  }

  function loadTrace(id: string) {
    if (traces[id]) return;
    setTraceFailed((prev) => ({ ...prev, [id]: false }));
    const trace = loadActivityTraceAction(id).catch((error: unknown) => rejectedAction("activity_trace", error));
    void trace.then((result) => {
      if (result.ok) {
        setTraces((prev) => ({ ...prev, [id]: result.data }));
      } else {
        setTraceFailed((prev) => ({ ...prev, [id]: true }));
      }
    });
  }

  const unread = toFix === null ? <RetryAlert>{"Couldn't load what there is to fix."}</RetryAlert> : null;
  const error = failed ? <ActivityError onRetry={() => pick(failed)} retrying={picked !== null} /> : null;
  if (!page) {
    return (
      <>
        {unread}
        {error}
      </>
    );
  }

  const { outcome, feedback } = picked ?? shown;
  const unfiltered = shown.outcome === "all" && shown.feedback === "any";
  if (page.rows.length === 0 && unfiltered && !picked) {
    return (
      <>
        {unread}
        {error}
        {toFix ? (
          <h2 className={HEADLINE}>
            <ToFixLink total={toFix} />
          </h2>
        ) : null}
        <ActivityEmpty message={emptyMessage("all", "any", shownRange)} />
      </>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      {unread}
      <ActivitySummary feedback={shown.feedback} filters={page.filters} range={shownRange} toFix={toFix} value={outcome} />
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
        className={cn("-mx-3 transition-opacity duration-(--app-dur-tone)", picked && "opacity-50")}
      >
        {page.rows.length === 0 ? (
          <ActivityEmpty message={emptyMessage(shown.outcome, shown.feedback, shownRange)} onShowAll={() => pick(EVERYTHING)} />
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
