/** The one locked run. locked.sh puts this beside the driver of the combined eval, in place of its own plan. */
import path from "node:path";

import { BRIGHTWELL_LOCKED_FILE, loadBrightwellQuestions, type BrightwellQuestion } from "../../../src/lib/eval/brightwell-questions";

export const ARMS = ["host"] as const;
export type Arm = (typeof ARMS)[number];
export const PROMPTS: Record<Arm, string> = { host: "grounded-answer.v19" };

export const STEPS = ["smoke", "locked"] as const;
export type StepName = (typeof STEPS)[number];
export type FirstSearch = "model" | "host";

/** Only the shape the driver reads. No ticket is asked here. */
export type TicketWant = { ask: "customer" | "subject" } | { card: true } | { answer: true };
export type PlannedTurn = { id: string; query: string; question?: BrightwellQuestion; ticket?: TicketWant; repeatOf?: number; firstSearch?: FirstSearch };
export type Unit = { key: string; step: StepName; arm: Arm; run: number; saved: boolean; turns: PlannedTurn[] };

/** `smoke`: three tuning questions, to see that the setup works. `locked`: as the combined eval's run 2, with the model's own first search. */
export function unitsOf(step: StepName, arm: Arm, run: number): Unit[] {
  if (step === "locked" && run !== 1) throw new Error("the locked questions are asked once");
  const questions =
    step === "locked"
      ? loadBrightwellQuestions(BRIGHTWELL_LOCKED_FILE).questions
      : loadBrightwellQuestions(path.join(process.cwd(), "content/brightwell/tuning-combined-questions.json")).questions.filter(({ questionId }) =>
          ["cq003", "cq008", "cq013"].includes(questionId),
        );
  return questions.map((question) => ({
    key: `${step}/${arm}/${run}/${question.questionId}`, step, arm, run, saved: false,
    turns: [{ id: question.questionId, query: question.query, question, firstSearch: "model" }],
  }));
}
