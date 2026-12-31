/** Questions one person can ask on a UTC day. */
export const QUESTIONS_PER_PERSON = 200;
/** Questions everyone in the company can ask together on a UTC day, evals included. */
export const QUESTIONS_PER_COMPANY = 2000;

/** Which limit refused a question, and when questions open again (epoch ms). */
export type QuestionLimit = { scope: "person" | "company"; opensAt: number };

/** Why a question was refused. The time it opens again is the page's to say, in the reader's own zone. */
export function limitReason(scope: QuestionLimit["scope"]): string {
  return scope === "person"
    ? `You've used your ${QUESTIONS_PER_PERSON} questions for today.`
    : `Your company has used its ${QUESTIONS_PER_COMPANY.toLocaleString("en")} questions for today.`;
}

/** The limit in an answer from Brain, or undefined when it isn't one. */
export function parseQuestionLimit(value: unknown): QuestionLimit | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { scope, opensAt } = value as Record<string, unknown>;
  return (scope === "person" || scope === "company") && Number.isSafeInteger(opensAt)
    ? { scope, opensAt: opensAt as number }
    : undefined;
}
