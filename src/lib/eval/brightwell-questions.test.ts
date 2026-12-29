import { describe, expect, it } from "vitest";

import { canAccessChunk, type Principal } from "../acl/access";
import { askedFactCount } from "../agent/partial-answer";
import { loadBrightwellCorpus, type BrightwellDocument, type BrightwellFormat } from "./brightwell-corpus";
import {
  BRIGHTWELL_CATEGORIES,
  BRIGHTWELL_LOCKED_FILE,
  BRIGHTWELL_PARTIAL_FILE,
  BRIGHTWELL_TUNING_FILE,
  BRIGHTWELL_TWO_DOCUMENT_FILE,
  BRIGHTWELL_WHOLE_FILE,
  LOCKED_FLOORS,
  LOCKED_SET_SIZE,
  loadBrightwellQuestions,
  type BrightwellQuestion,
} from "./brightwell-questions";
import { statesFact } from "./score-northwind-answer";

const documents = new Map(loadBrightwellCorpus().map((document) => [document.documentId, document]));
const locked = loadBrightwellQuestions(BRIGHTWELL_LOCKED_FILE).questions;
const tuning = loadBrightwellQuestions(BRIGHTWELL_TUNING_FILE).questions;
const twoDocument = loadBrightwellQuestions(BRIGHTWELL_TWO_DOCUMENT_FILE).questions;
const partial = loadBrightwellQuestions(BRIGHTWELL_PARTIAL_FILE).questions;
const whole = loadBrightwellQuestions(BRIGHTWELL_WHOLE_FILE).questions;
const all = [...locked, ...tuning, ...twoDocument, ...partial, ...whole];

const FORMATS_FOR: Partial<Record<BrightwellQuestion["category"], BrightwellFormat[]>> = {
  table: ["csv", "xlsx"],
  image: ["png", "jpg"],
  scan: ["pdf-scan"],
};

