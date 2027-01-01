import { createHash, timingSafeEqual } from "node:crypto";

import { errorCause, writeOperationalLog } from "../../../../src/lib/cf/operational-log";
import { withRequestId } from "../../../../src/lib/cf/request-id";
import { CHAT_RETENTION_MONTHS } from "../../../../src/lib/contracts/chat-retention";
import { MODELS_SERVICE } from "../../../../src/lib/models/ai-health";
import type { ModelBackendEnv } from "../../../../src/lib/models/model-backend";
import { openRouterAccountProblems, type OpenRouterAccountCode } from "../../../../src/lib/models/openrouter-account";
import { retentionCutoff } from "../../../../src/lib/store/chat-retention";
import { driveFailingSince, WAITING_DRIVE_SYNCS } from "../../../../src/lib/store/drive-folders";
import { ERASE_UNFINISHED } from "../../../../src/lib/store/erase-person";

/** Every code the check can answer with. docs/runbooks/operations.md says what each means and what to do. */
type HealthCode =
  | "CORPUS_DB_DOWN"
  | "CORPUS_DB_NEARLY_FULL"
  | "NO_LIVE_DOCUMENTS"
  | "UPLOAD_STUCK"
  | "DRAFT_STUCK"
  | "DRAFT_WAITING"
  | "SYNC_STUCK"
  | "SYNC_FAILING"
  | "OPERATIONS_DB_DOWN"
  | "OPERATIONS_DB_NEARLY_FULL"
  | "APPROVAL_STUCK"
  | "ERASE_STUCK"
  | "OLD_CHATS_STUCK"
  | "QUESTIONS_FAILING"
  | "OPENROUTER_FAILING"
  | OpenRouterAccountCode
  | "VECTORIZE_FAILING";

type HealthDb = {
  prepare(query: string): {
    bind(...values: unknown[]): {
      all<T>(): Promise<{ results: T[]; meta: { size_after?: number } }>;
    };
  };
};

export type DeepHealthEnv = Pick<ModelBackendEnv, "MODEL_BACKEND" | "OPENROUTER_API_KEY"> & {
  HEALTH_CHECK_TOKEN?: string;
  CORPUS_DB?: unknown;
  OPERATIONS_DB?: unknown;
  VECTORIZE?: unknown;
};

const HOUR_MS = 60 * 60 * 1000;
/** Work nothing has touched for this long is stuck: each step retries for minutes. It's also how far back "failing now" looks. */
export const STUCK_AFTER_MS = 3 * HOUR_MS;
/** How long a connection may fail to sync, or a Drive sync that removes documents or changes readers may wait. */
const NOT_ARRIVING_MS = 24 * HOUR_MS;
/** How long a checked draft, or what a Drive sync found, may wait for someone to publish it: the syncs behind it wait too. */
const READY_DRAFT_WAITS_MS = 48 * HOUR_MS;
/** How far behind the deleting of old chats may be: a rule that was just set can leave many, a bounded number a run. */
const OLD_CHATS_GRACE_MS = 24 * HOUR_MS;
/** A sync gets 2 hours (SYNC_DEADLINE_MS), then maintenance ends it within minutes. */
const SYNC_GRACE_MS = HOUR_MS;
/** 80% of the 10 GB a D1 database can hold on Workers Paid, which can't be raised. */
const NEARLY_FULL_BYTES = 8_000_000_000;

/** The open draft hasn't moved since `since` and nobody has to act on it: it was left half built, or its work died. Overview asks too. */
export const draftStuck = (since: string, day: string) => `EXISTS (
  SELECT 1 FROM drafts d JOIN corpus_generations g ON g.id = d.generation_id
  LEFT JOIN draft_checks c ON c.generation_id = d.generation_id
  WHERE d.closed_at IS NULL AND g.state IN ('draft', 'indexing', 'reconciling') AND COALESCE(c.status, '') <> 'failed'
    AND MAX(
      g.updated_at,
      COALESCE(c.started_at + CASE c.status WHEN 'paused' THEN ${day} ELSE 0 END, 0),
      COALESCE((SELECT created_at FROM chunks WHERE generation_id = d.generation_id ORDER BY id DESC LIMIT 1), 0),
      COALESCE((SELECT MAX(created_at) FROM draft_actions WHERE generation_id = d.generation_id), 0),
      COALESCE((SELECT MAX(f.updated_at) FROM upload_files f JOIN upload_batches b ON b.id = f.batch_id
                WHERE b.generation_id = d.generation_id), 0)
    ) < ${since}
)`;

