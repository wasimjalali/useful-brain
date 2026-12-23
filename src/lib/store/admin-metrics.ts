import {
  ACTIVITY_FEEDBACK,
  ACTIVITY_OUTCOMES,
  ADMIN_RANGE_DAYS,
  type ActivityFeedback,
  type ActivityOutcome,
  type ActivityResponse,
  type ActivityRow,
  type AdminRange,
  type OverviewDay,
  type OverviewResponse,
  type OverviewTotals,
  type UnansweredQuestion,
} from "../contracts/admin-metrics";
import type { FeedbackReason, FeedbackValue } from "../contracts/chat";
import type { OperationsDatabase } from "./conversations";
import { normalizeRequestQuestion } from "./document-requests";

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_DAYS = 7;
const MAX_UNANSWERED = 20;
const MAX_QUESTION_CHARS = 300;

export const ACTIVITY_PAGE_DEFAULT = 25;
export const ACTIVITY_PAGE_MAX = 50;

/** Range start for a window of `days` UTC days ending today: midnight, `days - 1` days before today's. */
function windowStart(now: number, days = DEFAULT_DAYS): number {
  return Math.floor(now / DAY_MS) * DAY_MS - (days - 1) * DAY_MS;
}

export type TurnMetricRow = {
  created_at: number;
  status: "completed" | "failed";
  answer_type: string | null;
  latency_ms: number | null;
  /** The asker's latest thumbs, null when they gave none. */
  feedback: FeedbackValue | null;
  /** The recorded retrieve step's mode, null when the turn recorded none. */
  retrieve_mode: string | null;
};

function median(values: number[]): number | null {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
}

/** Nearest-rank percentile: the smallest sample with at least p of the samples at or below it. */
export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];
}

function totals(rows: TurnMetricRow[]): OverviewTotals {
  const grounded = rows.filter((row) => row.answer_type === "grounded").length;
  const latencies = rows.flatMap((row) => (row.latency_ms === null ? [] : [row.latency_ms]));
  const count = (keep: (row: TurnMetricRow) => boolean) => rows.filter(keep).length;
  return {
    questions: rows.length,
    grounded,
    groundedPercent: rows.length === 0 ? null : Math.round((grounded / rows.length) * 1000) / 10,
    noEvidence: count((row) => row.answer_type === "insufficient_evidence"),
    medianLatencyMs: median(latencies),
    latencySamples: latencies.length,
    p95LatencyMs: percentile(latencies, 0.95),
    errors: count((row) => row.status === "failed" || row.answer_type === "unavailable"),
    rated: count((row) => row.feedback !== null),
    thumbsDown: count((row) => row.feedback === "down"),
    retrievals: count((row) => row.retrieve_mode !== null),
    keywordOnly: count((row) => row.retrieve_mode === "keyword_only"),
  };
}

/** Pure: rows may span both windows. Medians are computed here, SQLite has none. */
export function computeOverview(rows: TurnMetricRow[], now: number, range: AdminRange = "7d"): OverviewResponse {
  const days = ADMIN_RANGE_DAYS[range];
  const start = windowStart(now, days);
  const current = rows.filter((row) => row.created_at >= start && row.created_at <= now);
  const previous = rows.filter((row) => row.created_at >= start - days * DAY_MS && row.created_at < start);
  const daily: OverviewDay[] = Array.from({ length: days }, (_, index) => {
    const dayStart = start + index * DAY_MS;
    const inDay = current.filter((row) => row.created_at >= dayStart && row.created_at < dayStart + DAY_MS);
    return { day: new Date(dayStart).toISOString().slice(0, 10), ...totals(inDay) };
  });
  return {
    range,
    generatedAt: now,
    current: totals(current),
    previous: totals(previous),
    daily,
  };
}

/**
 * One row per asked question: when a saved user message has several attempts
 * (a failed answer and its retry), only the newest completed one counts, else
 * the newest failed one. The same rule the conversation view uses, so Overview
 * and Activity agree with each other and with what the asker sees.
 */
function latestAttempt(alias: string): string {
  return `NOT EXISTS (
    SELECT 1 FROM messages n
    WHERE n.parent_user_message_id = ${alias}.parent_user_message_id
      AND n.role = 'assistant' AND n.id <> ${alias}.id
      AND n.status IN ('completed', 'failed')
      AND (
        (n.status = 'completed' AND ${alias}.status = 'failed')
        OR (n.status = ${alias}.status
            AND (n.created_at > ${alias}.created_at
                 OR (n.created_at = ${alias}.created_at AND n.id > ${alias}.id)))
      )
  )`;
}

