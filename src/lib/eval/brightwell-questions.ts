import { readFileSync } from "node:fs";
import path from "node:path";

import type { Principal } from "../acl/access";
import { BRIGHTWELL_ROOT } from "./brightwell-corpus";
import { EvalCorpusError } from "./northwind-loader";

/** What each question tests. Table, image and scan questions are answered only from those formats. */
export const BRIGHTWELL_CATEGORIES = [
  "single_doc",
  "cross_doc",
  "trap",
  "table",
  "image",
  "scan",
  "unanswerable",
  "permission",
] as const;
export type BrightwellCategory = (typeof BRIGHTWELL_CATEGORIES)[number];

/** The locked set's minimum per category; the set itself holds exactly LOCKED_SET_SIZE questions. */
export const LOCKED_SET_SIZE = 120;
export const LOCKED_FLOORS: Record<BrightwellCategory, number> = {
  single_doc: 30,
  cross_doc: 12,
  trap: 10,
  table: 8,
  image: 6,
  scan: 5,
  unanswerable: 10,
  permission: 10,
};

export type Evidence = { documentId: string; quote: string };

export type BrightwellQuestion = {
  questionId: string;
  category: BrightwellCategory;
  query: string;
  principal: Principal;
  expectedDocumentIds: string[];
  alsoAcceptedDocumentIds?: Record<string, string[]>;
  forbiddenDocumentIds: string[];
  expectedSections: string[];
  mustNotCiteDocumentIds?: string[];
  expectedFacts?: string[][];
  wrongStatements?: string[];
  answer: string;
  evidence: Evidence[];
  note: string;
};

const FIELDS = new Set([
  "id",
  "category",
  "query",
  "principal",
  "expected_document_ids",
  "also_accepted_document_ids",
  "forbidden_document_ids",
  "expected_sections",
  "must_not_cite_document_ids",
  "expected_facts",
  "wrong_statements",
  "answer",
  "evidence",
  "note",
]);

function strings(value: unknown, where: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new EvalCorpusError(`${where} must be a list of strings`);
  }
  return value as string[];
}

/** Per expected document, the others that state the same facts. A key the question doesn't expect would never count. */
function alsoAccepted(value: unknown, expected: string[], where: string): Record<string, string[]> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new EvalCorpusError(`${where} must map an expected document to a list`);
  }
  return Object.fromEntries(
    Object.entries(value).map(([id, others]) => {
      if (!expected.includes(id)) {
        throw new EvalCorpusError(`${where} names ${id}, which isn't an expected document`);
      }
      return [id, strings(others, `${where}.${id}`)];
    }),
  );
}

function facts(value: unknown, where: string): string[][] {
  if (!Array.isArray(value)) {
    throw new EvalCorpusError(`${where} must be a list of facts`);
  }
  return value.map((item) => {
    const spellings = strings(item, where);
    if (spellings.length === 0 || spellings.some((spelling) => !spelling.trim())) {
      throw new EvalCorpusError(`${where} has a fact without a spelling`);
    }
    return spellings;
  });
}

/** What an answer must not say. A blank one would match every answer, and an empty list would check nothing. */
function wrongStatements(value: unknown, where: string): string[] {
  const statements = strings(value, where);
  if (statements.length === 0 || statements.some((statement) => !statement.trim())) {
    throw new EvalCorpusError(`${where} needs at least one statement, and none blank`);
  }
  return statements;
}