/**
 * One row, one column per problem. A draft counts as moving while its state, files, passages, changes or checks do. One
 * that is ready or failed its checks waits for a person, who is told in time, and a paused one tries again every UTC day.
 * What a Drive sync found counts from when it was first found, however often its draft gave way and was made again. A
 * connection fails when its syncs do, or when a due folder isn't checked at all with no draft in the way.
 * Binds: ?1 the time work is stuck from, ?2 the same for a sync's deadline, ?3 a day in ms, ?4 the time a ready draft
 * has waited too long from, ?5 the same for removed documents, changed readers and failing syncs.
 */
const CORPUS_SQL = `SELECT
  EXISTS (SELECT 1 FROM corpus_generations WHERE state IN ('active', 'archived') OR promoted_at IS NOT NULL)
    AND NOT EXISTS (
      SELECT 1 FROM corpus_state s JOIN corpus_generations g ON g.id = s.active_generation_id
      WHERE s.singleton = 1 AND g.state = 'active'
    ) AS NO_LIVE_DOCUMENTS,
  EXISTS (
    SELECT 1 FROM drafts d JOIN upload_batches b ON b.generation_id = d.generation_id
    JOIN upload_files f ON f.batch_id = b.id
    WHERE d.closed_at IS NULL AND f.stage NOT IN ('ready', 'failed') AND f.updated_at < ?1
  ) AS UPLOAD_STUCK,
  ${draftStuck("?1", "?3")} AS DRAFT_STUCK,
  EXISTS (
    SELECT 1 FROM drafts d JOIN draft_checks c ON c.generation_id = d.generation_id
    WHERE d.closed_at IS NULL AND ((c.status = 'failed' AND c.finished_at < ?1) OR (c.status = 'passed' AND c.finished_at < ?4))
  ) OR EXISTS (
    SELECT 1 FROM (${WAITING_DRIVE_SYNCS}) WHERE finished_at < ?4 OR (takes_away AND finished_at < ?5)
  ) AS DRAFT_WAITING,
  EXISTS (SELECT 1 FROM connector_syncs WHERE status IN ('queued', 'running') AND deadline_at < ?2)
    OR EXISTS (SELECT 1 FROM drive_syncs WHERE status IN ('queued', 'running') AND deadline_at < ?2) AS SYNC_STUCK,
  EXISTS (SELECT 1 FROM connectors WHERE status <> 'revoked' AND sync_failing_since < ?5)
    OR EXISTS (
      SELECT 1 FROM drive_folders f WHERE f.state = 'connected' AND ${driveFailingSince("?5", "?1")} < ?5
    ) AS SYNC_FAILING`;

/**
 * An approval nobody decided on isn't stuck, an approved one that never ran is. Vectorize has no health events of its
 * own: a search it fails runs on keywords, and the turn's steps say so. Questions are read by how they ended, as one
 * failing model hides among another's good calls. The models fail when the newest three calls did: one bad call is no
 * outage. Only failures of the app or its services count, and a question that ended by what a person did is left out. An erase and the deleting of old chats are read by what they should have
 * deleted, so one failed run is no problem and a job that never runs is.
 * Binds: ?1 as above, ?2 what `oldChatsBinds` says.
 */
const OPERATIONS_SQL = `SELECT
  EXISTS (
    SELECT 1 FROM approvals a JOIN agent_runs r ON r.id = a.run_id
    WHERE a.status = 'approved' AND r.status = 'pending_approval' AND a.expires_at < ?1
  ) AS APPROVAL_STUCK,
  EXISTS (SELECT 1 FROM auth_users WHERE erased_at < ?1 AND ${ERASE_UNFINISHED}) AS ERASE_STUCK,
  EXISTS (
    SELECT 1 FROM chat_retention r JOIN json_each(?2, '$.cutoffs') cutoff ON cutoff.key = CAST(r.months AS TEXT)
    JOIN conversations c ON c.updated_at < cutoff.value
    WHERE r.updated_at < ?2 ->> 'savedBefore'
      AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.created_at >= cutoff.value)
  ) AS OLD_CHATS_STUCK,
  (
    SELECT COUNT(*) = 3 AND MIN(outage) FROM (
      SELECT json_extract(s.detail_json, '$.answerType') = 'unavailable'
        AND COALESCE(json_extract(s.detail_json, '$.reason'), '') IN ('search_failed', 'model_error', 'wall_time', 'internal_error') AS outage
      FROM messages m JOIN turn_steps s ON s.message_id = m.id AND s.step = 'result'
      WHERE m.role = 'assistant' AND m.status IN ('completed', 'failed') AND m.created_at >= ?1
        AND COALESCE(json_extract(s.detail_json, '$.reason'), '') NOT IN ('stopped', 'busy', 'file_gone')
      ORDER BY m.created_at DESC LIMIT 3
    )
  ) AS QUESTIONS_FAILING,
  (
    SELECT COUNT(*) = 3 AND MIN(status = 'error') FROM (
      SELECT status FROM service_health_events WHERE service = '${MODELS_SERVICE}' AND at >= ?1 ORDER BY at DESC, seq DESC LIMIT 3
    )
  ) AS OPENROUTER_FAILING,
  (
    SELECT COUNT(*) = 3 AND MIN(mode = 'keyword_only') FROM (
      SELECT json_extract(s.detail_json, '$.mode') AS mode
      FROM messages m JOIN turn_steps s ON s.message_id = m.id AND s.step = 'retrieve'
      WHERE m.role = 'assistant' AND m.status IN ('completed', 'failed') AND m.created_at >= ?1
      ORDER BY m.created_at DESC LIMIT 3
    )
  ) AS VECTORIZE_FAILING`;

