import { writeOperationalLog } from "../../../../src/lib/cf/operational-log";
import { BoundedIdError, parseBoundedId } from "../../../../src/lib/cf/bounded-id";
import { withRequestId } from "../../../../src/lib/cf/request-id";
import {
  WorkerNotFoundError,
  WorkerValidationError,
} from "../../../../src/lib/cf/worker-errors";
import { startEvalRun, type EvalRunQueue } from "../../../../src/lib/brain/eval-run";
import { ANSWER_KEY, answerKeyOf, EXPECTED_DOCUMENT_IDS, questionsFor } from "../../../../src/lib/eval/asked-questions";
import { FULL_CHECK } from "../../../../src/lib/eval/full-check";
import { holdsSampleCompany } from "../../../../src/lib/sample-company";
import { withApprovalStatus } from "../../../../src/lib/brain/turn-trace";
import {
  caseDocumentIds,
  caseOutcomes,
  evalRunView,
  listEvalRuns,
  loadEvalRunDetail,
  scoredCases,
} from "../../../../src/lib/store/eval-runs";
import type { DirectoryRecord } from "../../../../src/lib/auth/principal";
import {
  ACTIVITY_OUTCOMES,
  EVAL_RUNS_PER_DAY,
  NOTHING_TO_ASK,
  HEALTH_DETAIL_CODES,
  type ActivityOutcome,
  type HealthDetailCode,
  type HealthResponse,
  type HealthRow,
  type HealthService,
  STALE_AUDIT_MS,
  ACTIVITY_FEEDBACK,
  type ActivityFeedback,
  type EvalRunDetailResponse,
  type AdminRange,
  parseAdminRange,
} from "../../../../src/lib/contracts/admin-metrics";
import {
  ACTIVITY_PAGE_DEFAULT,
  ACTIVITY_PAGE_MAX,
  approvalStatusForMessage,
  assistantMessageExists,
  loadActivity,
  loadOverview,
  parseActivityCursor,
} from "../../../../src/lib/store/admin-metrics";
import { activeGenerationId, type SqlExecutor } from "../../../../src/lib/store/corpus-d1";
import { readableTitles } from "../../../../src/lib/store/library-queries";
import type { OperationsDatabase } from "../../../../src/lib/store/conversations";
import { loadLatestServiceHealth } from "../../../../src/lib/store/service-health";
import { loadTurnSteps } from "../../../../src/lib/store/turn-steps";
import { companyQuestionsToday, limitsHold } from "../../../../src/lib/store/question-counts";
import { QUESTIONS_PER_COMPANY } from "../../../../src/lib/contracts/question-limits";
import { loadTokenUsage } from "../../../../src/lib/store/token-usage-metrics";
import { AI_GATEWAY_SERVICE, WORKERS_AI_SERVICE } from "../../../../src/lib/models/ai-health";
import { resolveChatBackend, type ChatBackendEnv } from "../../../../src/lib/models/chat-backend";
import type { WorkersAiRunner } from "../../../../src/lib/embeddings/workers-ai-embed";
import { isDemoMode } from "../../../../src/lib/demo/demo-mode";
import { draftStuck, STUCK_AFTER_MS } from "./health-deep";

type MetricsEnv = ChatBackendEnv & {
  CORPUS_DB?: unknown;
  OPERATIONS_DB: unknown;
  DEMO_MODE?: string;
  IDENTITY_MODE?: string;
  /** Evals exist only where our made-up company does: their questions are about its documents. */
  RUNTIME_ENV?: string;
  /** `vertex-gateway` adds the AI Gateway row: the answer model's calls go through it. */
  CHAT_BACKEND?: string;
  /** Names the model an eval run starts with; its steps do the calls. */
  AI?: unknown;
  /** Carries eval run steps beside approval resumes (src/lib/brain/eval-run.ts). */
  APPROVAL_RESUME_QUEUE?: EvalRunQueue;
};

