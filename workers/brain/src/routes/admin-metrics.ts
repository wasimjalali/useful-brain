import questionsFile from "../../../../content/northwind/questions.json";
import { writeOperationalLog } from "../../../../src/lib/cf/operational-log";
import { BoundedIdError, parseBoundedId } from "../../../../src/lib/cf/bounded-id";
import { withRequestId } from "../../../../src/lib/cf/request-id";
import {
  WorkerNotFoundError,
  WorkerValidationError,
} from "../../../../src/lib/cf/worker-errors";
import { startEvalRun, type EvalRunQueue } from "../../../../src/lib/brain/eval-run";
import { withApprovalStatus } from "../../../../src/lib/brain/turn-trace";
import {
  diffRuns,
  listEvalRuns,
  loadEvalRunDetail,
  redactCaseSources,
  toCaseOutcome,
} from "../../../../src/lib/store/eval-runs";
import type { DirectoryRecord } from "../../../../src/lib/auth/principal";
import {
  ACTIVITY_OUTCOMES,
  HEALTH_DETAIL_CODES,
  type ActivityOutcome,
  type EvalFailure,
  type EvalsAdminView,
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
import { NORTHWIND_CAMPAIGN } from "../../../../src/lib/eval/campaign-snapshot";
import { CAMPAIGN_DOCUMENT_TITLES } from "../../../../src/lib/eval/campaign-titles";
import {
  ACTIVITY_PAGE_DEFAULT,
  ACTIVITY_PAGE_MAX,
  approvalStatusForMessage,
  assistantMessageExists,
  loadActivity,
  loadOverview,
  loadUnanswered,
  parseActivityCursor,
} from "../../../../src/lib/store/admin-metrics";
import { activeGenerationId, type SqlExecutor } from "../../../../src/lib/store/corpus-d1";
import { readableSourcePaths } from "../../../../src/lib/store/library-queries";
import type { OperationsDatabase } from "../../../../src/lib/store/conversations";
import { loadLatestServiceHealth } from "../../../../src/lib/store/service-health";
import { loadTurnSteps } from "../../../../src/lib/store/turn-steps";
import { loadTokenUsage } from "../../../../src/lib/store/token-usage-metrics";
import { AI_GATEWAY_SERVICE, WORKERS_AI_SERVICE } from "../../../../src/lib/models/ai-health";
import { isDemoMode } from "../../../../src/lib/demo/demo-mode";

type MetricsEnv = {
  CORPUS_DB?: unknown;
  OPERATIONS_DB: unknown;
  DEMO_MODE?: string;
  /** `vertex-gateway` adds the AI Gateway row: the answer model's calls go through it. */
  CHAT_BACKEND?: string;
  /** Carries eval run steps beside approval resumes (src/lib/brain/eval-run.ts). */
  APPROVAL_RESUME_QUEUE?: EvalRunQueue;
};

function json(body: unknown, requestId: string, status = 200): Response {
  const response = Response.json(body, { status, headers: withRequestId(new Headers(), requestId) });
  response.headers.set("cache-control", "no-store");
  return response;
}

function requireSevenDays(url: URL): void {
  const range = url.searchParams.get("range") ?? "7d";
  if (range !== "7d") {
    throw new WorkerValidationError();
  }
}

/** Overview and Unanswered read 7 or 30 days; any other range is refused. */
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

type GenerationRow = { state: string; updated_at: number; error_code: string | null };

/**
 * Index freshness: a draft that failed after the active generation went live,
 * else one still being built, else when the active generation went live. A
 * discarded draft is an admin's choice, not a failure.
 */
async function indexRow(corpus: SqlExecutor, generationId: string): Promise<HealthRow> {
  // Both reads at once: the newer-draft query reads the active generation's time itself.
  const [active, newer] = await Promise.all([
    corpus
      .prepare(`SELECT state, updated_at, error_code FROM corpus_generations WHERE id = ?`)
      .bind(generationId)
      .first<GenerationRow>(),
    corpus
      .prepare(
        `SELECT state, updated_at, error_code FROM corpus_generations
         WHERE id <> ? AND updated_at >= (SELECT updated_at FROM corpus_generations WHERE id = ?)
           AND state IN ('draft', 'indexing', 'reconciling', 'ready', 'failed')
           AND NOT (state = 'failed' AND error_code = 'DISCARDED')
         ORDER BY updated_at DESC LIMIT 1`,
      )
      .bind(generationId, generationId)
      .first<GenerationRow>(),
  ]);
  if (!active) {
    throw new Error("active generation is missing from corpus_generations");
  }
  if (newer?.state === "failed") {
    return { service: "index", status: "warning", detail: "draft_failed", at: newer.updated_at };
  }
  if (newer) {
    return { service: "index", status: "ok", detail: "draft_in_progress", at: newer.updated_at };
  }
  return { service: "index", status: "ok", detail: "active", generationId, at: active.updated_at };
}

type SyncRow = { status: string; created_at: number; finished_at: number | null };

/** The latest connector sync, when any connector has synced. A discarded sync is skipped. */
async function connectorSyncRow(corpus: SqlExecutor): Promise<HealthRow | null> {
  const sync = await corpus
    .prepare(
      `SELECT status, created_at, finished_at FROM connector_syncs
       WHERE NOT (status = 'failed' AND error_code = 'DISCARDED')
       ORDER BY created_at DESC, id DESC LIMIT 1`,
    )
    .first<SyncRow>();
  if (!sync) {
    return null;
  }
  if (sync.status === "failed") {
    return { service: "connector_sync", status: "warning", detail: "sync_failed", at: sync.finished_at ?? sync.created_at };
  }
  if (sync.status === "queued" || sync.status === "running") {
    return { service: "connector_sync", status: "ok", detail: "sync_running", at: sync.created_at };
  }
  return { service: "connector_sync", status: "ok", detail: "sync_ok", at: sync.finished_at ?? sync.created_at };
}

/**
 * The corpus database, then (with an active generation) the vector index audit,
 * index freshness and the latest connector sync. A failing read marks its own
 * row unreachable and leaves the rest.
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
  const [vector, index, sync] = await Promise.all([
    corpus
      .prepare(
        `SELECT status, missing_count, orphan_count, created_at FROM reconciliation_audits
         WHERE generation_id = ? ORDER BY created_at DESC LIMIT 1`,
      )
      .bind(activeId)
      .first<AuditRow>()
      .then((audit) => vectorRow(activeId, audit, now), () => unreachable("vector_index")),
    indexRow(corpus, activeId).catch(() => unreachable("index")),
    connectorSyncRow(corpus).catch(() => unreachable("connector_sync")),
  ]);
  return [corpusRow, vector, index, ...(sync ? [sync] : [])];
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

type QuestionRecord = {
  id: string;
  query: string;
  principal: string;
  expected_document_ids: string[];
  expected_sections: string[];
  note?: string;
};

const PRIVATE_DOCUMENT_TITLE = "Private document";

/** Titles from the active catalog; a private-owner document is never named; a document the catalog lacks is simply absent. */
async function catalogTitles(
  corpus: SqlExecutor | undefined,
  documentIds: string[],
): Promise<Map<string, string>> {
  const titles = new Map<string, string>();
  if (!corpus || documentIds.length === 0) {
    return titles;
  }
  const generationId = await activeGenerationId(corpus);
  if (!generationId) {
    return titles;
  }
  const rows = await corpus
    .prepare(
      `SELECT document_id, title, access_scope FROM document_catalog
       WHERE generation_id = ? AND document_id IN (${documentIds.map(() => "?").join(",")})`,
    )
    .bind(generationId, ...documentIds)
    .all<{ document_id: string; title: string; access_scope: string }>();
  for (const row of rows.results) {
    titles.set(row.document_id, row.access_scope === "private" ? PRIVATE_DOCUMENT_TITLE : row.title);
  }
  return titles;
}

async function evalsView(corpus: SqlExecutor | undefined): Promise<EvalsAdminView> {
  const latest = NORTHWIND_CAMPAIGN.runs.find((run) => run.key === NORTHWIND_CAMPAIGN.latestKey);
  if (!latest) {
    throw new Error("campaign snapshot has no latest run");
  }
  const byId = new Map((questionsFile.questions as QuestionRecord[]).map((item) => [item.id, item]));
  const expectedIds = [
    ...new Set(
      latest.failures.flatMap((failure) => byId.get(failure.id)?.expected_document_ids ?? []),
    ),
  ];
  const catalog = await catalogTitles(corpus, expectedIds);
  const titleOf = (documentId: string) =>
    catalog.get(documentId) ?? CAMPAIGN_DOCUMENT_TITLES[documentId] ?? documentId;
  const failures: EvalFailure[] = latest.failures.map((failure) => {
    const question = byId.get(failure.id);
    if (!question) {
      throw new Error(`campaign failure ${failure.id} is missing from questions.json`);
    }
    return {
      id: failure.id,
      category: failure.category,
      detail: failure.detail,
      question: question.query,
      askedAs: question.principal,
      expected: question.expected_document_ids.map((documentId, index) => ({
        documentId,
        title: titleOf(documentId),
        section: question.expected_sections[index] ?? null,
      })),
      note: question.note ?? "",
    };
  });
  return {
    title: NORTHWIND_CAMPAIGN.title,
    model: NORTHWIND_CAMPAIGN.model,
    questions: NORTHWIND_CAMPAIGN.questions,
    documents: NORTHWIND_CAMPAIGN.documents,
    latestKey: NORTHWIND_CAMPAIGN.latestKey,
    runs: NORTHWIND_CAMPAIGN.runs.map((run) => ({
      key: run.key,
      label: run.label,
      date: run.date,
      passed: run.passed,
      scored: run.scored,
      passRate: run.passRate,
      note: run.note,
    })),
    categories: latest.categories,
    retrieval: NORTHWIND_CAMPAIGN.retrieval,
    failures,
  };
}

/** Admin-only campaign read-out behind GET /evaluations?view=campaign. The caller has checked admin. */
export async function campaignView(env: MetricsEnv): Promise<EvalsAdminView> {
  return evalsView(env.CORPUS_DB as SqlExecutor | undefined);
}

const EVAL_RUN_BUSY = "An eval run is already running. Wait for it to finish.";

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
    path === "/admin/unanswered" ||
    path === "/admin/health" ||
    path === "/admin/activity" ||
    path === "/admin/evals/runs" ||
    traceMatch !== null ||
    runMatch !== null;
  if (!owned || (request.method !== "GET" && !startRun)) {
    return null;
  }
  const url = new URL(request.url);
  const operations = env.OPERATIONS_DB as OperationsDatabase;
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

  if (startRun) {
    if (!env.APPROVAL_RESUME_QUEUE) {
      throw new Error("eval runs need the Brain queue binding");
    }
    const runId = await startEvalRun({
      operations,
      corpus: env.CORPUS_DB as SqlExecutor | undefined,
      principal,
      queue: env.APPROVAL_RESUME_QUEUE,
      now,
    });
    if (!runId) {
      return json({ code: "CONFLICT", message: EVAL_RUN_BUSY }, requestId, 409);
    }
    const detail = await loadEvalRunDetail(operations, runId);
    if (!detail) {
      throw new Error("a started eval run is missing");
    }
    done("admin-eval-run-start");
    return json({ run: detail.run }, requestId, 202);
  }

  if (path === "/admin/evals/runs") {
    const runs = await listEvalRuns(operations);
    done("admin-eval-runs");
    return json({ runs }, requestId);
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
    // Cited source names are shown only for documents this admin can read: the run may
    // have answered as another admin with other grants. No corpus or generation: hide all.
    const corpus = env.CORPUS_DB as SqlExecutor | undefined;
    const generationId = corpus ? await activeGenerationId(corpus) : null;
    const readable =
      corpus && generationId
        ? await readableSourcePaths(
            corpus,
            generationId,
            { userId: principal.id, roles: principal.roles, departments: principal.departments },
            detail.cases.flatMap((item) => item.citedSources),
          )
        : new Set<string>();
    const body: EvalRunDetailResponse = {
      run: detail.run,
      cases: detail.cases.map((item) => redactCaseSources(toCaseOutcome(item), readable)),
      previous: detail.previous ? { id: detail.previous.id, startedAt: detail.previous.startedAt } : null,
      ...diffRuns(detail.previous?.cases ?? [], detail.cases),
    };
    done("admin-eval-run");
    return json(body, requestId);
  }

  if (path === "/admin/overview") {
    const range = requireRange(url);
    const body = {
      ...(await loadOverview(operations, now, owner, range)),
      tokenUsage: await loadTokenUsage(operations, now, owner),
    };
    done("admin-overview");
    return json(body, requestId);
  }

  if (path === "/admin/unanswered") {
    const range = requireRange(url);
    const questions = await loadUnanswered(operations, now, owner, range);
    done("admin-unanswered");
    return json({ range, generatedAt: now, questions }, requestId);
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
    requireSevenDays(url);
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
