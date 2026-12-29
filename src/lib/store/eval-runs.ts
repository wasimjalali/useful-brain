import {
  EVAL_RUNS_PER_DAY,
  LATEST_EVAL_RUN,
  type EvalAnswerType,
  type EvalCaseStatus,
  type EvalRunDetailResponse,
  type EvalRunListItem,
  type EvalRunStatus,
} from "../contracts/admin-metrics";
import type { DirectoryRecord } from "../auth/principal";
import { answerKeyOf, askedQuestion, citedExpected, neededDocuments, type AskedCategory } from "../eval/asked-questions";
import { batchRows, newBoundedId, type OperationsDatabase } from "./conversations";

/** A running run whose heartbeat is older than this lost its worker: it is interrupted, not resumed. */
export const EVAL_RUN_STALE_MS = 15 * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;

const RUNS_LIMIT = 20;

/**
 * Until December 2026 a run asked a hand-written set of 10 questions, scored another way. Those rows stay stored but are
 * never listed, opened or compared. A run of the Brightwell set always has more: the 11 questions no document covers
 * are in every run, beside at least one that a document does.
 */
const OLD_SET_SIZE = 10;
const CURRENT_SET = `r.total > ${OLD_SET_SIZE}`;

/**
 * One stored result: ids only, so a row holds no question, answer or title that a later reader would have to be kept
 * from. What an admin sees is built from these with that admin's own read rights (evalRunView, caseOutcomes).
 */
