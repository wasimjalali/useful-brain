import { limitReason, QUESTIONS_PER_COMPANY, QUESTIONS_PER_PERSON, type QuestionLimit } from "../contracts/question-limits";
import { parseIdentityMode } from "../auth/identity-mode";
import { isDemoMode } from "../demo/demo-mode";
import type { OperationsDatabase } from "./conversations";

const DAY_MS = 24 * 60 * 60 * 1000;
const dayOf = (now: number) => Math.floor(now / DAY_MS);

/** False on the demo, which has no model to pay for, and on a local run, where an eval asks more than a day's questions as one person. */
export const limitsHold = (env: { DEMO_MODE?: string; IDENTITY_MODE?: string }): boolean =>
  !isDemoMode(env) && parseIdentityMode(env.IDENTITY_MODE) !== "loopback";

const COMPANY_TOTAL = `SELECT COALESCE(SUM(questions + eval_questions), 0) FROM question_counts WHERE day = ?`;

/** A person's own question counts toward both limits, an eval's only toward the company's. */
type Asked = { principalId: string; now: number; isEval?: boolean };

type Condition = { sql: string; values: unknown[] };

export class QuestionLimitError extends Error {
  constructor(readonly limit: QuestionLimit) {
    super(limitReason(limit.scope));
    this.name = "QuestionLimitError";
  }
}

/** Whether both limits have room for one more question, as a condition for the statement that accepts it. */
export function hasRoom({ principalId, now, isEval = false }: Asked): Condition {
  const day = dayOf(now);
  const company = { sql: `(${COMPANY_TOTAL}) < ?`, values: [day, QUESTIONS_PER_COMPANY] };
  if (isEval) return company;
  return {
    sql: `${company.sql} AND NOT EXISTS (SELECT 1 FROM question_counts WHERE day = ? AND principal_id = ? AND questions >= ?)`,
    values: [...company.values, day, principalId, QUESTIONS_PER_PERSON],
  };
}

/** Counts one question if both limits have room and `only` holds. One statement, so two at once can't share the last place. */
export function countStatement(db: OperationsDatabase, asked: Asked, only?: Condition) {
  const room = hasRoom(asked);
  return db
    .prepare(
      `INSERT INTO question_counts (day, principal_id, questions, eval_questions)
       SELECT ?, ?, ?, ? WHERE ${room.sql}${only ? ` AND ${only.sql}` : ""}
       ON CONFLICT (day, principal_id) DO UPDATE SET
         questions = questions + excluded.questions, eval_questions = eval_questions + excluded.eval_questions`,
    )
    .bind(
      dayOf(asked.now), asked.principalId, asked.isEval ? 0 : 1, asked.isEval ? 1 : 0,
      ...room.values, ...(only?.values ?? []),
    );
}

/** The limit that's used up, or null while there's room for another question. */
export async function reachedLimit(db: OperationsDatabase, { principalId, now }: Asked): Promise<QuestionLimit | null> {
  const day = dayOf(now);
  const used = await db
    .prepare(
      `SELECT (${COMPANY_TOTAL}) AS company,
              COALESCE((SELECT questions FROM question_counts WHERE day = ? AND principal_id = ?), 0) AS person`,
    )
    .bind(day, day, principalId)
    .first<{ company: number; person: number }>();
  if (!used) throw new Error("question counts could not be read");
  const opensAt = (day + 1) * DAY_MS;
  if (used.person >= QUESTIONS_PER_PERSON) return { scope: "person", opensAt };
  return used.company >= QUESTIONS_PER_COMPANY ? { scope: "company", opensAt } : null;
}

/** Counts a question no stored chat turn stands for. False when a limit is used up: nothing is counted then. */
export async function countQuestion(db: OperationsDatabase, asked: Asked): Promise<boolean> {
  return ((await countStatement(db, asked).run()).meta?.changes ?? 0) === 1;
}

/** `countQuestion`, naming the limit that refused it. Null when it was counted. */
export async function refusedBy(db: OperationsDatabase, asked: Asked): Promise<QuestionLimit | null> {
  if (await countQuestion(db, asked)) return null;
  const limit = await reachedLimit(db, asked);
  if (!limit) throw new Error("a question was refused with room left");
  return limit;
}

/** `countQuestion`, for a caller with nothing to do without the model. */
export async function requireQuestion(db: OperationsDatabase, asked: Asked): Promise<void> {
  const limit = await refusedBy(db, asked);
  if (limit) throw new QuestionLimitError(limit);
}

/** What a person has used of their own limit today. */
export async function personQuestionsToday(db: OperationsDatabase, principalId: string, now: number): Promise<number> {
  const row = await db
    .prepare(`SELECT questions FROM question_counts WHERE day = ? AND principal_id = ?`)
    .bind(dayOf(now), principalId)
    .first<{ questions: number }>();
  return row?.questions ?? 0;
}

/** The whole company's questions today, evals included. */
export async function companyQuestionsToday(db: OperationsDatabase, now: number): Promise<number> {
  const row = await db.prepare(`SELECT (${COMPANY_TOTAL}) AS used`).bind(dayOf(now)).first<{ used: number }>();
  if (!row) throw new Error("question counts could not be read");
  return row.used;
}

/** Drops the counts of earlier days. */
export async function pruneQuestionCounts(db: OperationsDatabase, now: number): Promise<void> {
  await db.prepare(`DELETE FROM question_counts WHERE day < ?`).bind(dayOf(now)).run();
}