/** The latest thumbs on an assistant message (and its reason): only its asker can rate it. */
const FEEDBACK_OF = (alias: string, column: "value" | "reason" = "value") => `(
  SELECT f.${column} FROM message_feedback f WHERE f.message_id = ${alias}.id
  ORDER BY f.created_at DESC LIMIT 1
)`;

/**
 * `owner` limits a read to one principal's own chats (the public demo, where
 * every visitor is an admin but must not see other visitors' questions); null
 * reads every chat.
 */
const OWNED_BY = `(? IS NULL OR m.conversation_id IN (SELECT id FROM conversations WHERE owner_principal_id = ?))`;

export async function loadOverview(
  db: OperationsDatabase,
  now: number,
  owner: string | null = null,
  range: AdminRange = "7d",
): Promise<OverviewResponse> {
  const days = ADMIN_RANGE_DAYS[range];
  const { results } = await db
    .prepare(
      `SELECT m.created_at AS created_at, m.status AS status, m.answer_type AS answer_type,
              m.latency_ms AS latency_ms, ${FEEDBACK_OF("m")} AS feedback,
              (SELECT CASE WHEN json_valid(s.detail_json) THEN json_extract(s.detail_json, '$.mode') END
                 FROM turn_steps s WHERE s.message_id = m.id AND s.step = 'retrieve'
                 ORDER BY s.seq LIMIT 1) AS retrieve_mode
       FROM messages m
       WHERE m.role = 'assistant' AND m.status IN ('completed', 'failed')
         AND m.created_at >= ? AND m.created_at <= ?
         AND ${latestAttempt("m")}
         AND ${OWNED_BY}`,
    )
    .bind(windowStart(now, days) - days * DAY_MS, now, owner, owner)
    .all<TurnMetricRow>();
  return computeOverview(results, now, range);
}

type UnansweredRow = {
  created_at: number;
  question: string | null;
  best_candidate_department: string | null;
};

export async function loadUnanswered(
  db: OperationsDatabase,
  now: number,
  owner: string | null = null,
  range: AdminRange = "7d",
): Promise<UnansweredQuestion[]> {
  const { results } = await db
    .prepare(
      `SELECT m.created_at AS created_at, q.content AS question,
              m.best_candidate_department AS best_candidate_department
       FROM messages m
       JOIN messages q ON q.id = m.parent_user_message_id AND q.role = 'user'
       WHERE m.role = 'assistant' AND m.status = 'completed'
         AND m.answer_type = 'insufficient_evidence'
         AND m.created_at >= ? AND m.created_at <= ?
         AND ${latestAttempt("m")}
         AND ${OWNED_BY}
       ORDER BY m.created_at DESC, m.id DESC`,
    )
    .bind(windowStart(now, ADMIN_RANGE_DAYS[range]), now, owner, owner)
    .all<UnansweredRow>();

  const groups = new Map<string, UnansweredQuestion>();
  for (const row of results) {
    if (!row.question) {
      continue;
    }
    const key = normalizeRequestQuestion(row.question);
    if (!key) {
      continue;
    }
    // Rows arrive newest first: the first row of a group carries the latest wording.
    const group = groups.get(key);
    if (group) {
      group.asks += 1;
      if (!group.likelyDepartment && row.best_candidate_department) {
        group.likelyDepartment = row.best_candidate_department;
      }
    } else {
      groups.set(key, {
        question: row.question.trim().replace(/\s+/g, " ").slice(0, MAX_QUESTION_CHARS),
        asks: 1,
        lastAskedAt: row.created_at,
        requests: 0,
        ...(row.best_candidate_department ? { likelyDepartment: row.best_candidate_department } : {}),
      });
    }
  }
  if (groups.size === 0) {
    return [];
  }

  const keys = [...groups.keys()];
  const requestCounts = new Map<string, number>();
  for (let offset = 0; offset < keys.length; offset += 50) {
    const batch = keys.slice(offset, offset + 50);
    const counted = await db
      .prepare(
        `SELECT question_normalized AS key, COUNT(*) AS n FROM document_requests
         WHERE question_normalized IN (${batch.map(() => "?").join(",")})
           AND (? IS NULL OR principal_id = ?)
         GROUP BY question_normalized`,
      )
      .bind(...batch, owner, owner)
      .all<{ key: string; n: number }>();
    for (const item of counted.results) {
      requestCounts.set(item.key, item.n);
    }
  }
  for (const [key, group] of groups) {
    group.requests = requestCounts.get(key) ?? 0;
  }
  return [...groups.values()]
    .sort((a, b) => b.asks - a.asks || b.lastAskedAt - a.lastAskedAt)
    .slice(0, MAX_UNANSWERED);
}

