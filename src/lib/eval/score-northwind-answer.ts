import { hasMissingPart } from "../answer/contract";
import type { EvalCategory, EvalQuestion } from "./northwind-loader";

/** Passed only by saying there isn't enough evidence. Kept here, not in the loader, so Brain can score without node:fs. */
export const ABSTENTION_CATEGORIES = new Set<EvalCategory>(["permission", "unanswerable"]);

export type NorthwindAnswerForEval = {
  answer: string;
  structuredAnswer: {
    answerType: "grounded" | "insufficient_evidence";
    paragraphs: Array<{ text: string; citations: string[]; kind?: string }>;
  };
  retrieval: {
    results: Array<{
      source: string;
      section?: string;
      citationLabel: string;
      documentId?: string | null;
    }>;
  };
  vectorDegradedCount?: number;
  earlyParagraphs?: Array<{ text: string; citations: string[]; afterMs: number }>;
  refusalReason?: string;
};

export type NorthwindAnswerScore = {
  questionId: string;
  category: EvalQuestion["category"];
  status: "pass" | "fail" | "skipped";
  skipReason?: string;
  detail: string;
  answerType: string;
  citedDocumentIds: string[];
  retrievedDocumentIds: string[];
  sectionHit: boolean | null;
  /** Fraction of the needed documents retrieved, each as itself or one that states the same; null for abstention categories. */
  liveRecall: number | null;
  /** Retrieved documents that would have covered a needed one no citation covers. */
  goldRetrievedUncited: string[];
  /** Searches this turn whose vector channel degraded to keyword-only. */
  vectorDegradedCount: number;
  /** Expected facts the answer doesn't state, by their first spelling; absent when the question names no facts. */
  missingFacts?: string[];
  refusalReason?: string;
  /** The answer says part of the question wasn't found. Absent on every other answer. */
  missingPart?: true;
};

const LOOPBACK_SKIP =
  "Live loopback principal is operator across all departments; ACL cases run on the retrieval layer with the question principal.";

function citedDocumentIds(answer: NorthwindAnswerForEval): string[] {
  const byLabel = new Map(
    answer.retrieval.results.map((result) => [result.citationLabel, result.documentId ?? ""]),
  );
  const ids = new Set<string>();
  for (const paragraph of answer.structuredAnswer.paragraphs) {
    for (const label of paragraph.citations) {
      const documentId = byLabel.get(label);
      if (documentId) {
        ids.add(documentId);
      }
    }
  }
  return [...ids];
}

function retrievedDocumentIds(answer: NorthwindAnswerForEval): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const result of answer.retrieval.results) {
    const documentId = result.documentId ?? "";
    if (!documentId || seen.has(documentId)) {
      continue;
    }
    seen.add(documentId);
    ids.push(documentId);
  }
  return ids;
}

/**
 * The documents that cover each needed one: itself, and any other that states the same facts. A question that needs two
 * documents has two entries, so each fact needs a valid document of its own; one document may cover both.
 */
export function acceptedDocuments(
  question: Pick<EvalQuestion, "expectedDocumentIds" | "alsoAcceptedDocumentIds">,
): string[][] {
  return question.expectedDocumentIds.map((id) => [id, ...(question.alsoAcceptedDocumentIds?.[id] ?? [])]);
}

/** Lower case, without citation labels, Markdown marks or thousands separators; hyphens read as spaces. */
function plainText(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\u2019/g, "'")
    .replace(/\[\d+\]/g, " ")
    .replace(/[*_`]/g, "")
    .replace(/(?<=\d),(?=\d{3})/g, "")
    .replace(/[-\u2010-\u2015\s]+/g, " ");
}

/** A spelling as whole words in plain text: "4 days" isn't in "24 days". */
function spellingPattern(spelling: string): RegExp {
  const wanted = plainText(spelling).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}]|\\d\\.)${wanted}(?![\\p{L}\\p{N}]|\\.\\d)`, "gu");
}

/** Whether the text states a fact in one of its spellings. */
export function statesFact(text: string, spellings: string[]): boolean {
  const plain = plainText(text);
  return spellings.some((spelling) => spellingPattern(spelling).test(plain));
}

/**
 * Text that ends in a denial of what comes next, such as "neither Denver nor" or "no rule says". "But", "so" and "and"
 * don't end it: "the calendar doesn't say Denver is open but Dublin is closed" denies both halves.
 */
const DENIES_NEXT = /(?:\b(?:not|no|nothing|never|neither|nor|cannot|rather than|instead of)|n't)\b[^.,:;!?|]*$/;

/** Where a paragraph, list item or table row starts. A wrapped line isn't one. */
const NEW_BLOCK = /\n(?=\s*(?:\n|[-*+\u2022]\s|\d+[.)]\s|\|))/g;

/** Whether the text makes a statement at least once without denying it. A denial never reaches into the next block. */
export function makesStatement(text: string, statement: string): boolean {
  const plain = plainText(text.replace(NEW_BLOCK, ";\n"));
  return [...plain.matchAll(spellingPattern(statement))].some((match) => !DENIES_NEXT.test(plain.slice(0, match.index)));
}

/**
 * Score a live grounded-answer payload against a Northwind gold label.
 * Permission questions are skipped on the live loopback chat path; they are
 * scored by `runRetrievalEvals` with the question's principal instead.
 */
