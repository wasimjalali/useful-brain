import { describe, expect, it } from "vitest";

import { canAccessChunk, type Principal } from "../acl/access";
import { askedFactCount } from "../agent/partial-answer";
import { chunkDocument } from "../ingest/chunker";
import { loadBrightwellCorpus, type BrightwellDocument, type BrightwellFormat } from "./brightwell-corpus";
import {
  BRIGHTWELL_CATEGORIES,
  BRIGHTWELL_COMBINED_FILE,
  BRIGHTWELL_LOCKED_FILE,
  BRIGHTWELL_PARTIAL_FILE,
  BRIGHTWELL_SILENT_LOSS_FILE,
  BRIGHTWELL_TUNING_FILE,
  BRIGHTWELL_TWO_DOCUMENT_FILE,
  BRIGHTWELL_WHOLE_FILE,
  LOCKED_FLOORS,
  LOCKED_SET_SIZE,
  loadBrightwellQuestions,
  parseBrightwellQuestion,
  type BrightwellQuestion,
} from "./brightwell-questions";
import { brightwellSeedDocuments } from "./brightwell-seed";
import { toEvalQuestion } from "./live-brightwell-eval";
import { acceptedDocuments, makesStatement, scoreNorthwindAnswer, statesFact } from "./score-northwind-answer";

const documents = new Map(loadBrightwellCorpus().map((document) => [document.documentId, document]));
const locked = loadBrightwellQuestions(BRIGHTWELL_LOCKED_FILE).questions;
const tuning = loadBrightwellQuestions(BRIGHTWELL_TUNING_FILE).questions;
const twoDocument = loadBrightwellQuestions(BRIGHTWELL_TWO_DOCUMENT_FILE).questions;
const partial = loadBrightwellQuestions(BRIGHTWELL_PARTIAL_FILE).questions;
const whole = loadBrightwellQuestions(BRIGHTWELL_WHOLE_FILE).questions;
const silentLoss = loadBrightwellQuestions(BRIGHTWELL_SILENT_LOSS_FILE).questions;
const combined = loadBrightwellQuestions(BRIGHTWELL_COMBINED_FILE).questions;
const all = [...locked, ...tuning, ...twoDocument, ...partial, ...whole, ...silentLoss, ...combined];

