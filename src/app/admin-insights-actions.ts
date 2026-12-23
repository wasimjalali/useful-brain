"use server";

import { brainJson } from "@/lib/cf/brain-client";
import type {
  ActivityFeedbackFilterValue,
  ActivityFilterValue,
  ActivityRowView,
  TraceStepView,
} from "@/lib/contracts/admin-insights-view";
import type { AdminChangesResponse } from "@/lib/contracts/admin-changes";
import type { ActivityResponse, ActivityTraceResponse, AdminRange } from "@/lib/contracts/admin-metrics";
import type { ResolveRequestsBody, ResolveRequestsResponse } from "@/lib/contracts/document-requests";
import { mapFeedbackFilters, mapRows, mapFilters, mapTrace } from "@/app/(app)/admin/activity/mappers";
import { mapChanges, type ChangeFilters, type ChangesPage } from "@/app/(app)/admin/activity/changes";
import { actionSuccess, toPublicAppError, type ActionResult } from "@/lib/rag/app-errors";

export type ActivityPage = {
  rows: ActivityRowView[];
  filters: ReturnType<typeof mapFilters>;
  feedbackFilters: ReturnType<typeof mapFeedbackFilters>;
  nextCursor: string | null;
};

const FALLBACK = {
  code: "INTERNAL_ERROR",
  message: "The activity could not be loaded.",
  retryable: true,
} as const;

/** One page of activity. Pass the cursor from the previous page to continue. */
export async function loadActivityAction(input: {
  outcome: ActivityFilterValue;
  feedback?: ActivityFeedbackFilterValue;
  cursor?: string | null;
  range?: AdminRange;
}): Promise<ActionResult<ActivityPage>> {
  try {
    const query = new URLSearchParams({ range: input.range ?? "7d" });
    if (input.outcome !== "all") query.set("outcome", input.outcome);
    if (input.feedback && input.feedback !== "any") query.set("feedback", input.feedback);
    if (input.cursor) query.set("cursor", input.cursor);
    const response = await brainJson<ActivityResponse>(`/admin/activity?${query.toString()}`);
    return actionSuccess({
      rows: mapRows(response.rows),
      filters: mapFilters(response.total, response.counts),
      feedbackFilters: mapFeedbackFilters(response.feedbackCounts),
      nextCursor: response.nextCursor,
    });
  } catch (error) {
    return { ok: false, error: toPublicAppError(error, FALLBACK) };
  }
}

export async function loadActivityTraceAction(
  messageId: string,
): Promise<ActionResult<TraceStepView[]>> {
  try {
    const response = await brainJson<ActivityTraceResponse>(
      `/admin/activity/${encodeURIComponent(messageId)}`,
    );
    return actionSuccess(mapTrace(response.steps));
  } catch (error) {
    return {
      ok: false,
      error: toPublicAppError(error, { ...FALLBACK, message: "The trace could not be loaded." }),
    };
  }
}

/** One page of the admin change log. Pass the cursor from the previous page to continue. */
export async function loadChangesAction(
  input: ChangeFilters & { cursor?: string | null },
): Promise<ActionResult<ChangesPage>> {
  try {
    const query = new URLSearchParams();
    if (input.kind !== "all") query.set("kind", input.kind);
    if (input.person) query.set("person", input.person);
    if (input.cursor) query.set("cursor", input.cursor);
    return actionSuccess(mapChanges(await brainJson<AdminChangesResponse>(`/admin/changes?${query.toString()}`)));
  } catch (error) {
    return {
      ok: false,
      error: toPublicAppError(error, { ...FALLBACK, message: "The admin changes could not be loaded." }),
    };
  }
}

/** Resolves exactly these document requests. `resolved` is 0 when another admin got there first. */
export async function resolveRequestsAction(
  input: ResolveRequestsBody,
): Promise<ActionResult<ResolveRequestsResponse>> {
  try {
    return actionSuccess(
      await brainJson<ResolveRequestsResponse>("/admin/document-requests/resolve", { method: "POST", json: input }),
    );
  } catch (error) {
    return {
      ok: false,
      error: toPublicAppError(error, { ...FALLBACK, message: "The outcome could not be saved." }),
    };
  }
}
