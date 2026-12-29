/**
 * The Brightwell test questions Run evals can ask from the Evals page: the locked 120 without the permission questions.
 * A run answers with its starter's own read rights, and a permission question only means something asked as the person
 * it names, so those stay with the full check (live-brightwell-eval.ts). Brain only: the questions carry their answers,
 * so they never go to the web app.
 */
import questionsFile from "../../../content/brightwell/questions.json";
import type { BrightwellCategory } from "./brightwell-questions";
import type { EvalCategory, EvalQuestion } from "./northwind-loader";
import { acceptedDocuments, scoreNorthwindAnswer, type NorthwindAnswerForEval, type NorthwindAnswerScore } from "./score-northwind-answer";

/** How the shared scorer reads each Brightwell category: cross-document answers must cite every gold document. */
export const SCORED_AS: Record<BrightwellCategory, EvalCategory> = {
  single_doc: "factual",
  table: "factual",
  image: "factual",
  scan: "factual",
  cross_doc: "multi_hop",
  trap: "trap",
  unanswerable: "unanswerable",
  permission: "permission",
};

export type AskedCategory = Exclude<BrightwellCategory, "permission">;
export type AskedQuestion = {
  id: string;
  category: AskedCategory;
  query: string;
  expectedDocumentIds: string[];
} & Pick<EvalQuestion, "alsoAcceptedDocumentIds" | "expectedFacts" | "wrongStatements">;

const ASKED: AskedQuestion[] = questionsFile.questions
  .filter((question) => question.category !== "permission")
  .map((question) => ({
    id: question.id,
    category: question.category as AskedCategory,
    query: question.query,
    expectedDocumentIds: question.expected_document_ids,
    alsoAcceptedDocumentIds: question.also_accepted_document_ids,
    expectedFacts: question.expected_facts,
    wrongStatements: question.wrong_statements,
  }));

/**
 * The key and questions these answers are scored with, as the start of their questionSetDigest. A run records it after
 * its settings, so runs scored by different keys are never compared. asked-questions.test.ts fails with the new value
 * when the locked set changes.
 */
export const ANSWER_KEY = "4b848cdb3d03";

/** A run's settings with the answer key that scores it. */
export function withAnswerKey(configVersion: string): string {
  return `${configVersion}|key-${ANSWER_KEY}`;
}

/** The answer key a stored run was scored with; null for the runs from before the key was recorded. */
export function answerKeyOf(configVersion: string | null): string | null {
  return configVersion?.match(/\|key-([0-9a-f]+)$/)?.[1] ?? null;
}

const BY_ID = new Map(ASKED.map((question) => [question.id, question]));

/** Every document a question needs, for one read of which of them someone can open. */
export const EXPECTED_DOCUMENT_IDS = [...new Set(ASKED.flatMap((question) => question.expectedDocumentIds))];

/**
 * The questions someone who can read these documents can be asked, in the set's order. One that needs a document they
 * can't read is left out: refusing it would be right, so it can't score the answers. Empty when only the questions no
 * document covers are left, since a run of refusals says nothing about answers.
 */
export function questionsFor(readable: { has(documentId: string): boolean }): AskedQuestion[] {
  const asked = ASKED.filter((question) => question.expectedDocumentIds.every((id) => readable.has(id)));
  return asked.some((question) => question.expectedDocumentIds.length > 0) ? asked : [];
}

/** A stored result's question. The set is locked, so an id it doesn't hold is a corrupt row and fails loud. */
export function askedQuestion(id: string): AskedQuestion {
  const question = BY_ID.get(id);
  if (!question) {
    throw new Error(`eval question ${id} isn't in the Brightwell set`);
  }
  return question;
}

/** Scored exactly as the full check scores it. */
export function scoreAskedQuestion(question: AskedQuestion, answer: NorthwindAnswerForEval): NorthwindAnswerScore {
  const scored: EvalQuestion = {
    questionId: question.id,
    category: SCORED_AS[question.category],
    query: question.query,
    // Who asks and which sections hold the answer don't decide a pass; the run asks as its starter.
    principal: { userId: "", roles: [], departments: [] },
    expectedDocumentIds: question.expectedDocumentIds,
    alsoAcceptedDocumentIds: question.alsoAcceptedDocumentIds,
    expectedFacts: question.expectedFacts,
    wrongStatements: question.wrongStatements,
    expectedSections: [],
    forbiddenDocumentIds: [],
    note: "",
  };
  return scoreNorthwindAnswer(scored, answer);
}

/**
 * The documents an answer is held to: each needed one, or the one it cited that states the same. What's left uncited is
 * what it missed.
 */
export function neededDocuments(question: AskedQuestion, citedDocumentIds: readonly string[]): string[] {
  return acceptedDocuments(question).map((accepted) => accepted.find((id) => citedDocumentIds.includes(id)) ?? accepted[0]);
}

/** Whether an answer cited what the question needs: a document for each part of a two-document question, else one. */
export function citedExpected(question: AskedQuestion, citedDocumentIds: readonly string[]): boolean {
  const isCited = (id: string) => citedDocumentIds.includes(id);
  const needed = neededDocuments(question, citedDocumentIds);
  return question.category === "cross_doc" ? needed.every(isCited) : needed.some(isCited);
}