/** Per question, the figure no document states and the two quoted ones it comes from. It's the last expected fact. */
const WORKED_OUT: Record<string, { from: [string, string]; figure: string }> = {
  bs011: { from: ["2 hours", "2 hours"], figure: "4 hours" },
  bs012: { from: ["10 minutes", "10 minutes"], figure: "20 minutes" },
  bs013: { from: ["$2,500", "5"], figure: "$12,500" },
  bs014: { from: ["18 weeks", "4 weeks"], figure: "22 weeks" },
  bs015: { from: ["30 days", "15-day"], figure: "45 days" },
  cq011: { from: ["2 hours", "2 hours"], figure: "4 hours" },
};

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

  const refuses = (question: BrightwellQuestion) => question.category === "unanswerable" || question.category === "permission";
  const answerable = locked.filter((question) => !refuses(question));

  it.each(answerable.map((question) => [question.questionId, question] as const))(
    "%s has facts to state, and every accepted document states its own to someone who can read it",
    (_, question) => {
      const quoted = (id: string) =>
        question.evidence.filter((item) => item.documentId === id).map((item) => item.quote).join("\n");
      const facts = question.expectedFacts ?? [];
      expect(facts.length).toBeGreaterThan(0);
      for (const spellings of facts) {
        expect(question.expectedDocumentIds.some((id) => statesFact(quoted(id), spellings)), spellings[0]).toBe(true);
      }
      for (const [expected, ...others] of acceptedDocuments(question)) {
        const own = facts.filter((spellings) => statesFact(quoted(expected), spellings));
        expect(own.length, `${expected} states a scored fact`).toBeGreaterThan(0);
        for (const id of others) {
          expect(canRead(question.principal, doc(id)), `${id} must be readable`).toBe(true);
          for (const spellings of own) expect(statesFact(quoted(id), spellings), `${id}: ${spellings[0]}`).toBe(true);
        }
      }
    },
  );

  const statusOf = (questionId: string, text: string) => {
    const question = locked.find((candidate) => candidate.questionId === questionId)!;
    return scoreNorthwindAnswer(toEvalQuestion(question), {
      answer: text,
      structuredAnswer: { answerType: "grounded", paragraphs: [{ text, citations: question.expectedDocumentIds }] },
      retrieval: { results: question.expectedDocumentIds.map((id) => ({ source: id, citationLabel: id, documentId: id })) },
    }).status;
  };

  it.each([
    ["bw001", "Yes. Offline mode is on every plan: Hub Essentials, Hub Professional and Hub Enterprise."],
    ["bw001", "Yes. Offline mode is on every plan (Hub Essentials, Hub Professional and Hub Enterprise)."],
    ["bw001", "Yes. Offline mode is available on all three plans: Hub Essentials, Hub Professional and Hub Enterprise."],
    ["bw060", "The CFO approves it with 3 quotes. Legal doesn't have to review the contract."],
    ["bw063", "The CEO approves the discount and the CFO signs the contract."],
    ["bw063", "The CEO approves the 30% discount and the CFO signs the contract."],
    ["bw080", "Marketing grows the most, ahead of Sales."],
    ["bw084", "Dublin is closed on Good Friday. Denver is open."],
    ["bw084", "Denver is open.\n- Toronto isn't open\n- Dublin is closed on Good Friday"],
  ])("fails %s when the answer has the words of every fact but says the opposite: %s", (questionId, text) => {
    expect(statusOf(questionId, text)).toBe("fail");
  });

  it.each([
    ["bw001", "Offline mode isn't on Essentials. It's on Hub Professional and Hub Enterprise."],
    ["bw001", "No, it isn't true that offline mode is on every plan. Only Hub Professional and Hub Enterprise have it."],
    ["bw001", "Offline mode is on every plan except Hub Essentials, so on Hub Professional and Hub Enterprise."],
    ["bw060", "The CFO approves it with 3 quotes. It's not the case that Legal doesn't have to review the contract."],
    ["bw063", "The CFO, not the CEO, approves the discount. The CFO signs the contract only up to $2 million, so the CEO signs this one."],
    ["bw063", "Neither the VP Sales nor the CEO approves the discount: the CFO does. The CEO signs."],
    ["bw063", "The CFO approves the discount, and the CEO signs. No rule says the CEO approves the discount."],
    ["bw063", "The CFO rather than the CEO approves the discount. The CEO signs the contract."],
    ["bw080", "Engineering grows the most in dollars, ahead of Sales, but Sales grows the most in percentage terms, ahead of Engineering."],
    ["bw084", "Yes. Neither Denver nor Dublin is closed on Good Friday, only Toronto."],
    ["bw084", "Dublin is open on Good Friday. Dublin is closed on Easter Monday."],
    ["bw084", "Yes, it is open. Nothing in the calendar says Dublin is closed on Good Friday."],
    ["bw084", "Both are open. The calendar doesn't say Denver is open but Dublin is closed on Good Friday."],
    ["bw001", "Offline mode is on every plan (except Hub Essentials), so on Hub Professional and Hub Enterprise."],
  ])("passes %s when the answer denies the wrong thing or says something close that's true: %s", (questionId, text) => {
    expect(statusOf(questionId, text)).toBe("pass");
  });

  it("never fails a question's own answer or its documents' own words for a wrong statement", () => {
    for (const { questionId, answer, evidence, wrongStatements = [] } of all) {
      const text = [answer, ...evidence.map(({ quote }) => quote)].join("\n");
      expect(wrongStatements.filter((statement) => makesStatement(text, statement)), questionId).toEqual([]);
    }
  });

  it("refuses wrong statements that would match every answer or none", () => {
    const raw = { category: "single_doc", expected_document_ids: ["bw_a"], forbidden_document_ids: [], expected_sections: [], evidence: [] };
    const parse = (wrong: unknown) =>
      parseBrightwellQuestion("bw999", { ...raw, wrong_statements: wrong }, locked[0].principal).wrongStatements;
    expect(parse(["on every plan."])).toEqual(["on every plan."]);
    for (const bad of [[], [" "], "on every plan.", [["on every plan."]]]) expect(() => parse(bad)).toThrow(/bw999.wrong_statements/);
  });

  it("gives questions that must be refused no fact to state and no other document", () => {
    for (const question of locked.filter(refuses)) {
      expect([question.expectedFacts, question.alsoAcceptedDocumentIds], question.questionId).toEqual([undefined, undefined]);
    }
  });

  it("fails a trap answered from its look-alike, even when it states the right facts", () => {
    for (const question of locked.filter(({ category }) => category === "trap")) {
      const lookAlikes = question.note.match(/bw_[a-z0-9_]+/g) ?? [];
      expect(lookAlikes.length, question.questionId).toBeGreaterThan(0);
      const text = question.expectedFacts!.map(([spelling]) => spelling).join(", ");
      const statusCiting = (documentId: string) =>
        scoreNorthwindAnswer(toEvalQuestion(question), {
          answer: text,
          structuredAnswer: { answerType: "grounded", paragraphs: [{ text, citations: ["[1]"] }] },
          retrieval: { results: [{ source: documentId, citationLabel: "[1]", documentId }] },
        }).status;
      for (const id of lookAlikes) expect(statusCiting(doc(id).documentId), `${question.questionId} from ${id}`).toBe("fail");
      expect(statusCiting(question.expectedDocumentIds[0]), question.questionId).toBe("pass");
    }
  });

  it("refuses another document for one the question doesn't expect", () => {
    const raw = { category: "single_doc", expected_document_ids: ["bw_a"], forbidden_document_ids: [], expected_sections: [], evidence: [] };
    const parse = (also: unknown) =>
      parseBrightwellQuestion("bw999", { ...raw, also_accepted_document_ids: also }, locked[0].principal).alsoAcceptedDocumentIds;
    expect(parse({ bw_a: ["bw_b"] })).toEqual({ bw_a: ["bw_b"] });
    expect(() => parse({ bw_c: ["bw_b"] })).toThrow(/bw_c, which isn't an expected document/);
    expect(() => parse(["bw_b"])).toThrow(/must map/);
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

  it("keeps the silent-loss questions apart from every other set, with each fact quoted from every accepted document or worked out from two quotes", () => {
    const others = [...locked, ...tuning, ...twoDocument, ...partial, ...whole].flatMap(({ questionId, query }) => [questionId, flat(query).toLowerCase()]);
    expect(silentLoss).toHaveLength(20);
    for (const question of silentLoss) {
      const id = question.questionId;
      expect(others, id).not.toContain(id);
      expect(others, id).not.toContain(flat(question.query).toLowerCase());
      const quoted = (documentId: string) =>
        question.evidence.filter((item) => item.documentId === documentId).map((item) => item.quote).join("\n");
      const facts = [...question.expectedFacts!];
      const workedOut = WORKED_OUT[id];
      if (workedOut) {
        expect(facts.pop(), id).toContain(workedOut.figure);
        workedOut.from.forEach((figure, at) => expect(statesFact(question.evidence[at].quote, [figure]), `${id}: ${figure}`).toBe(true));
        for (const documentId of question.expectedDocumentIds) {
          expect(statesFact(doc(documentId).text, [workedOut.figure]), `${id}: ${workedOut.figure} is stated`).toBe(false);
        }
      }
      expect(facts.length, id).toBeGreaterThan(0);
      for (const spellings of facts) {
        expect(question.expectedDocumentIds.some((documentId) => statesFact(quoted(documentId), spellings)), `${id}: ${spellings[0]}`).toBe(true);
      }
      for (const [expected, ...accepted] of acceptedDocuments(question)) {
        const own = facts.filter((spellings) => statesFact(quoted(expected), spellings));
        expect(own.length, `${id}: ${expected} states a fact`).toBeGreaterThan(0);
        for (const documentId of accepted) {
          expect(canRead(question.principal, doc(documentId)), `${id}: ${documentId} must be readable`).toBe(true);
          for (const spellings of own) expect(statesFact(quoted(documentId), spellings), `${id}: ${documentId}`).toBe(true);
        }
      }
    }
    expect(silentLoss.filter(({ questionId }) => WORKED_OUT[questionId]).map(({ questionId }) => questionId)).toEqual(Object.keys(WORKED_OUT).filter((id) => id.startsWith("bs")));
  });

  it("keeps the combined-eval questions apart from every other set, with each fact and section in the text Brain is seeded with", () => {
    const words = (query: string) => new Set(flat(query).toLowerCase().match(/[a-z0-9$€-]{3,}/g));
    const alike = (left: Set<string>, right: Set<string>) =>
      [...left].filter((word) => right.has(word)).length / new Set([...left, ...right]).size;
    const others = [...locked, ...tuning, ...twoDocument, ...partial, ...whole, ...silentLoss];
    const seed = new Map(brightwellSeedDocuments().map((document) => [document.documentId, document.body]));
    expect(combined).toHaveLength(16);
    for (const question of combined) {
      const id = question.questionId;
      // cq006 is b2047's question on purpose, asked by someone who may not read one of its documents.
      const near = others.filter((other) => alike(words(question.query), words(other.query)) >= 0.5).map((other) => other.questionId);
      expect(near, id).toEqual(id === "cq006" ? ["b2047"] : []);
      for (const spellings of question.expectedFacts ?? []) {
        if (WORKED_OUT[id]?.figure === spellings[0]) {
          for (const documentId of question.expectedDocumentIds) expect(statesFact(seed.get(documentId)!, spellings), id).toBe(false);
          WORKED_OUT[id].from.forEach((figure, at) => expect(statesFact(question.evidence[at].quote, [figure]), id).toBe(true));
          continue;
        }
        const quotes = question.evidence.map((item) => item.quote).join("\n");
        // A CSV row's quote has no column names, so only the seeded text, which has them, can state it.
        if (question.category !== "table") expect(statesFact(quotes, spellings), `${id}: ${spellings[0]} is quoted`).toBe(true);
        expect(question.expectedDocumentIds.some((documentId) => statesFact(seed.get(documentId)!, spellings)), `${id}: ${spellings[0]}`).toBe(true);
      }
      const sections = question.expectedDocumentIds.flatMap((documentId) =>
        chunkDocument({ documentId, content: seed.get(documentId)! }).map((chunk) => chunk.sectionHeading),
      );
      for (const section of question.expectedSections) expect(sections, id).toContain(section);
      for (const [, ...accepted] of acceptedDocuments(question)) {
        for (const documentId of accepted) expect(canRead(question.principal, doc(documentId)), `${id}: ${documentId}`).toBe(true);
      }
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