/**
 * Outcome precedence: a recorded approval decision (approved, rejected or
 * expired), then a failed or unavailable turn, then each refusal type, then
 * answered. A pending approval is still answered. The categories partition the turns.
 */
const ACTIVITY_CTE = `
  WITH activity AS (
    SELECT m.id AS id, m.created_at AS created_at, m.latency_ms AS latency_ms,
           COALESCE(u.name, p.subject) AS person,
           COALESCE(q.content, '') AS question,
           (SELECT COUNT(DISTINCT COALESCE(e.document_id, e.source))
              FROM evidence_snapshots e
              WHERE e.message_id = m.id
                AND e.citation_label IN (
                  SELECT c.value
                  FROM json_each(CASE WHEN json_valid(m.structured_paragraphs_json)
                                       AND json_type(m.structured_paragraphs_json) = 'array'
                                      THEN m.structured_paragraphs_json ELSE '[]' END) p,
                       json_each(p.value, '$.citations') c
                )) AS sources,
           ${FEEDBACK_OF("m")} AS feedback,
           ${FEEDBACK_OF("m", "reason")} AS reason,
           CASE
             WHEN ap.status = 'approved' THEN 'approved'
             WHEN ap.status = 'rejected' THEN 'denied'
             WHEN ap.status = 'expired' THEN 'expired'
             WHEN m.status = 'failed' OR m.answer_type = 'unavailable' THEN 'error'
             WHEN m.answer_type = 'insufficient_evidence' THEN 'no_evidence'
             WHEN m.answer_type = 'invalid_citation' THEN 'invalid_citation'
             WHEN m.answer_type = 'must_retrieve' THEN 'must_retrieve'
             ELSE 'answered'
           END AS outcome
    FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    JOIN principals p ON p.id = c.owner_principal_id
    LEFT JOIN auth_users u ON u.id = p.id
    LEFT JOIN messages q ON q.id = m.parent_user_message_id
    LEFT JOIN approvals ap ON ap.run_id = (
      SELECT r.id FROM agent_runs r WHERE r.evidence_message_id = m.id
      ORDER BY r.created_at DESC, r.id DESC LIMIT 1
    )
    WHERE m.role = 'assistant' AND m.status IN ('completed', 'failed')
      AND m.created_at >= ? AND m.created_at <= ?
      AND ${latestAttempt("m")}
      AND (? IS NULL OR c.owner_principal_id = ?)
  )`;

type ActivitySqlRow = {
  id: string;
  created_at: number;
  latency_ms: number | null;
  person: string;
  question: string;
  sources: number;
  outcome: ActivityOutcome;
  feedback: FeedbackValue | null;
  reason: FeedbackReason | null;
};

/** A picked vote or reason: the two sets of values don't overlap. Binds the pick three times. */
const FEEDBACK_PICKED = "(? IS NULL OR feedback = ? OR reason = ?)";

const CURSOR_PATTERN = /^(\d{1,16})~([A-Za-z0-9][A-Za-z0-9._-]{0,127})$/;

export type ActivityCursor = { createdAt: number; id: string };

export function encodeActivityCursor(row: { created_at: number; id: string }): string {
  return `${row.created_at}~${row.id}`;
}

export function parseActivityCursor(value: string): ActivityCursor | null {
  const match = CURSOR_PATTERN.exec(value);
  return match ? { createdAt: Number(match[1]), id: match[2] } : null;
}

