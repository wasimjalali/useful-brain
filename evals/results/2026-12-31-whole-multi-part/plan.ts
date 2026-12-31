/** What each step asks, on which code. run.sh puts this beside the driver of the combined eval, in place of its own plan. */
import path from "node:path";

import { loadBrightwellQuestions, type BrightwellQuestion } from "../../../src/lib/eval/brightwell-questions";

/** `main`: the merged code. `host`: this change. `prompt`: the same with prompt.patch. */
export const ARMS = ["main", "host", "prompt"] as const;
export type Arm = (typeof ARMS)[number];
export const PROMPTS: Record<Arm, string> = { main: "grounded-answer.v19", host: "grounded-answer.v19", prompt: "grounded-answer.v20" };

export const STEPS = ["smoke", "probe", "pairs-a", "pairs-b"] as const;
export type StepName = (typeof STEPS)[number];
export type FirstSearch = "model" | "host";

/** Only the shape the driver reads. No ticket is asked here. */
export type TicketWant = { ask: "customer" | "subject" } | { card: true } | { answer: true };
export type PlannedTurn = { id: string; query: string; question?: BrightwellQuestion; ticket?: TicketWant; repeatOf?: number; firstSearch?: FirstSearch };
export type Unit = { key: string; step: StepName; arm: Arm; run: number; saved: boolean; turns: PlannedTurn[] };

const load = (name: string) => loadBrightwellQuestions(path.join(process.cwd(), "content/brightwell", `tuning-${name}questions.json`)).questions;
const numbered = (questions: BrightwellQuestion[], from: number, to: number) =>
  questions.filter(({ questionId }) => Number(questionId.slice(2)) >= from && Number(questionId.slice(2)) <= to);

/** The 45 hard ones of the combined eval, then its 100 plain ones. */
export const questions = () => [
  ...load("combined-"),
  ...load("partial-"),
  ...numbered(load("silent-loss-"), 11, 20),
  ...numbered(load("whole-"), 14, 18),
  ...load(""),
  ...load("two-document-"),
];
export const mustRefuse = ({ category }: { category: string }) => category === "unanswerable" || category === "permission";
export const isSum = (id: string) => /^bs01[1-5]$|^cq011$/.test(id);

export function unitsOf(step: StepName, arm: Arm, run: number): Unit[] {
  const unit = (question: BrightwellQuestion): Unit => ({
    key: `${step}/${arm}/${run}/${question.questionId}`, step, arm, run, saved: false,
    turns: [{ id: question.questionId, query: question.query, question }],
  });
  const all = questions();
  if (step === "smoke") return all.filter(({ questionId }) => ["cq007", "cq008", "bh014"].includes(questionId)).map(unit);
  // Five runs of bt039. The rest once.
  if (step === "probe") return all.filter((each) => each.questionId === "bt039" || (run === 1 && (mustRefuse(each) || isSum(each.questionId)))).map(unit);
  // In two halves, so the two sides take turns and a slow hour doesn't hit only one.
  return (step === "pairs-a" ? all.slice(0, 73) : all.slice(73)).map(unit);
}
