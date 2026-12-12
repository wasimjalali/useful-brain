import type {
  EvalCaseOutcome,
  EvalRunListItem,
  EvalRunStatus,
} from "../contracts/admin-metrics";
import type { DirectoryRecord } from "../auth/principal";
import type { EvalCaseResult, EvalRunResult } from "../eval/manual-eval-set";
import { newBoundedId, type OperationsDatabase } from "./conversations";

/** A running run whose heartbeat is older than this lost its worker: it is interrupted, not resumed. */
export const EVAL_RUN_STALE_MS = 15 * 60 * 1000;

const RUNS_LIMIT = 20;

/** One stored case result. Runs before the background path have no latency or expected source. */
export type StoredEvalCase = EvalCaseResult & {
  latencyMs?: number | null;
  expectedSource?: string | null;
};

type EvalRunRow = {
  id: string;
  owner_principal_id: string;
  started_by: string;
  status: EvalRunStatus;
  total: number;
  passed: number;
  started_at: number;
  finished_at: number | null;
  results_json: string;
  corpus_generation_id: string | null;
  answer_model: string | null;
  prompt_version: string | null;
  retrieval_config_version: string | null;
};

const RUN_COLUMNS = `r.id AS id, r.owner_principal_id AS owner_principal_id,
  COALESCE(u.name, p.subject, r.owner_principal_id) AS started_by,
  r.status AS status, r.total AS total, r.passed AS passed, r.started_at AS started_at,
  r.finished_at AS finished_at, r.results_json AS results_json,
  r.corpus_generation_id AS corpus_generation_id, r.answer_model AS answer_model,
  r.prompt_version AS prompt_version, r.retrieval_config_version AS retrieval_config_version
  FROM eval_runs r
  LEFT JOIN principals p ON p.id = r.owner_principal_id
  LEFT JOIN auth_users u ON u.id = r.owner_principal_id`;

/** Stored results are this app's own writes: anything else is a corrupt row and fails loud. */
export function parseStoredCases(value: string): StoredEvalCase[] {
  const parsed: unknown = JSON.parse(value);
  if (!Array.isArray(parsed)) {
    throw new Error("eval run results are not a list");
  }
  return parsed as StoredEvalCase[];
}

function median(values: number[]): number | null {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
}

export function toCaseOutcome(item: StoredEvalCase): EvalCaseOutcome {
  return {
    id: item.id,
    question: item.question,
    category: item.category,
    expectation: item.expectation,
    status: item.status,
    answerType: item.answerType,
    citedSources: item.citedSources,
    expectedSource: item.expectedSource ?? null,
    latencyMs: item.latencyMs ?? null,
    detail: item.detail,
  };
}

export const HIDDEN_CITED_SOURCES_DETAIL = "Some cited sources are hidden because you can't read them.";

/**
 * Pure: a case as one viewer may see it. Cited sources they can't read are dropped, and the
 * failure detail (which can name them) becomes a generic line.
 */
export function redactCaseSources(item: EvalCaseOutcome, readable: ReadonlySet<string>): EvalCaseOutcome {
  const citedSources = item.citedSources.filter((source) => readable.has(source));
  if (citedSources.length === item.citedSources.length) {
    return item;
  }
  return { ...item, citedSources, detail: HIDDEN_CITED_SOURCES_DETAIL };
}

/** Pure: the list row for a stored run. Retrieval metrics come only from what the cases recorded. */
export function summarizeRun(row: EvalRunRow, cases: StoredEvalCase[]): EvalRunListItem {
  const withExpected = cases.filter((item) => item.expectedSource);
  return {
    id: row.id,
    status: row.status,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    startedBy: row.started_by,
    total: row.total,
    done: cases.length,
    passed: cases.filter((item) => item.status === "pass").length,
    expectedSources: withExpected.length,
    expectedCited: withExpected.filter((item) => item.citedSources.includes(item.expectedSource!)).length,
    medianLatencyMs: median(
      cases.flatMap((item) => (typeof item.latencyMs === "number" ? [item.latencyMs] : [])),
    ),
    answerModel: row.answer_model,
    corpusGenerationId: row.corpus_generation_id,
    promptVersion: row.prompt_version,
    retrievalConfigVersion: row.retrieval_config_version,
  };
}