export type StoredEvalCase = {
  id: string;
  category: AskedCategory;
  status: EvalCaseStatus;
  answerType: EvalAnswerType;
  citedDocumentIds: string[];
  latencyMs: number;
  /** How many times it was asked, when more than once. */
  tries?: number;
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

/** Every document a run's results name: what its questions need and what its answers cited. */
export function caseDocumentIds(cases: StoredEvalCase[]): string[] {
  return [...new Set(cases.flatMap((item) => [...askedQuestion(item.id).expectedDocumentIds, ...item.citedDocumentIds]))];
}

/** The documents a viewer can read, with their titles. */
type Readable = ReadonlyMap<string, string>;

/** The results a viewer may see: those of questions whose documents they can all read. */
function visibleCases(cases: StoredEvalCase[], readable: Readable): StoredEvalCase[] {
  return cases.filter((item) => askedQuestion(item.id).expectedDocumentIds.every((documentId) => readable.has(documentId)));
}

/** The results that have a score for a viewer: visible to them, and checked. */
export function scoredCases(cases: StoredEvalCase[], readable: Readable): StoredEvalCase[] {
  return visibleCases(cases, readable).filter((item) => item.status !== "unchecked");
}

/**
 * Pure: a run's results as one viewer may see them. The run may have answered as another admin, so of the questions
 * about documents the viewer can't read only the number is given, and documents an answer cited that they can't read
 * are left out.
 */
export function caseOutcomes(
  cases: StoredEvalCase[],
  previous: StoredEvalCase[],
  readable: Readable,
): Pick<EvalRunDetailResponse, "cases" | "hidden" | "newlyFailing" | "newlyPassing"> {
  const titles = (ids: string[]) => ids.flatMap((id) => readable.get(id) ?? []);
  const visible = visibleCases(cases, readable);
  return {
    cases: visible.map((item) => {
      const question = askedQuestion(item.id);
      const cited = titles(item.citedDocumentIds);
      return {
        id: item.id,
        question: question.query,
        category: item.category,
        status: item.status,
        answerType: item.answerType,
        expected: titles(neededDocuments(question, item.citedDocumentIds)),
        cited,
        citedHidden: cited.length < item.citedDocumentIds.length,
        latencyMs: item.latencyMs,
      };
    }),
    ...diffRuns(previous, visible),
    hidden: cases.length - visible.length,
  };
}

type RunQuestions = { status: EvalRunStatus; total: number; answerKey: string | null; cases: StoredEvalCase[] };

/** Whether a run is compared with an earlier one: both completed, asked the same questions and were scored by one key. */
function comparable(run: RunQuestions, earlier: RunQuestions): boolean {
  return (
    run.status === "completed" &&
    earlier.status === "completed" &&
    run.total === earlier.total &&
    run.answerKey === earlier.answerKey &&
    run.cases.every((item, index) => item.id === earlier.cases[index]?.id)
  );
}

/** A run as stored, with the earlier run it's compared with. */
export type StoredEvalRun = { row: EvalRunRow; cases: StoredEvalCase[]; previousId: string | null };

/**
 * Pure: a run as one viewer may see it. Its progress counts every question; every result counts only the questions
 * that have a score for them, so no figure says how another one went.
 */
export function evalRunView({ row, cases: answered, previousId }: StoredEvalRun, readable: Readable): EvalRunListItem {
  const visible = visibleCases(answered, readable);
  const scored = scoredCases(answered, readable);
  const covered = scored.filter((item) => item.category !== "unanswerable");
  return {
    id: row.id,
    status: row.status,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    startedBy: row.started_by,
    total: row.total,
    done: answered.length,
    scored: scored.length,
    passed: scored.filter((item) => item.status === "pass").length,
    unchecked: visible.length - scored.length,
    expectedSources: covered.length,
    expectedCited: covered.filter((item) => citedExpected(askedQuestion(item.id), item.citedDocumentIds)).length,
    medianLatencyMs: median(scored.map((item) => item.latencyMs)),
    // The row names the model from the start; until a question got an answer, none has answered.
    answerModel: visible.some((item) => item.answerType !== "error") ? row.answer_model : null,
    corpusGenerationId: row.corpus_generation_id,
    promptVersion: row.prompt_version,
    retrievalConfigVersion: row.retrieval_config_version,
    previousId,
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

export type EvalRunCreated = { status: "started"; runId: string } | { status: "busy" } | { status: "daily_limit" };

/**
 * Starts a run unless one is already running or today's are used up. One statement, so two admins
 * pressing Run at once start one run. A run that stopped before its first answer cost nothing and doesn't count.
 */
export async function createEvalRun(
  db: OperationsDatabase,
  input: {
    ownerPrincipalId: string;
    total: number;
    now: number;
    corpusGenerationId: string | null;
    /** Null when there's no model to name yet: the first answer sets it. */
    answerModel: string | null;
    promptVersion: string;
    retrievalConfigVersion: string;
  },
): Promise<EvalRunCreated> {
  await interruptStaleEvalRuns(db, input.now);
  const id = newBoundedId("eval");
  const result = await db
    .prepare(
      `INSERT INTO eval_runs (
         id, owner_principal_id, status, total, passed, started_at, finished_at, results_json,
         corpus_generation_id, answer_model, prompt_version, retrieval_config_version, heartbeat_at
       )
       SELECT ?, ?, 'running', ?, 0, ?, NULL, '[]', ?, ?, ?, ?, ?
       WHERE NOT EXISTS (SELECT 1 FROM eval_runs WHERE status = 'running')
         AND (SELECT COUNT(*) FROM eval_runs
              WHERE started_at >= ? AND NOT (status = 'interrupted' AND results_json = '[]')) < ?`,
    )
    .bind(
      id,
      input.ownerPrincipalId,
      input.total,
      input.now,
      input.corpusGenerationId,
      input.answerModel,
      input.promptVersion,
      input.retrievalConfigVersion,
      input.now,
      input.now - (input.now % DAY_MS),
      EVAL_RUNS_PER_DAY,
    )
    .run();
  if ((result.meta?.changes ?? 0) === 1) {
    return { status: "started", runId: id };
  }
  const running = await db.prepare(`SELECT 1 AS n FROM eval_runs WHERE status = 'running' LIMIT 1`).first<{ n: number }>();
  return { status: running ? "busy" : "daily_limit" };
}

export type EvalRunState = {
  id: string;
  ownerPrincipalId: string;
  status: EvalRunStatus;
  total: number;
  corpusGenerationId: string | null;
  promptVersion: string | null;
  retrievalConfigVersion: string | null;
  /** The model the run started with, or its first answer's when none was known at the start. */
  answerModel: string | null;
  cases: StoredEvalCase[];
};

export async function loadEvalRunState(db: OperationsDatabase, runId: string): Promise<EvalRunState | null> {
  const row = await db
    .prepare(
      `SELECT id, owner_principal_id, status, total, corpus_generation_id, prompt_version, retrieval_config_version,
              answer_model, results_json
       FROM eval_runs WHERE id = ?`,
    )
    .bind(runId)
    .first<Omit<EvalRunRow, "started_by" | "passed" | "started_at" | "finished_at">>();
  if (!row) {
    return null;
  }
  return {
    id: row.id,
    ownerPrincipalId: row.owner_principal_id,
    status: row.status,
    total: row.total,
    corpusGenerationId: row.corpus_generation_id,
    promptVersion: row.prompt_version,
    retrievalConfigVersion: row.retrieval_config_version,
    answerModel: row.answer_model,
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
export async function listEvalRuns(db: OperationsDatabase, limit = RUNS_LIMIT): Promise<StoredEvalRun[]> {
  const { results } = await db
    .prepare(`SELECT ${RUN_COLUMNS} WHERE ${CURRENT_SET} ORDER BY r.started_at DESC, r.id DESC LIMIT ?`)
    .bind(limit)
    .all<EvalRunRow>();
  const runs = results.map((row) => ({
    row,
    status: row.status,
    total: row.total,
    answerKey: answerKeyOf(row.retrieval_config_version),
    cases: parseStoredCases(row.results_json),
  }));
  return runs.map((run, index) => {
    const previous = runs.slice(index + 1).find((earlier) => comparable(run, earlier));
    return { row: run.row, cases: run.cases, previousId: previous?.row.id ?? null };
  });
}

/**
 * One run (or LATEST_EVAL_RUN) with the last completed run before it that it compares with, in one round trip;
 * null when there's no such run.
 */
export async function loadEvalRunDetail(
  db: OperationsDatabase,
  runId: string,
): Promise<{
  run: StoredEvalRun;
  previous: { id: string; startedAt: number; cases: StoredEvalCase[] } | null;
} | null> {
  // A batch is one transaction, so both statements pick the same run even if another finishes meanwhile.
  const picked =
    runId === LATEST_EVAL_RUN
      ? {
          sql: `(SELECT r.id FROM eval_runs r WHERE ${CURRENT_SET}
                 ORDER BY r.status = 'completed' DESC, r.started_at DESC, r.id DESC LIMIT 1)`,
          params: [],
        }
      : { sql: "?", params: [runId] };
  const results = await db.batch([
    db.prepare(`SELECT ${RUN_COLUMNS} WHERE r.id = ${picked.sql} AND ${CURRENT_SET}`).bind(...picked.params),
    db
      .prepare(
        `SELECT earlier.id AS id, earlier.status AS status, earlier.total AS total,
                earlier.started_at AS started_at, earlier.results_json AS results_json,
                earlier.retrieval_config_version AS retrieval_config_version
         FROM eval_runs opened
         JOIN eval_runs earlier ON earlier.status = 'completed' AND earlier.total = opened.total
           AND (earlier.started_at, earlier.id) < (opened.started_at, opened.id)
         WHERE opened.id = ${picked.sql}
         ORDER BY earlier.started_at DESC, earlier.id DESC LIMIT ?`,
      )
      .bind(...picked.params, RUNS_LIMIT),
  ]);
  const row = batchRows<EvalRunRow>(results, 0)[0];
  if (!row) {
    return null;
  }
  const cases = parseStoredCases(row.results_json);
  const run = {
    status: row.status,
    total: row.total,
    answerKey: answerKeyOf(row.retrieval_config_version),
    cases,
  };
  const previous = batchRows<
    Pick<EvalRunRow, "id" | "status" | "total" | "started_at" | "results_json" | "retrieval_config_version">
  >(results, 1)
    .map((earlier) => ({
      id: earlier.id,
      startedAt: earlier.started_at,
      status: earlier.status,
      total: earlier.total,
      answerKey: answerKeyOf(earlier.retrieval_config_version),
      cases: parseStoredCases(earlier.results_json),
    }))
    .find((earlier) => comparable(run, earlier));
  return { run: { row, cases, previousId: previous?.id ?? null }, previous: previous ?? null };
}
