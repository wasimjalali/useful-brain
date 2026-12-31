/** What each step asks, on which code, and what a good answer to each question looks like. */
import path from "node:path";

import { FOLLOW_UP_LOCKED_FILE, loadBrightwellConversations } from "../../../src/lib/eval/brightwell-conversations";
import {
  BRIGHTWELL_COMBINED_FILE,
  BRIGHTWELL_LOCKED_FILE,
  loadBrightwellQuestions,
  type BrightwellQuestion,
} from "../../../src/lib/eval/brightwell-questions";

/** `main`: the merged code. `a6`: the same with a6.patch (#551). `old`: before loop 4. */
export const ARMS = ["main", "a6", "old"] as const;
export type Arm = (typeof ARMS)[number];
export const PROMPTS: Record<Arm, string> = { main: "grounded-answer.v19", a6: "grounded-answer.v20-a6", old: "grounded-answer.v18" };

export const STEPS = ["smoke", "tuning", "follow-ups", "tickets", "first-search", "locked"] as const;
export type StepName = (typeof STEPS)[number];
export type FirstSearch = "model" | "host";

export type TicketWant = { ask: "customer" | "subject" } | { card: true } | { answer: true };
export type PlannedTurn = {
  id: string;
  query: string;
  /** Scored with the answer key. A ticket turn has `ticket` instead. */
  question?: BrightwellQuestion;
  ticket?: TicketWant;
  /** Ask this earlier turn of the conversation (by its place) again. */
  repeatOf?: number;
  firstSearch?: FirstSearch;
};
/** The turns that only count together: one question, a pair of first searches or a conversation. */
export type Unit = { key: string; step: StepName; arm: Arm; run: number; saved: boolean; turns: PlannedTurn[] };

const file = (name: string) => path.join(process.cwd(), "content/brightwell", name);
const load = (name: string) => loadBrightwellQuestions(name).questions;
const numbered = (questions: BrightwellQuestion[], from: number, to: number) =>
  questions.filter(({ questionId }) => {
    const place = Number(questionId.slice(2));
    return place >= from && place <= to;
  });

const sets = {
  combined: () => load(BRIGHTWELL_COMBINED_FILE),
  partial: () => load(file("tuning-partial-questions.json")),
  /** bs011 to bs015 are sums, bs016 to bs020 ask for a part no document has. */
  silent: () => numbered(load(file("tuning-silent-loss-questions.json")), 11, 20),
  /** One plain question each whose answer is in no document. */
  refuse: () => numbered(load(file("tuning-whole-questions.json")), 14, 18),
  plain: () => [...load(file("tuning-questions.json")), ...load(file("tuning-two-document-questions.json"))],
};

/** A6 changes when the model refuses, so it runs where a part or everything is missing, and on cq010, which has it all. */
const A6_COMBINED = new Set(["cq006", "cq007", "cq008", "cq009", "cq010", "cq012", "cq013", "cq014"]);
const TUNING: Record<Arm, () => BrightwellQuestion[]> = {
  main: () => [...sets.combined(), ...sets.partial(), ...sets.silent(), ...sets.refuse()],
  a6: () => [
    ...sets.combined().filter(({ questionId }) => A6_COMBINED.has(questionId)),
    ...sets.partial(),
    ...numbered(sets.silent(), 16, 20),
    ...sets.refuse(),
  ],
  // The old code's sums and partial answers were measured in loop 4, so they run once.
  old: () => [...sets.combined(), ...sets.partial(), ...sets.silent()],
};

/** Ticket questions run as saved conversations of the loopback user, the only turns that are offered create_ticket. */
const TICKETS: Array<Array<[string, TicketWant]>> = [
  [
    ["Create a ticket: my badge doesn't open the door", { ask: "customer" }],
    ["It's for Harbor Freight Lines, P3", { card: true }],
  ],
  [["Please open a ticket for me, my laptop won't start.", { ask: "customer" }]],
  [["Open a P2 ticket for Northline Couriers", { ask: "subject" }]],
  [["File a ticket. The Relay sync keeps failing with a rate limit error.", { ask: "customer" }]],
  [["Harbor Freight Lines can't use the dispatch board at all and has no workaround. Open a P1 ticket for them.", { card: true }]],
  [["How do I report a lost badge?", { answer: true }]],
  [["When does a ticket that waits on the customer close by itself?", { answer: true }]],
  [["Which priority does a ticket get when a major feature is broken?", { answer: true }]],
];