/** Pure: case ids whose result flipped between the previous run and this one. Cases in only one run are left out. */
export function diffRuns(
  previous: Pick<StoredEvalCase, "id" | "status">[],
  current: Pick<StoredEvalCase, "id" | "status">[],
): { newlyFailing: string[]; newlyPassing: string[] } {
  const before = new Map(previous.map((item) => [item.id, item.status]));
  const newlyFailing: string[] = [];
  const newlyPassing: string[] = [];
  for (const item of current) {
    const was = before.get(item.id);
    if (was === "pass" && item.status === "fail") newlyFailing.push(item.id);
    if (was === "fail" && item.status === "pass") newlyPassing.push(item.id);
  }
  return { newlyFailing, newlyPassing };
}

/** Marks running runs whose worker went quiet as interrupted. Returns how many it stopped. */
export async function interruptStaleEvalRuns(db: OperationsDatabase, now: number): Promise<number> {
  const result = await db
    .prepare(
      `UPDATE eval_runs SET status = 'interrupted', finished_at = ?
       WHERE status = 'running' AND COALESCE(heartbeat_at, started_at) < ?`,
    )
    .bind(now, now - EVAL_RUN_STALE_MS)
    .run();
  return result.meta?.changes ?? 0;
}

/**
 * Starts a run unless one is already running. One statement, so two admins
 * pressing Run at once start one run. Returns null when another run holds the slot.
 */
export async function createEvalRun(
  db: OperationsDatabase,
  input: {
    ownerPrincipalId: string;
    total: number;
    now: number;
    corpusGenerationId: string | null;
    promptVersion: string;
    retrievalConfigVersion: string;
  },
): Promise<string | null> {
  await interruptStaleEvalRuns(db, input.now);
  const id = newBoundedId("eval");
  const result = await db
    .prepare(
      `INSERT INTO eval_runs (
         id, owner_principal_id, status, total, passed, started_at, finished_at, results_json,
         corpus_generation_id, prompt_version, retrieval_config_version, heartbeat_at
       )
       SELECT ?, ?, 'running', ?, 0, ?, NULL, '[]', ?, ?, ?, ?
       WHERE NOT EXISTS (SELECT 1 FROM eval_runs WHERE status = 'running')`,
    )
    .bind(
      id,
      input.ownerPrincipalId,
      input.total,
      input.now,
      input.corpusGenerationId,
      input.promptVersion,
      input.retrievalConfigVersion,
      input.now,
    )
    .run();
  return (result.meta?.changes ?? 0) === 1 ? id : null;
}

export type EvalRunState = {
  id: string;
  ownerPrincipalId: string;
  status: EvalRunStatus;
  total: number;
  cases: StoredEvalCase[];
};

export async function loadEvalRunState(db: OperationsDatabase, runId: string): Promise<EvalRunState | null> {
  const row = await db
    .prepare(`SELECT id, owner_principal_id, status, total, results_json FROM eval_runs WHERE id = ?`)
    .bind(runId)
    .first<Pick<EvalRunRow, "id" | "owner_principal_id" | "status" | "total" | "results_json">>();
  if (!row) {
    return null;
  }
  return {
    id: row.id,
    ownerPrincipalId: row.owner_principal_id,
    status: row.status,
    total: row.total,
    cases: parseStoredCases(row.results_json),
  };
}

/**
 * Appends case `index` to a running run, and completes the run with its last case.
 * Conditional on the run still holding exactly `index` results, so a repeated
 * delivery of the same step stores nothing. Returns whether this call stored it.
 */
export async function appendEvalCase(
  db: OperationsDatabase,
  input: {
    runId: string;
    index: number;
    stored: StoredEvalCase[];
    result: StoredEvalCase;
    total: number;
    answerModel: string | null;
    now: number;
  },
): Promise<boolean> {
  const cases = [...input.stored, input.result];
  const last = cases.length >= input.total;
  const outcome = await db
    .prepare(
      `UPDATE eval_runs
       SET results_json = ?, passed = ?, heartbeat_at = ?,
           answer_model = COALESCE(answer_model, ?),
           status = ?, finished_at = ?
       WHERE id = ? AND status = 'running' AND json_array_length(results_json) = ?`,
    )
    .bind(
      JSON.stringify(cases),
      cases.filter((item) => item.status === "pass").length,
      input.now,
      input.answerModel,
      last ? "completed" : "running",
      last ? input.now : null,
      input.runId,
      input.index,
    )
    .run();
  return (outcome.meta?.changes ?? 0) === 1;
}