function json(body: unknown, requestId: string, status = 200): Response {
  const response = Response.json(body, { status, headers: withRequestId(new Headers(), requestId) });
  response.headers.set("cache-control", "no-store");
  return response;
}

/** Overview and Activity read 7 or 30 days; any other range is refused. */
function requireRange(url: URL): AdminRange {
  const range = parseAdminRange(url.searchParams.get("range"));
  if (!range) {
    throw new WorkerValidationError();
  }
  return range;
}

type AuditRow = { status: string; missing_count: number; orphan_count: number; created_at: number };

const UNREACHABLE: HealthRow[] = [
  { service: "corpus_db", status: "error", detail: "unreachable" },
  { service: "vector_index", status: "error", detail: "unreachable" },
];

/** The latest audit of the active generation. A clean audit older than STALE_AUDIT_MS is stale. */
function vectorRow(generationId: string, audit: AuditRow | null, now: number): HealthRow {
  const vector = (status: HealthRow["status"], detail: HealthDetailCode): HealthRow => ({
    service: "vector_index",
    status,
    detail,
    generationId,
    ...(audit ? { at: audit.created_at } : {}),
  });
  if (!audit) {
    return vector("warning", "no_audit");
  }
  if (audit.status === "partial") {
    return vector("warning", "audit_partial");
  }
  if (audit.status === "unsupported") {
    return vector("warning", "audit_unsupported");
  }
  if (audit.missing_count > 0 || audit.orphan_count > 0) {
    return vector("error", "drift");
  }
  if (now - audit.created_at > STALE_AUDIT_MS) {
    return vector("warning", "stale_audit");
  }
  return vector("ok", "synced");
}

type GenerationRow = { updated_at: number };
type NewerDraftRow = { state: string; updated_at: number; checks: "running" | "passed" | "failed" | "paused" | null };

/**
 * Index freshness: a draft newer than the active generation that failed or waits
 * for an admin or hasn't moved for hours, else one still being built or checked, else when the active
 * generation went live. A discarded draft is an admin's choice, not a failure.
 */
async function indexRow(corpus: SqlExecutor, generationId: string, now: number): Promise<HealthRow> {
  // All reads at once: the newer-draft query reads the active generation's time itself.
  const [active, newer, open] = await Promise.all([
    corpus
      .prepare(`SELECT updated_at FROM corpus_generations WHERE id = ?`)
      .bind(generationId)
      .first<GenerationRow>(),
    corpus
      .prepare(
        `SELECT state, updated_at, (SELECT status FROM draft_checks c WHERE c.generation_id = g.id) AS checks
         FROM corpus_generations g
         WHERE id <> ? AND updated_at >= (SELECT updated_at FROM corpus_generations WHERE id = ?)
           AND state IN ('draft', 'indexing', 'reconciling', 'ready', 'failed')
           AND NOT (state = 'failed' AND error_code = 'DISCARDED')
         ORDER BY updated_at DESC LIMIT 1`,
      )
      .bind(generationId, generationId)
      .first<NewerDraftRow>(),
    corpus
      .prepare(`SELECT ${draftStuck("?1", "?2")} AS stuck`)
      .bind(now - STUCK_AFTER_MS, 24 * 60 * 60 * 1000)
      .first<{ stuck: number }>(),
  ]);
  if (!active) {
    throw new Error("active generation is missing from corpus_generations");
  }
  if (newer?.state === "failed") {
    return { service: "index", status: "warning", detail: "draft_failed", at: newer.updated_at };
  }
  // The same states as Sources' card (draftState in sources-view.ts): these three go nowhere by themselves today.
  const checked = newer?.state === "reconciling" || newer?.state === "ready";
  if (newer && checked && newer.checks === "failed") {
    return { service: "index", status: "warning", detail: "draft_checks_failed", at: newer.updated_at };
  }
  if (newer && checked && newer.checks === "paused") {
    return { service: "index", status: "warning", detail: "draft_checks_paused", at: newer.updated_at };
  }
  if (newer?.state === "ready" && newer.checks === "passed") {
    return { service: "index", status: "warning", detail: "draft_ready", at: newer.updated_at };
  }
  if (newer && open?.stuck) {
    return { service: "index", status: "warning", detail: "draft_stuck", at: newer.updated_at };
  }
  if (newer) {
    return { service: "index", status: "ok", detail: "draft_in_progress", at: newer.updated_at };
  }
  return { service: "index", status: "ok", detail: "active", generationId, at: active.updated_at };
}