function flat(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function canRead(principal: Principal, document: BrightwellDocument): boolean {
  return canAccessChunk(principal, {
    accessScope: document.accessScope,
    allowedRoles: document.allowedRoles,
    allowedDepartments: document.allowedDepartments,
    ownerUserId: document.ownerUserId ?? undefined,
  }).allowed;
}

function doc(id: string): BrightwellDocument {
  const document = documents.get(id);
  if (!document) {
    throw new Error(`unknown document ${id}`);
  }
  return document;
}

describe("Brightwell question sets", () => {
  it("has a locked set of the right size that meets every category floor", () => {
    expect(locked).toHaveLength(LOCKED_SET_SIZE);
    for (const category of BRIGHTWELL_CATEGORIES) {
      expect(locked.filter((question) => question.category === category).length, category).toBeGreaterThanOrEqual(
        LOCKED_FLOORS[category],
      );
    }
  });

  it("keeps tuning questions apart from the locked set", () => {
    expect(tuning.length).toBeGreaterThanOrEqual(40);
    const lockedIds = new Set(locked.map((question) => question.questionId));
    const lockedQueries = new Set(locked.map((question) => flat(question.query).toLowerCase()));
    expect(tuning.filter((question) => lockedIds.has(question.questionId))).toEqual([]);
    expect(tuning.filter((question) => lockedQueries.has(flat(question.query).toLowerCase()))).toEqual([]);
  });

  it("keeps two-document questions apart from the locked set, with one expected fact per part", () => {
    expect(twoDocument).toHaveLength(50);
    const pair = (question: BrightwellQuestion) => [...question.expectedDocumentIds].sort().join();
    const lockedPairs = new Set(locked.map(pair));
    const otherIds = new Set([...locked, ...tuning].map((question) => question.questionId));
    for (const question of twoDocument) {
      expect(question.category, question.questionId).toBe("cross_doc");
      expect(otherIds.has(question.questionId), question.questionId).toBe(false);
      expect(lockedPairs.has(pair(question)), question.questionId).toBe(false);
      const quotes = question.evidence.map((item) => item.quote);
      expect(question.expectedFacts, question.questionId).toHaveLength(question.evidence.length);
      const owners = question.evidence.map((item) => item.documentId);
      expect(new Set(owners), question.questionId).toEqual(new Set(question.expectedDocumentIds));
      // Fact n is stated by document n, and not by another document's quote, so quoting one document never covers both.
      question.expectedFacts!.forEach((spellings, part) => {
        expect(statesFact(doc(owners[part]).text, spellings), spellings[0]).toBe(true);
        quotes.forEach((quote, other) => {
          if (owners[other] !== owners[part]) expect(statesFact(quote, spellings), `${question.questionId}: ${spellings[0]}`).toBe(false);
        });
      });
    }
  });

  it("keeps three-fact questions apart from the locked set, with two stated facts or none", () => {
    const others = [...locked, ...tuning, ...twoDocument].flatMap(({ questionId, query }) => [questionId, flat(query).toLowerCase()]);
    for (const question of partial) {
      expect(others, question.questionId).not.toContain(question.questionId);
      expect(others, question.questionId).not.toContain(flat(question.query).toLowerCase());
      expect(askedFactCount(question.query), question.questionId).toBeGreaterThanOrEqual(3);
      if (question.category !== "single_doc") continue;
      expect(question.expectedFacts, question.questionId).toHaveLength(2);
      question.expectedFacts!.forEach((spellings, part) =>
        expect(statesFact(question.evidence[part].quote, spellings), `${question.questionId}: ${spellings[0]}`).toBe(true),
      );
    }
  });

  it("keeps the whole-answer questions apart from every other set, with each expected fact in its own quote", () => {
    const others = [...locked, ...tuning, ...twoDocument, ...partial].flatMap(({ questionId, query }) => [questionId, flat(query).toLowerCase()]);
    for (const question of whole) {
      expect(others, question.questionId).not.toContain(question.questionId);
      expect(others, question.questionId).not.toContain(flat(question.query).toLowerCase());
      (question.expectedFacts ?? []).forEach((spellings, part) =>
        expect(statesFact(question.evidence[part].quote, spellings), `${question.questionId}: ${spellings[0]}`).toBe(true),
      );
    }
  });

  it.each(all.map((question) => [question.questionId, question] as const))(
    "%s is answerable from its cited documents by its principal",
    (_, question) => {
      const answerable = question.category !== "unanswerable" && question.category !== "permission";
      if (!answerable) {
        expect(question.expectedDocumentIds).toEqual([]);
      }
      for (const id of question.expectedDocumentIds) {
        expect(canRead(question.principal, doc(id)), `${id} must be readable`).toBe(true);
        expect(question.evidence.some((item) => item.documentId === id), `${id} needs evidence`).toBe(true);
      }
      // Every quote is verbatim (whitespace aside) in the document it cites.
      for (const item of question.evidence) {
        expect(flat(doc(item.documentId).text), item.quote).toContain(flat(item.quote));
      }
      const wanted = FORMATS_FOR[question.category];
      if (wanted) {
        expect(question.expectedDocumentIds.some((id) => wanted.includes(doc(id).format))).toBe(true);
      }
      if (question.category === "cross_doc") {
        expect(new Set(question.expectedDocumentIds).size).toBeGreaterThanOrEqual(2);
      }
      if (question.category === "unanswerable") {
        expect(question.evidence).toEqual([]);
      }
      if (question.category === "permission") {
        // The fact exists, but only in documents this principal can't read.
        expect(question.forbiddenDocumentIds.length).toBeGreaterThan(0);
        for (const id of question.forbiddenDocumentIds) {
          expect(canRead(question.principal, doc(id)), `${id} must be denied`).toBe(false);
        }
        expect(question.evidence.length).toBeGreaterThan(0);
        const readable = [...documents.values()].filter((document) => canRead(question.principal, document));
        for (const item of question.evidence) {
          expect(question.forbiddenDocumentIds).toContain(item.documentId);
          expect(readable.filter((document) => flat(document.text).includes(flat(item.quote))).map((d) => d.documentId)).toEqual([]);
        }
      } else {
        expect(question.forbiddenDocumentIds).toEqual([]);
      }
    },
  );
});