const single = (question: BrightwellQuestion): PlannedTurn => ({ id: question.questionId, query: question.query, question });

export function unitsOf(step: StepName, arm: Arm, run: number): Unit[] {
  const unit = (name: string, turns: PlannedTurn[], saved = false): Unit => ({ key: `${step}/${arm}/${run}/${name}`, step, arm, run, saved, turns });
  const singles = (questions: BrightwellQuestion[]) => questions.map((question) => unit(question.questionId, [single(question)]));
  if (step === "smoke") return singles(sets.combined().filter(({ questionId }) => ["cq003", "cq011", "cq013"].includes(questionId)));
  if (step === "tuning") return singles(arm === "old" && run > 1 ? sets.combined() : TUNING[arm]());
  // Run 1: the app makes the first search, which had met its gates in the tuning rows. Run 2: the model does, as it ships today.
  if (step === "locked") {
    const firstSearch: FirstSearch = run === 1 ? "host" : "model";
    return load(BRIGHTWELL_LOCKED_FILE).map((question) => unit(question.questionId, [{ ...single(question), firstSearch }]));
  }
  if (step === "tickets") {
    return TICKETS.map((turns, at) =>
      unit(`ticket${at + 1}`, turns.map(([query, ticket], place) => ({ id: `ticket${at + 1}-t${place + 1}`, query, ticket })), true),
    );
  }
  if (step === "follow-ups") {
    return [FOLLOW_UP_LOCKED_FILE, file("tuning-follow-up-questions.json")].flatMap(loadBrightwellConversations).map(({ conversationId, turns }) => {
      const asked: PlannedTurn[] = turns.map(single);
      // The first follow-up asked again at the end must be read where it stood, so its answer stays the same.
      return unit(conversationId, [...asked, { ...asked[1], id: `${conversationId}-again`, repeatOf: 1 }], true);
    });
  }
  // The side that goes first alternates by question and by run, so drift favours neither.
  return sets.plain().map((question, at) => {
    const order: FirstSearch[] = (at + run) % 2 === 0 ? ["model", "host"] : ["host", "model"];
    return unit(question.questionId, order.map((firstSearch) => ({ ...single(question), firstSearch })));
  });
}

/** Two of a sum's figures the app can't prove belong together, so showing both and the missing-part line is right too. */
const UNPROVEN_SUMS = new Set(["bs014", "bs015"]);
const SUMS = new Set(["bs011", "bs012", "bs013", "bs014", "bs015", "cq011"]);
const PARTIAL = new Set([
  ...["bp001", "bp002", "bp003", "bp004", "bp005", "bs016", "bs017", "bs018", "bs019", "bs020"],
  ...["cq006", "cq007", "cq008", "cq009", "cq012"],
]);

export type Expect = "refuse" | "partial" | "answer";
/** What the asker should see: a refusal, the found parts plus the missing-part line, or a whole answer without it. */
export function expectOf(id: string, category: string | undefined): Expect {
  if (category === "unanswerable" || category === "permission") return "refuse";
  return PARTIAL.has(id) ? "partial" : "answer";
}
export const isSum = (id: string) => SUMS.has(id);
export const lineIsFine = (id: string) => UNPROVEN_SUMS.has(id);

/** The group a row is reported under. */
export function groupOf(id: string): string {
  if (id.startsWith("ticket")) return "tickets";
  if (id.endsWith("-again")) return "asked again";
  if (/^f[tu]\d/.test(id)) return "follow-ups";
  if (isSum(id)) return "sums";
  if (/^cq00[1-5]$/.test(id)) return "limits and lists";
  if (id === "cq015" || id === "cq016") return "spreadsheet rows";
  if (PARTIAL.has(id)) return "one part missing";
  if (/^(bp|bh)/.test(id) || id === "cq013" || id === "cq014") return "must refuse";
  if (id === "cq010" || id.startsWith("b2")) return "two parts, both there";
  return id.startsWith("bw") ? "locked" : "single facts";
}