/**
 * The corpus database, then (with an active generation) the vector index audit
 * and index freshness. A failing read marks its own row unreachable and leaves
 * the rest. The connectors have their own routes, which Overview reads too.
 */
async function corpusHealth(corpus: SqlExecutor | undefined, now: number): Promise<HealthRow[]> {
  if (!corpus) {
    return UNREACHABLE;
  }
  let generationId: string | null;
  try {
    // Reading the active generation is the reachability probe: a failure here marks the database unreachable.
    generationId = await activeGenerationId(corpus);
  } catch {
    return UNREACHABLE;
  }
  const corpusRow: HealthRow = { service: "corpus_db", status: "ok", detail: "ok" };
  if (!generationId) {
    return [corpusRow, { service: "vector_index", status: "warning", detail: "no_active_generation" }];
  }
  const activeId = generationId;
  const unreachable = (service: HealthService): HealthRow => ({ service, status: "error", detail: "unreachable" });
  const [vector, index] = await Promise.all([
    corpus
      .prepare(
        `SELECT status, missing_count, orphan_count, created_at FROM reconciliation_audits
         WHERE generation_id = ? ORDER BY created_at DESC LIMIT 1`,
      )
      .bind(activeId)
      .first<AuditRow>()
      .then((audit) => vectorRow(activeId, audit, now), () => unreachable("vector_index")),
    indexRow(corpus, activeId, now).catch(() => unreachable("index")),
  ]);
  return [corpusRow, vector, index];
}

async function loadHealth(env: MetricsEnv, now: number): Promise<HealthResponse> {
  const operations = env.OPERATIONS_DB as OperationsDatabase;
  const corpusRowsLoad = corpusHealth(env.CORPUS_DB as SqlExecutor | undefined, now);
  if (isDemoMode(env)) {
    const corpusRows = await corpusRowsLoad;
    // The demo has no model or vector index: it reports only what it runs.
    return { services: corpusRows.filter((row) => row.service !== "vector_index"), checkedAt: now };
  }
  const modelRow = async (service: typeof WORKERS_AI_SERVICE | typeof AI_GATEWAY_SERVICE): Promise<HealthRow> => {
    const event = await loadLatestServiceHealth(operations, service);
    return event
      ? { service, status: event.status, detail: event.code, at: event.at }
      : { service, status: "warning", detail: "no_calls_yet" };
  };
  // The model rows read the operations database, so they run beside the corpus checks.
  const [corpusRows, ...models] = await Promise.all([
    corpusRowsLoad,
    modelRow(WORKERS_AI_SERVICE),
    ...(env.CHAT_BACKEND === "vertex-gateway" ? [modelRow(AI_GATEWAY_SERVICE)] : []),
  ]);
  return { services: [...corpusRows, ...models], checkedAt: now };
}

const EVAL_RUN_REFUSED = {
  busy: { status: 409, code: "CONFLICT", message: "An eval run is already running. Wait for it to finish." },
  daily_limit: {
    status: 429,
    code: "RATE_LIMITED",
    message: `Evals can run ${EVAL_RUNS_PER_DAY} times a day, and today's runs are used up. Try again tomorrow.`,
  },
  company_limit: {
    status: 429,
    code: "RATE_LIMITED",
    message: `Your company doesn't have enough of today's ${QUESTIONS_PER_COMPANY.toLocaleString("en")} questions left for a whole run. Try again tomorrow.`,
  },
  nothing_to_ask: {
    status: 409,
    code: "CONFLICT",
    message: NOTHING_TO_ASK,
  },
} as const;