export async function loadActivity(
  db: OperationsDatabase,
  input: {
    now: number;
    outcome: ActivityOutcome | null;
    feedback?: ActivityFeedback | null;
    range?: AdminRange;
    cursor: ActivityCursor | null;
    limit: number;
    owner?: string | null;
  },
): Promise<ActivityResponse> {
  const owner = input.owner ?? null;
  const feedback = input.feedback ?? null;
  const range = input.range ?? "7d";
  const window = [windowStart(input.now, ADMIN_RANGE_DAYS[range]), input.now, owner, owner];
  // Each facet's counts honour the other facet's filter, so a count always matches what picking it shows.
  const [countRows, feedbackRows] = await Promise.all([
    db
      .prepare(
        `${ACTIVITY_CTE} SELECT outcome, COUNT(*) AS n FROM activity
         WHERE ${FEEDBACK_PICKED} GROUP BY outcome`,
      )
      .bind(...window, feedback, feedback, feedback)
      .all<{ outcome: ActivityOutcome; n: number }>(),
    db
      .prepare(
        `${ACTIVITY_CTE} SELECT feedback, reason, COUNT(*) AS n FROM activity
         WHERE feedback IS NOT NULL AND (? IS NULL OR outcome = ?) GROUP BY feedback, reason`,
      )
      .bind(...window, input.outcome, input.outcome)
      .all<{ feedback: FeedbackValue; reason: FeedbackReason | null; n: number }>(),
  ]);
  const counts = Object.fromEntries(ACTIVITY_OUTCOMES.map((outcome) => [outcome, 0])) as Record<
    ActivityOutcome,
    number
  >;
  for (const row of countRows.results) {
    counts[row.outcome] = row.n;
  }
  const feedbackCounts = Object.fromEntries(ACTIVITY_FEEDBACK.map((value) => [value, 0])) as Record<
    ActivityFeedback,
    number
  >;
  for (const row of feedbackRows.results) {
    feedbackCounts[row.feedback] += row.n;
    if (row.reason) feedbackCounts[row.reason] += row.n;
  }

  const filters: string[] = [];
  const params: unknown[] = [...window];
  if (input.outcome) {
    filters.push("outcome = ?");
    params.push(input.outcome);
  }
  if (feedback) {
    filters.push(FEEDBACK_PICKED);
    params.push(feedback, feedback, feedback);
  }
  if (input.cursor) {
    filters.push("(created_at < ? OR (created_at = ? AND id < ?))");
    params.push(input.cursor.createdAt, input.cursor.createdAt, input.cursor.id);
  }
  params.push(input.limit + 1);
  const { results } = await db
    .prepare(
      `${ACTIVITY_CTE}
       SELECT id, created_at, latency_ms, person, question, sources, outcome, feedback, reason FROM activity
       ${filters.length ? `WHERE ${filters.join(" AND ")}` : ""}
       ORDER BY created_at DESC, id DESC LIMIT ?`,
    )
    .bind(...params)
    .all<ActivitySqlRow>();
  const page = results.slice(0, input.limit);
  const rows: ActivityRow[] = page.map((row) => ({
    messageId: row.id,
    createdAt: row.created_at,
    person: row.person,
    question: row.question.slice(0, MAX_QUESTION_CHARS),
    outcome: row.outcome,
    sources: row.sources,
    latencyMs: row.latency_ms,
    feedback: row.feedback,
    feedbackReason: row.reason,
  }));
  return {
    range,
    total: ACTIVITY_OUTCOMES.reduce((sum, outcome) => sum + counts[outcome], 0),
    counts,
    feedbackCounts,
    rows,
    nextCursor:
      results.length > input.limit ? encodeActivityCursor(page[page.length - 1]) : null,
  };
}

/** The latest approval decision for the run that answered a message, or null when it proposed no action. */
export async function approvalStatusForMessage(
  db: OperationsDatabase,
  messageId: string,
): Promise<"pending" | "approved" | "rejected" | "expired" | null> {
  const row = await db
    .prepare(
      `SELECT ap.status AS status FROM approvals ap
       WHERE ap.run_id = (
         SELECT r.id FROM agent_runs r WHERE r.evidence_message_id = ?
         ORDER BY r.created_at DESC, r.id DESC LIMIT 1
       )
       ORDER BY ap.created_at DESC LIMIT 1`,
    )
    .bind(messageId)
    .first<{ status: "pending" | "approved" | "rejected" | "expired" }>();
  return row?.status ?? null;
}

export async function assistantMessageExists(
  db: OperationsDatabase,
  messageId: string,
  owner: string | null = null,
): Promise<boolean> {
  const row = await db
    .prepare(`SELECT 1 AS present FROM messages m WHERE m.id = ? AND m.role = 'assistant' AND ${OWNED_BY}`)
    .bind(messageId, owner, owner)
    .first<{ present: number }>();
  return row !== null;
}