/** For each time an admin can pick, before when a chat should be long gone, and from when a rule is too new to judge. */
function oldChatsBinds(now: number): string {
  const due = now - OLD_CHATS_GRACE_MS;
  return JSON.stringify({
    savedBefore: due,
    cutoffs: Object.fromEntries(CHAT_RETENTION_MONTHS.map((months) => [months, retentionCutoff(due, months)])),
  });
}

/** The problems of one database, from one read-only query. Its answer also carries the database's size. */
async function databaseProblems(
  db: unknown,
  sql: string,
  binds: (number | string)[],
  codes: { down: HealthCode; nearlyFull: HealthCode },
  requestId: string,
): Promise<HealthCode[]> {
  const started = Date.now();
  try {
    const { results, meta } = await (db as HealthDb).prepare(sql).bind(...binds).all<Record<HealthCode, number>>();
    if (results.length !== 1 || typeof meta.size_after !== "number") {
      throw new Error("the health query came back incomplete");
    }
    const found = (Object.entries(results[0]) as [HealthCode, number][]).filter(([, problem]) => problem === 1);
    return [...(meta.size_after >= NEARLY_FULL_BYTES ? [codes.nearlyFull] : []), ...found.map(([code]) => code)];
  } catch (error) {
    writeOperationalLog({
      requestId,
      operation: "health-deep",
      status: "error",
      durationMs: Date.now() - started,
      errorCode: codes.down,
      cause: errorCause(error),
    });
    return [codes.down];
  }
}

const digest = (value: string) => createHash("sha256").update(value).digest();

/** Compared as digests, so neither the time nor the length says anything about the token. No token set: nobody may ask. */
function mayAsk(headers: Headers, token: string | undefined): boolean {
  return Boolean(token) && timingSafeEqual(digest(headers.get("authorization") ?? ""), digest(`Bearer ${token}`));
}

/**
 * `GET /health/deep`: is anything down, stuck, failing or nearly full? For the scheduled check in
 * .github/workflows/health.yml, whose logs can be public: it answers with fixed codes only. Without the right token
 * it's a 404 that reads no database.
 */
export async function handleDeepHealthRoute(input: {
  request: Request;
  path: string;
  env: DeepHealthEnv;
  requestId: string;
}): Promise<Response | null> {
  const { request, path, env, requestId } = input;
  if (request.method !== "GET" || path !== "/health/deep") {
    return null;
  }
  const headers = withRequestId(new Headers({ "cache-control": "no-store" }), requestId);
  if (!mayAsk(request.headers, env.HEALTH_CHECK_TOKEN)) {
    return new Response("not found", { status: 404, headers });
  }
  const now = Date.now();
  const stuckBefore = now - STUCK_AFTER_MS;
  const [corpus, operations, account] = await Promise.all([
    databaseProblems(
      env.CORPUS_DB,
      CORPUS_SQL,
      [stuckBefore, now - SYNC_GRACE_MS, 24 * HOUR_MS, now - READY_DRAFT_WAITS_MS, now - NOT_ARRIVING_MS],
      { down: "CORPUS_DB_DOWN", nearlyFull: "CORPUS_DB_NEARLY_FULL" },
      requestId,
    ),
    databaseProblems(
      env.OPERATIONS_DB,
      OPERATIONS_SQL,
      [stuckBefore, oldChatsBinds(now)],
      { down: "OPERATIONS_DB_DOWN", nearlyFull: "OPERATIONS_DB_NEARLY_FULL" },
      requestId,
    ),
    // Not asked where OpenRouter isn't used: no key on a developer's machine, or switched back to Workers AI.
    env.OPENROUTER_API_KEY && env.MODEL_BACKEND !== "workers-ai" ? openRouterAccountProblems({ apiKey: env.OPENROUTER_API_KEY, now }) : [],
  ]);
  // With no index bound, every search runs on keywords by design.
  const codes = [...corpus, ...operations, ...account].filter((code) => code !== "VECTORIZE_FAILING" || env.VECTORIZE !== undefined);
  writeOperationalLog({ requestId, operation: "health-deep", status: codes.length ? "error" : "ok", durationMs: Date.now() - now });
  return Response.json({ ok: codes.length === 0, codes }, { status: codes.length ? 503 : 200, headers });
}