/**
 * Admin metrics and eval runs. The /admin/ gate in index.ts has already
 * required admin, and the demo gate has refused every write.
 * Returns null for paths it does not own.
 */
export async function handleAdminMetricsRoute(input: {
  request: Request;
  path: string;
  env: MetricsEnv;
  principal: DirectoryRecord;
  requestId: string;
  started: number;
}): Promise<Response | null> {
  const { request, path, env, principal, requestId, started } = input;
  const traceMatch = path.match(/^\/admin\/activity\/([^/]+)$/);
  const runMatch = path.match(/^\/admin\/evals\/runs\/([^/]+)$/);
  const startRun = path === "/admin/evals/runs" && request.method === "POST";
  const owned =
    path === "/admin/overview" ||
    path === "/admin/health" ||
    path === "/admin/activity" ||
    path === "/admin/evals/runs" ||
    traceMatch !== null ||
    runMatch !== null;
  if (path.startsWith("/admin/evals/") && !holdsSampleCompany(env)) {
    return null;
  }
  if (!owned || (request.method !== "GET" && !startRun)) {
    return null;
  }
  const url = new URL(request.url);
  const operations = env.OPERATIONS_DB as OperationsDatabase;
  const corpus = env.CORPUS_DB as SqlExecutor | undefined;
  const now = Date.now();
  // Demo visitors are all admins: each sees only their own questions and traces.
  const owner = isDemoMode(env) ? principal.id : null;
  const done = (operation: string) =>
    writeOperationalLog({
      requestId,
      principalKind: principal.kind,
      operation,
      status: "ok",
      durationMs: Date.now() - started,
    });

  /** Of these documents, the ones this admin can read. No corpus: none. */
  const titlesOf = async (documentIds: readonly string[]): Promise<Map<string, string>> => {
    if (!corpus) return new Map();
    const reader = { userId: principal.id, roles: principal.roles, departments: principal.departments };
    return (await readableTitles(corpus, reader, documentIds)).titles;
  };

  if (startRun) {
    if (!env.APPROVAL_RESUME_QUEUE || !corpus) {
      throw new Error("eval runs need the Brain queue and corpus bindings");
    }
    const outcome = await startEvalRun({
      operations,
      corpus,
      principal,
      queue: env.APPROVAL_RESUME_QUEUE,
      turn: { ai: env.AI as WorkersAiRunner | undefined, chatBackend: resolveChatBackend(env) },
      now,
    });
    if (outcome.status !== "started") {
      const { status, ...body } = EVAL_RUN_REFUSED[outcome.status];
      return json(body, requestId, status);
    }
    const detail = await loadEvalRunDetail(operations, outcome.runId);
    if (!detail) {
      throw new Error("a started eval run is missing");
    }
    done("admin-eval-run-start");
    // Nothing is answered yet, so no read rights are needed to show it.
    return json({ run: evalRunView(detail.run, new Map()) }, requestId, 202);
  }

  if (path === "/admin/evals/runs") {
    const [runs, titles] = await Promise.all([listEvalRuns(operations), titlesOf(EXPECTED_DOCUMENT_IDS)]);
    done("admin-eval-runs");
    return json(
      { runs: runs.map((run) => evalRunView(run, titles)), askable: questionsFor(titles).length },
      requestId,
    );
  }

  if (runMatch) {
    let runId: string;
    try {
      runId = parseBoundedId(decodeURIComponent(runMatch[1]), "eval run id");
    } catch (error) {
      if (error instanceof BoundedIdError || error instanceof URIError) {
        throw new WorkerNotFoundError();
      }
      throw error;
    }
    const detail = await loadEvalRunDetail(operations, runId);
    if (!detail) {
      throw new WorkerNotFoundError();
    }
    // Built with this admin's own read rights: the run may have answered as another admin.
    const { cases } = detail.run;
    const titles = await titlesOf(caseDocumentIds(cases));
    const run = evalRunView(detail.run, titles);
    const body: EvalRunDetailResponse = {
      run,
      previous: detail.previous ? { id: detail.previous.id, startedAt: detail.previous.startedAt } : null,
      ...caseOutcomes(cases, detail.previous?.cases ?? [], titles),
      // The full check is scored by this build's key, so a run scored by another isn't set beside it.
      fullCheckPassed:
        run.status === "completed" && answerKeyOf(run.retrievalConfigVersion) === ANSWER_KEY
          ? scoredCases(cases, titles).filter((item) => !FULL_CHECK.failedIds.includes(item.id)).length
          : null,
    };
    done("admin-eval-run");
    return json(body, requestId);
  }

  if (path === "/admin/overview") {
    const range = requireRange(url);
    const [overview, tokenUsage, questionsToday] = await Promise.all([
      loadOverview(operations, now, owner, range),
      loadTokenUsage(operations, now, owner),
      limitsHold(env) ? companyQuestionsToday(operations, now) : undefined,
    ]);
    done("admin-overview");
    return json({ ...overview, tokenUsage, questionsToday }, requestId);
  }

  if (path === "/admin/health") {
    const body = await loadHealth(env, now);
    for (const row of body.services) {
      if (!(HEALTH_DETAIL_CODES as readonly string[]).includes(row.detail)) {
        throw new Error("health detail code is not in the closed set");
      }
    }
    done("admin-health");
    return json(body, requestId);
  }

  if (path === "/admin/activity") {
    const range = requireRange(url);
    const outcomeParam = url.searchParams.get("outcome");
    if (outcomeParam !== null && outcomeParam !== "" && !ACTIVITY_OUTCOMES.includes(outcomeParam as ActivityOutcome)) {
      throw new WorkerValidationError();
    }
    const feedbackParam = url.searchParams.get("feedback");
    if (feedbackParam !== null && feedbackParam !== "" && !ACTIVITY_FEEDBACK.includes(feedbackParam as ActivityFeedback)) {
      throw new WorkerValidationError();
    }
    const cursorParam = url.searchParams.get("cursor");
    const cursor = cursorParam ? parseActivityCursor(cursorParam) : null;
    if (cursorParam && !cursor) {
      throw new WorkerValidationError();
    }
    const limitParam = url.searchParams.get("limit");
    const limit = limitParam === null ? ACTIVITY_PAGE_DEFAULT : Number(limitParam);
    if (!Number.isInteger(limit) || limit < 1 || limit > ACTIVITY_PAGE_MAX) {
      throw new WorkerValidationError();
    }
    const body = await loadActivity(operations, {
      now,
      range,
      outcome: outcomeParam ? (outcomeParam as ActivityOutcome) : null,
      feedback: feedbackParam ? (feedbackParam as ActivityFeedback) : null,
      cursor,
      limit,
      owner,
    });
    done("admin-activity");
    return json(body, requestId);
  }

  let messageId: string;
  try {
    messageId = parseBoundedId(decodeURIComponent(traceMatch![1]), "message id");
  } catch (error) {
    if (error instanceof BoundedIdError || error instanceof URIError) {
      throw new WorkerNotFoundError();
    }
    throw error;
  }
  if (!(await assistantMessageExists(operations, messageId, owner))) {
    throw new WorkerNotFoundError();
  }
  const [steps, approval] = await Promise.all([
    loadTurnSteps(operations, messageId),
    approvalStatusForMessage(operations, messageId),
  ]);
  done("admin-activity-trace");
  return json({ messageId, steps: withApprovalStatus(steps, approval) }, requestId);
}