export async function interruptEvalRun(db: OperationsDatabase, runId: string, now: number): Promise<void> {
  await db
    .prepare(`UPDATE eval_runs SET status = 'interrupted', finished_at = ? WHERE id = ? AND status = 'running'`)
    .bind(now, runId)
    .run();
}

/** The principal a background run answers as, with their current roles. A removed person resolves to null. */
export async function loadEvalRunPrincipal(
  db: OperationsDatabase,
  principalId: string,
): Promise<DirectoryRecord | null> {
  const row = await db
    .prepare(
      `SELECT p.id AS id, p.subject AS subject, p.kind AS kind,
              COALESCE((SELECT json_group_array(role) FROM roles WHERE principal_id = p.id), '[]') AS roles,
              COALESCE((SELECT json_group_array(department) FROM departments WHERE principal_id = p.id), '[]')
                AS departments
       FROM principals p
       WHERE p.id = ?
         AND NOT EXISTS (SELECT 1 FROM auth_users u WHERE u.id = p.id AND u.disabled_at IS NOT NULL)`,
    )
    .bind(principalId)
    .first<{ id: string; subject: string; kind: "user" | "service_token"; roles: string; departments: string }>();
  if (!row) {
    return null;
  }
  return {
    id: row.id,
    subject: row.subject,
    kind: row.kind,
    roles: JSON.parse(row.roles) as string[],
    departments: JSON.parse(row.departments) as string[],
  };
}

/** The latest runs from every admin, newest first. */
export async function listEvalRuns(db: OperationsDatabase, limit = RUNS_LIMIT): Promise<EvalRunListItem[]> {
  const { results } = await db
    .prepare(`SELECT ${RUN_COLUMNS} ORDER BY r.started_at DESC, r.id DESC LIMIT ?`)
    .bind(limit)
    .all<EvalRunRow>();
  return results.map((row) => summarizeRun(row, parseStoredCases(row.results_json)));
}

export async function loadEvalRunDetail(
  db: OperationsDatabase,
  runId: string,
): Promise<{
  run: EvalRunListItem;
  cases: StoredEvalCase[];
  previous: { id: string; startedAt: number; cases: StoredEvalCase[] } | null;
} | null> {
  const row = await db.prepare(`SELECT ${RUN_COLUMNS} WHERE r.id = ?`).bind(runId).first<EvalRunRow>();
  if (!row) {
    return null;
  }
  const previous = await db
    .prepare(
      `SELECT id, started_at, results_json FROM eval_runs
       WHERE status = 'completed' AND id <> ?
         AND (started_at < ? OR (started_at = ? AND id < ?))
       ORDER BY started_at DESC, id DESC LIMIT 1`,
    )
    .bind(row.id, row.started_at, row.started_at, row.id)
    .first<{ id: string; started_at: number; results_json: string }>();
  const cases = parseStoredCases(row.results_json);
  return {
    run: summarizeRun(row, cases),
    cases,
    previous: previous
      ? { id: previous.id, startedAt: previous.started_at, cases: parseStoredCases(previous.results_json) }
      : null,
  };
}

/** The plain list behind GET /evaluations: one principal's own completed runs. */
export async function listRecentEvalRuns(
  db: OperationsDatabase,
  ownerPrincipalId: string,
  limit = 20,
): Promise<EvalRunResult[]> {
  const rows = await db
    .prepare(
      `SELECT id, status, total, passed, started_at, finished_at, results_json
       FROM eval_runs
       WHERE owner_principal_id = ? AND status = 'completed'
       ORDER BY started_at DESC
       LIMIT ?`,
    )
    .bind(ownerPrincipalId, limit)
    .all<Pick<EvalRunRow, "id" | "status" | "total" | "passed" | "started_at" | "finished_at" | "results_json">>();
  return rows.results.map((row) => ({
    ranAt: new Date(row.finished_at ?? row.started_at).toISOString(),
    total: row.total,
    passed: row.passed,
    results: parseStoredCases(row.results_json),
  }));
}