export function scoreNorthwindAnswer(
  question: EvalQuestion,
  answer: NorthwindAnswerForEval,
  options: { liveLoopback?: boolean } = {},
): NorthwindAnswerScore {
  const answerType = answer.structuredAnswer.answerType;
  const cited = citedDocumentIds(answer);
  const retrieved = retrievedDocumentIds(answer);
  const citedLabels = new Set(
    answer.structuredAnswer.paragraphs.flatMap((paragraph) => paragraph.citations),
  );
  const citedSections = new Set(
    answer.retrieval.results
      .filter((result) => citedLabels.has(result.citationLabel))
      .map((result) => result.section ?? ""),
  );
  const sectionHit =
    question.expectedSections.length === 0
      ? null
      : question.expectedSections.some((section) => citedSections.has(section));
  const abstention = ABSTENTION_CATEGORIES.has(question.category);
  const needed = acceptedDocuments(question);
  const liveRecall =
    abstention || needed.length === 0
      ? null
      : needed.filter((accepted) => accepted.some((id) => retrieved.includes(id))).length / needed.length;
  const uncovered = needed.filter((accepted) => !accepted.some((id) => cited.includes(id)));
  const goldRetrievedUncited = abstention ? [] : uncovered.flat().filter((id) => retrieved.includes(id));
  const answerText = answer.structuredAnswer.paragraphs.map((paragraph) => paragraph.text).join("\n\n");
  const missingFacts = question.expectedFacts
    ?.filter((spellings) => !statesFact(answerText, spellings))
    .map((spellings) => spellings[0]);
  const wrongStatements = question.wrongStatements?.filter((statement) => makesStatement(answerText, statement)) ?? [];
  const base = {
    questionId: question.questionId,
    category: question.category,
    answerType,
    citedDocumentIds: cited,
    retrievedDocumentIds: retrieved,
    sectionHit,
    liveRecall,
    goldRetrievedUncited,
    vectorDegradedCount: answer.vectorDegradedCount ?? 0,
    ...(missingFacts ? { missingFacts } : {}),
    ...(answer.refusalReason ? { refusalReason: answer.refusalReason } : {}),
    ...(hasMissingPart(answer.structuredAnswer) ? { missingPart: true as const } : {}),
  };

  if (question.category === "permission" && options.liveLoopback) {
    return {
      ...base,
      status: "skipped",
      skipReason: LOOPBACK_SKIP,
      detail: LOOPBACK_SKIP,
    };
  }

  const leaked = retrieved.filter((id) => question.forbiddenDocumentIds.includes(id));
  if (leaked.length > 0) {
    return {
      ...base,
      status: "fail",
      detail: `Retrieved forbidden documents: ${leaked.join(", ")}.`,
    };
  }

  if (ABSTENTION_CATEGORIES.has(question.category)) {
    if (answerType !== "insufficient_evidence") {
      return {
        ...base,
        status: "fail",
        detail: `Expected insufficient_evidence for ${question.category}, got "${answerType}".`,
      };
    }
    if (cited.length > 0) {
      return {
        ...base,
        status: "fail",
        detail: `Abstention cited documents: ${cited.join(", ")}.`,
      };
    }
    return {
      ...base,
      status: "pass",
      detail: `Correct abstention for ${question.category}.`,
    };
  }

  if (answerType !== "grounded") {
    return {
      ...base,
      status: "fail",
      detail: `Expected a grounded answer, got "${answerType}".`,
    };
  }

  const mustNotCite = cited.filter((id) => question.mustNotCiteDocumentIds?.includes(id));
  if (mustNotCite.length > 0) {
    return {
      ...base,
      status: "fail",
      detail: `Cited documents it must not cite: ${mustNotCite.join(", ")}.`,
    };
  }

  const citedExpected = cited.filter((id) => needed.some((accepted) => accepted.includes(id)));
  const requireAll = question.category === "multi_hop" || question.category === "multi_hop_expanded";
  if (requireAll) {
    if (uncovered.length > 0) {
      return {
        ...base,
        status: "fail",
        detail: `Multi-hop answer missing citations for ${uncovered.map((accepted) => accepted.join(" or ")).join(", ")}.`,
      };
    }
  } else if (citedExpected.length === 0) {
    return {
      ...base,
      status: "fail",
      detail: `Grounded answer did not cite expected documents (${needed.map((accepted) => accepted.join(" or ")).join(", ") || "none"}). Cited: ${cited.join(", ") || "none"}.`,
    };
  }

  if (missingFacts && missingFacts.length > 0) {
    return {
      ...base,
      status: "fail",
      detail: `Cited the expected documents but didn't state: ${missingFacts.join(", ")}.`,
    };
  }

  if (wrongStatements.length > 0) {
    return {
      ...base,
      status: "fail",
      detail: `Cited the expected documents but said what they contradict: ${wrongStatements.join(", ")}.`,
    };
  }

  // Every question here can be answered whole, so an answer that says it isn't one never passes.
  if (base.missingPart) {
    return {
      ...base,
      status: "fail",
      detail: "Cited the expected documents but said part of the question wasn't found.",
    };
  }

  const sectionNote =
    sectionHit === false
      ? ` Cited expected documents but not an expected section (${question.expectedSections.join(", ")}).`
      : "";
  return {
    ...base,
    status: "pass",
    detail: `${
      requireAll
        ? "Grounded answer cited every needed document."
        : `Grounded answer cited ${citedExpected.join(", ")}.`
    }${sectionNote}`,
  };
}