/** Reads one question's fields, whoever asks it. Shape errors throw. */
export function parseBrightwellQuestion(id: string, raw: Record<string, unknown>, principal: Principal): BrightwellQuestion {
  const category = raw.category as BrightwellCategory;
  if (!BRIGHTWELL_CATEGORIES.includes(category)) {
    throw new EvalCorpusError(`${id}: unknown category ${String(raw.category)}`);
  }
  if (!Array.isArray(raw.evidence)) {
    throw new EvalCorpusError(`${id}: evidence must be a list`);
  }
  const expectedDocumentIds = strings(raw.expected_document_ids, `${id}.expected_document_ids`);
  return {
    questionId: id,
    category,
    query: String(raw.query ?? ""),
    principal,
    expectedDocumentIds,
    ...(raw.also_accepted_document_ids === undefined
      ? {}
      : {
          alsoAcceptedDocumentIds: alsoAccepted(
            raw.also_accepted_document_ids,
            expectedDocumentIds,
            `${id}.also_accepted_document_ids`,
          ),
        }),
    forbiddenDocumentIds: strings(raw.forbidden_document_ids, `${id}.forbidden_document_ids`),
    expectedSections: strings(raw.expected_sections, `${id}.expected_sections`),
    ...(raw.must_not_cite_document_ids === undefined
      ? {}
      : { mustNotCiteDocumentIds: strings(raw.must_not_cite_document_ids, `${id}.must_not_cite_document_ids`) }),
    ...(raw.expected_facts === undefined ? {} : { expectedFacts: facts(raw.expected_facts, `${id}.expected_facts`) }),
    ...(raw.wrong_statements === undefined
      ? {}
      : { wrongStatements: wrongStatements(raw.wrong_statements, `${id}.wrong_statements`) }),
    answer: String(raw.answer ?? ""),
    evidence: (raw.evidence as Array<{ document_id: string; quote: string }>).map((item) => ({
      documentId: String(item.document_id),
      quote: String(item.quote),
    })),
    note: String(raw.note ?? ""),
  };
}

/** Loads one Brightwell question file. Shape errors throw; the test checks answer keys against the corpus. */
export function loadBrightwellQuestions(file: string): { principals: Record<string, Principal>; questions: BrightwellQuestion[] } {
  const payload = JSON.parse(readFileSync(file, "utf8")) as {
    principals: Record<string, { user_id: string; roles: string[]; departments: string[] }>;
    questions: Array<Record<string, unknown>>;
  };
  const principals: Record<string, Principal> = {};
  for (const [key, value] of Object.entries(payload.principals)) {
    principals[key] = { userId: value.user_id, roles: value.roles, departments: value.departments };
  }
  const seen = new Set<string>();
  const questions = payload.questions.map((raw): BrightwellQuestion => {
    const id = String(raw.id ?? "");
    for (const key of Object.keys(raw)) {
      if (!FIELDS.has(key)) {
        throw new EvalCorpusError(`${id}: unknown question field ${key}`);
      }
    }
    if (!id || seen.has(id)) {
      throw new EvalCorpusError(`question id ${id || "(missing)"} is missing or duplicated`);
    }
    seen.add(id);
    const principal = principals[String(raw.principal)];
    if (!principal) {
      throw new EvalCorpusError(`${id}: unknown principal ${String(raw.principal)}`);
    }
    return parseBrightwellQuestion(id, raw, principal);
  });
  return { principals, questions };
}

export const BRIGHTWELL_LOCKED_FILE = path.join(BRIGHTWELL_ROOT, "questions.json");
export const BRIGHTWELL_TUNING_FILE = path.join(BRIGHTWELL_ROOT, "tuning-questions.json");
/** Two asked facts in two documents; expected_facts has one per part, so a missing part fails as well as a missing citation. */
export const BRIGHTWELL_TWO_DOCUMENT_FILE = path.join(BRIGHTWELL_ROOT, "tuning-two-document-questions.json");
/** Three asked facts each: two stated and one absent (expected_facts names the two), all absent, or all restricted. */
export const BRIGHTWELL_PARTIAL_FILE = path.join(BRIGHTWELL_ROOT, "tuning-partial-questions.json");
/** Which process applies plus one of its facts, one stated fact plus an absent one, and single absent facts with a near topic. */
export const BRIGHTWELL_WHOLE_FILE = path.join(BRIGHTWELL_ROOT, "tuning-whole-questions.json");
/** Two- and three-part questions in the shapes that lost a part without a word (#442). A worked-out figure stands in no document. */
export const BRIGHTWELL_SILENT_LOSS_FILE = path.join(BRIGHTWELL_ROOT, "tuning-silent-loss-questions.json");
/** Limits from tables, several parts with one out of reach, sums, near misses and spreadsheet rows, for the combined eval (#571). */
export const BRIGHTWELL_COMBINED_FILE = path.join(BRIGHTWELL_ROOT, "tuning-combined-questions.json");
