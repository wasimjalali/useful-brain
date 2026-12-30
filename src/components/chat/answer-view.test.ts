import { describe, expect, it } from "vitest";

import { MISSING_PART_TEXT } from "@/lib/answer/contract";
import type { DocumentResponse } from "@/lib/contracts/library";
import type { GroundedAnswerResponse } from "@/lib/rag/grounded-answer";

import {
  citedPassages,
  documentIdForCitation,
  HIDDEN_SOURCE,
  displayNumbers,
  paragraphDisplayViews,
  labelNumber,
  paragraphViews,
  withTableHeader,
  retrievalModeOf,
  retrievedPassages,
  sourceRefs,
} from "./answer-view";
import { highlightRanges } from "./highlight-ranges";
import { readerFromDocument, readersPhrase } from "./reader-view";
import { applyEvidenceUrl, parseEvidenceUrl } from "./evidence-url";

function result(rank: number, label: string, extra: Record<string, unknown> = {}) {
  return {
    rank,
    score: 0.9 - rank / 100,
    chunkId: `chunk_${rank}`,
    source: `doc_${rank}.md`,
    section: `Section ${rank}`,
    text: `Text of passage ${rank}.`,
    tokenEstimate: 5,
    citationLabel: label,
    documentId: `doc_${rank}`,
    ...extra,
  };
}

function answer(overrides: Partial<GroundedAnswerResponse> = {}): GroundedAnswerResponse {
  return {
    question: "q",
    answer: "a",
    answerModel: "m",
    structuredAnswer: {
      answerType: "grounded",
      paragraphs: [
        { text: "Sixteen weeks [1]. After six months [2].", citations: ["[1]", "[2]"] },
        { text: "I've prepared the ticket.", citations: [], kind: "action_note" } as never,
      ],
    },
    retrieval: {
      embeddingModel: "e",
      embeddingDimensions: 1,
      results: [
        result(1, "[1]", { documentTitle: "Parental Leave Policy", rerankScore: 0.99, keywordScore: 0.8, vectorScore: 0.7 }),
        result(2, "[2]"),
        result(3, "[3]"),
      ],
    },
    corpusGenerationId: "g-1",
    ...overrides,
  };
}

describe("labelNumber", () => {
  it("parses only well-formed bracketed numbers", () => {
    expect(labelNumber("[3]")).toBe(3);
    expect(labelNumber("3")).toBeNull();
    expect(labelNumber("[x]")).toBeNull();
    expect(labelNumber("")).toBeNull();
  });
});

describe("paragraphViews", () => {
  it("maps citation labels to numbers and keeps the action note plain", () => {
    const views = paragraphViews(answer());
    expect(views[0]).toEqual({ text: "Sixteen weeks [1]. After six months [2].", citations: [1, 2] });
    expect(views[1]).toEqual({ text: "I've prepared the ticket.", citations: [] });
  });

  it("shows the missing part as a plain line that cites nothing", () => {
    const partial = answer({
      structuredAnswer: {
        answerType: "grounded",
        paragraphs: [
          { text: "Sixteen weeks.", citations: ["[1]"] },
          { text: MISSING_PART_TEXT, citations: [], kind: "missing_part" },
        ],
      },
    });
    expect(paragraphViews(partial)[1]).toEqual({ text: MISSING_PART_TEXT, citations: [] });
    expect(sourceRefs(partial).map(({ n }) => n)).toEqual([1]);
  });

  it("shows the host's sum with its citations, but marks nothing in their passages for it", () => {
    const sum = { text: "Worked out from the figures above: 10 weeks + 6 weeks = 16 weeks.", citations: ["[1]", "[2]"], kind: "worked_out" as const };
    const summed = answer({
      structuredAnswer: {
        answerType: "grounded",
        paragraphs: [{ text: "Ten weeks.", citations: ["[1]"] }, { text: "A further 6 weeks.", citations: ["[2]"] }, sum],
      },
    });
    expect(paragraphViews(summed)[2]).toEqual({ text: sum.text, citations: [1, 2] });
    expect(citedPassages(summed).map(({ citing }) => citing)).toEqual([["Ten weeks."], ["A further 6 weeks."]]);
  });

  it("drops a citation that is not in the evidence snapshot", () => {
    const views = paragraphViews(
      answer({
        structuredAnswer: {
          answerType: "grounded",
          paragraphs: [{ text: "Claim [9].", citations: ["[9]", "[1]", "[1]"] }],
        },
      }),
    );
    expect(views[0].citations).toEqual([1]);
  });
});

describe("sourceRefs and passages", () => {
  it("lists only cited sources, never the action note, using the catalog title", () => {
    expect(sourceRefs(answer())).toEqual([
      { n: 1, display: 1, document: "Parental Leave Policy", documentId: "doc_1", section: "Section 1" },
      { n: 2, display: 2, document: "doc_2.md", documentId: "doc_2", section: "Section 2" },
    ]);
  });

  it("builds cited passages with no scores or generation: those are the admin's retrieval details", () => {
    const passages = citedPassages(answer());
    expect(passages).toHaveLength(2);
    expect(passages[0]).toMatchObject({ n: 1, chunkId: "chunk_1" });
    expect(Object.keys(passages[0]).some((key) => /score|generation/i.test(key))).toBe(false);
  });

  it("carries a cited document's dates, and none when Brain sent none", () => {
    const dated = answer();
    Object.assign(dated.retrieval.results[0], { effectiveDate: "2024-05-01", reviewBy: "2025-05-01" });
    expect(citedPassages(dated).map((passage) => [passage.effective, passage.reviewOverdue])).toEqual([
      ["Effective 1 May 2024", true],
      [null, false],
    ]);
  });

  it("marks cited rows in the retrieved list and hides scores from members", () => {
    const rows = retrievedPassages(answer(), { isAdmin: false });
    expect(rows.map((row) => [row.rank, row.cited])).toEqual([
      [1, true],
      [2, true],
      [3, false],
    ]);
    expect(rows[0].rerankScore).toBeUndefined();
    expect(rows.every((row) => "documentId" in row)).toBe(true);
    expect(retrievedPassages(answer(), { isAdmin: true })[0].rerankScore).toBe(0.99);
  });

  it("returns nothing for an answer without evidence", () => {
    const empty = answer({
      structuredAnswer: { answerType: "insufficient_evidence", paragraphs: [] },
      retrieval: { embeddingModel: "e", embeddingDimensions: 1, results: [] },
    });
    expect(sourceRefs(empty)).toEqual([]);
    expect(citedPassages(empty)).toEqual([]);
  });
});

describe("highlightRanges", () => {
  it("marks the table row an answer used, never the header", () => {
    const passage = "| Office | Leave days |\n|---|---|\n| Dublin | 24 |\n| Denver | 18 |";
    const ranges = highlightRanges(passage, ["| Office | Leave days |\n|---|---|\n| Denver | 18 |[1]"]);
    expect(ranges.map((range) => passage.slice(range.start, range.end))).toEqual(["| Denver | 18 |"]);
  });

  it("marks only its own table's rows when a PDF wrote two tables as bare lines", () => {
    const passage =
      "Hotels are capped.\nLocation Nightly cap\nUnited States $260\n\nMeals have a daily amount.\nLocation Daily per-diem\nUnited States $70\nThe per-diem covers a full travel day.";
    const marked = (...paragraphs: string[]) =>
      highlightRanges(passage, paragraphs).map((range) => passage.slice(range.start, range.end));
    expect(marked("Location Nightly cap\nUnited States $260[1]")).toEqual(["United States $260"]);
    expect(marked("Location Nightly cap\nUnited States $260[1]", "The per-diem covers a full travel day.[1]")).toEqual([
      "United States $260",
      "The per-diem covers a full travel day.",
    ]);
  });

  const chunk = "Eligible employees receive sixteen weeks of fully paid leave. Office hours are nine to five.";

  it("marks the sentence the answer relied on", () => {
    const ranges = highlightRanges(chunk, ["You get sixteen weeks of fully paid parental leave per child [1]."]);
    expect(ranges).toHaveLength(1);
    expect(chunk.slice(ranges[0].start, ranges[0].end)).toBe(
      "Eligible employees receive sixteen weeks of fully paid leave.",
    );
  });

  it("marks nothing when no sentence overlaps", () => {
    expect(highlightRanges(chunk, ["Completely different subject entirely."])).toEqual([]);
  });

  it("marks nothing for empty input", () => {
    expect(highlightRanges("", ["x"])).toEqual([]);
    expect(highlightRanges(chunk, [])).toEqual([]);
  });
});

describe("readersPhrase", () => {
  it("names who can read in plain words", () => {
    expect(readersPhrase({ kind: "departments", names: ["HR"] })).toBe("HR");
    expect(readersPhrase({ kind: "departments", names: ["HR", "Finance"] })).toBe("HR and Finance");
    expect(readersPhrase({ kind: "roles", names: ["Managers", "Directors", "HR managers"] })).toBe(
      "Managers, Directors and HR managers",
    );
    expect(readersPhrase({ kind: "everyone", names: [] })).toBe("everyone");
    expect(readersPhrase({ kind: "private", names: [] })).toBe("its owner");
  });
});

describe("readerFromDocument", () => {
  const doc: DocumentResponse = {
    id: "bw_hr_parental_leave_policy",
    title: "Parental Leave Policy",
    version: "2.0",
    effectiveDate: "2026-02-01",
    reviewBy: null,
    ownerDepartment: "HR",
    fileName: "parental-leave-policy.md",
    readers: { kind: "everyone", names: [] },
    hasOriginal: false,
    sections: [
      { heading: "Paid Leave", text: "Intro line.\n\nSixteen weeks of paid leave. Second sentence." },
      { heading: "Eligibility", text: "After six months." },
    ],
    spans: [
      { section: 0, start: 13, end: 41, citation: "[1]", active: true },
      { section: 1, start: 0, end: 17, citation: "[2]", active: false },
    ],
  };

  it("formats metadata and finds the active citation", () => {
    const { view, activeN } = readerFromDocument(doc);
    expect(view).toMatchObject({
      title: "Parental Leave Policy",
      version: "2.0",
      effective: "1 Feb 2026",
      owner: "HR",
      fileName: "parental-leave-policy.md",
      readableBy: { label: "Everyone", everyone: true },
    });
    expect(activeN).toBe(1);
  });

  it("links the original only when one is stored", () => {
    expect(readerFromDocument(doc).view.originalHref).toBeUndefined();
    expect(readerFromDocument({ ...doc, hasOriginal: true }).view.originalHref).toBe(
      "/api/documents/bw_hr_parental_leave_policy/original",
    );
  });

  it("shows the cited version's effective date beside the live one, and judges the review by the live version", () => {
    const cited = { ...doc, reviewBy: "9999-01-01", citedDates: { effectiveDate: "2024-05-01", reviewBy: "2025-05-01" } };
    expect(readerFromDocument(cited).view).toMatchObject({
      effective: "1 May 2024 when answered",
      effectiveNow: "1 Feb 2026",
      reviewOverdue: false,
    });
    const same = readerFromDocument({ ...doc, reviewBy: "2025-05-01", citedDates: { effectiveDate: "2026-02-01", reviewBy: null } });
    expect(same.view).toMatchObject({ effective: "1 Feb 2026", reviewOverdue: true });
    expect(same.view.effectiveNow).toBeUndefined();
  });

  it("keeps each section's text whole and marks its spans in place", () => {
    const { view } = readerFromDocument(doc);
    expect(view.sections[0]).toEqual({
      heading: "Paid Leave",
      text: "Intro line.\n\nSixteen weeks of paid leave. Second sentence.",
      marks: [{ start: 13, end: 41, citation: 1 }],
    });
    const { text, marks } = view.sections[0];
    expect(text.slice(marks[0].start, marks[0].end)).toBe("Sixteen weeks of paid leave.");
    expect(view.sections[1].marks).toEqual([{ start: 0, end: 17, citation: 2 }]);
  });

  it("shows the whole body when there are no spans and tolerates missing metadata", () => {
    const { view, activeN } = readerFromDocument({
      ...doc,
      version: null,
      effectiveDate: null,
      reviewBy: null,
      ownerDepartment: null,
      readers: { kind: "departments", names: ["HR", "Finance"] },
      spans: undefined,
    });
    expect(activeN).toBeNull();
    expect(view.version).toBe("Not set");
    expect(view.effective).toBe("Not set");
    expect(view.owner).toBe("Not set");
    expect(view.readableBy).toEqual({ label: "HR, Finance", everyone: false });
    expect(view.sections[0].text).toBe("Intro line.\n\nSixteen weeks of paid leave. Second sentence.");
    expect(view.sections[0].marks).toEqual([]);
  });

  it("clamps a span that runs past the section text", () => {
    const { view } = readerFromDocument({
      ...doc,
      sections: [{ heading: "H", text: "Short." }],
      spans: [{ section: 0, start: 2, end: 999, citation: "[1]", active: true }],
    });
    expect(view.sections[0].marks).toEqual([{ start: 2, end: 6, citation: 1 }]);
  });
});

describe("evidence url state", () => {
  it("reads evidence, doc and citation", () => {
    expect(parseEvidenceUrl(new URLSearchParams("evidence=retrieved&doc=bw_x&c=2"))).toEqual({
      evidence: true,
      doc: "bw_x",
      c: 2,
      section: null,
      m: null,
    });
    expect(parseEvidenceUrl(new URLSearchParams("doc=bw_x&section=%20Leave%20Entitlement%20"))).toMatchObject({
      doc: "bw_x",
      section: "Leave Entitlement",
    });
    expect(parseEvidenceUrl(new URLSearchParams(`doc=bw_x&section=${"x".repeat(201)}`))).toMatchObject({ section: null });
  });

  it("rejects unknown tabs and bad citation numbers", () => {
    expect(parseEvidenceUrl(new URLSearchParams("evidence=bogus&c=0"))).toEqual({
      evidence: false,
      doc: null,
      c: null,
      section: null,
      m: null,
    });
    expect(parseEvidenceUrl(new URLSearchParams("c=abc"))).toMatchObject({ c: null });
  });

  it("writes our keys and keeps every other param", () => {
    expect(applyEvidenceUrl("?settings=1", { evidence: true, doc: "bw_x", c: 1 })).toBe(
      "settings=1&evidence=cited&doc=bw_x&c=1",
    );
    expect(applyEvidenceUrl("", { evidence: true, doc: "bw_x", c: 1, m: "msg-9" })).toBe("evidence=cited&doc=bw_x&c=1&m=msg-9");
    expect(applyEvidenceUrl("?settings=1&evidence=cited&doc=a&c=2&section=x", { evidence: false, doc: null, c: null })).toBe(
      "settings=1",
    );
    expect(applyEvidenceUrl("", { evidence: true, doc: "bw_x", c: null, section: "Leave Entitlement" })).toBe(
      "evidence=cited&doc=bw_x&section=Leave+Entitlement",
    );
  });
});

describe("display numbers", () => {
  const sparse = answer({
    structuredAnswer: {
      answerType: "grounded",
      paragraphs: [{ text: "Late rank first [3]. Then [1].", citations: ["[1]", "[3]"] }],
    },
  });

  it("numbers cited sources 1, 2 in order of first citation and keeps retrieval ranks", () => {
    expect([...displayNumbers(sparse)]).toEqual([
      [3, 1],
      [1, 2],
    ]);
    expect(paragraphDisplayViews(sparse)[0].display).toEqual({ 3: 1, 1: 2 });
    expect(sourceRefs(sparse).map((s) => [s.n, s.display])).toEqual([
      [3, 1],
      [1, 2],
    ]);
    expect(citedPassages(sparse).map((p) => [p.n, p.display])).toEqual([
      [3, 1],
      [1, 2],
    ]);
    expect(retrievedPassages(sparse, { isAdmin: false }).map((r) => r.rank)).toEqual([1, 2, 3]);
  });

  it("gives the reader's span chip the same display number", () => {
    const { view } = readerFromDocument(
      {
        id: "d",
        title: "T",
        version: null,
        effectiveDate: null,
        reviewBy: null,
        ownerDepartment: "hr",
        readers: { kind: "everyone", names: [] },
        sections: [{ heading: "H", text: "Alpha beta." }],
        spans: [{ section: 0, start: 0, end: 5, citation: "[3]", active: true }],
      } as never,
      displayNumbers(sparse),
    );
    expect(view.sections[0].marks[0]).toMatchObject({ citation: 3, display: 1 });
    expect(view.owner).toBe("HR");
  });
});

describe("withTableHeader", () => {
  const passage = ["Prices for 2027.", "", "| Plan | Seats | CAD |", "|---|---:|---:|", "| Basic | 10 | 1,632 |", "| Premium | 25 | 3,264 |"].join("\n");

  it("puts the cited table's header above a copied row", () => {
    expect(withTableHeader("| Premium | 25 | 3,264 | [1]", [passage])).toBe(
      "| Plan | Seats | CAD |\n|---|---:|---:|\n| Premium | 25 | 3,264 | [1]",
    );
  });

  it("leaves prose, a whole table and a row no passage holds as they are", () => {
    expect(withTableHeader("Premium costs 3,264 CAD [1].", [passage])).toBe("Premium costs 3,264 CAD [1].");
    const whole = "| A | B |\n|---|---|\n| 1 | 2 |";
    expect(withTableHeader(whole, [passage])).toBe(whole);
    expect(withTableHeader("| Enterprise | 99 | 9 |", [passage])).toBe("| Enterprise | 99 | 9 |");
    // The header row itself is not a body row: nothing to add.
    expect(withTableHeader("| Plan | Seats | CAD |", [passage])).toBe("| Plan | Seats | CAD |");
  });
});

describe("retrievalModeOf", () => {
  it("reads the answer's own search: hybrid only when a passage has a vector score", () => {
    const base = answer();
    const withVector = { ...base, retrieval: { ...base.retrieval, results: base.retrieval.results.map((r) => ({ ...r, vectorScore: 0.7 })) } };
    const keywordOnly = { ...base, retrieval: { ...base.retrieval, results: base.retrieval.results.map((r) => ({ ...r, vectorScore: null })) } };
    expect(retrievalModeOf(withVector)).toBe("hybrid");
    expect(retrievalModeOf(keywordOnly)).toBe("keyword");
  });
});

describe("a source the person can't read any more", () => {
  const hidden = (rank: number) =>
    result(rank, `[${rank}]`, { hidden: "lost", source: "", section: "", text: "", chunkId: `[${rank}]`, documentId: null, documentTitle: null });
  const lost = answer({ retrieval: { ...answer().retrieval, results: [hidden(1), result(2, "[2]"), result(3, "[3]")] } });

  it("leaves every number where it was", () => {
    expect(displayNumbers(lost)).toEqual(displayNumbers(answer()));
    expect(paragraphDisplayViews(lost).map(({ text, citations }) => ({ text, citations }))).toEqual(
      paragraphDisplayViews(answer()).map(({ text, citations }) => ({ text, citations })),
    );
    expect(paragraphDisplayViews(lost)[0].hidden).toEqual({ 1: HIDDEN_SOURCE.lost });
    expect(paragraphDisplayViews(answer())[0]).not.toHaveProperty("hidden");
  });

  it("says so in its document's place and opens nothing", () => {
    expect(sourceRefs(lost)).toEqual([
      { n: 1, display: 1, document: HIDDEN_SOURCE.lost, section: "", hidden: true },
      { n: 2, display: 2, document: "doc_2.md", documentId: "doc_2", section: "Section 2" },
    ]);
    expect(citedPassages(lost)[0]).toMatchObject({ n: 1, document: HIDDEN_SOURCE.lost, section: "", text: "", effective: null, reviewOverdue: false, hidden: true });
    expect(retrievedPassages(lost, { isAdmin: true }).map(({ rank }) => rank)).toEqual([2, 3]);
    expect(documentIdForCitation(lost, 1)).toBeNull();
  });

  it("shows its table rows under an empty header, unless another cited passage has them", () => {
    const rows = "| Ops \\| IT | 5 | [1]\n| Sales | 7 | [1]";
    const table = (text: string, citations: string[], passage = "Other words.") =>
      paragraphDisplayViews(
        answer({
          structuredAnswer: { answerType: "grounded", paragraphs: [{ text, citations }] },
          retrieval: { ...answer().retrieval, results: [hidden(1), result(2, "[2]", { text: passage })] },
        }),
      )[0].text;
    expect(table(rows, ["[1]"])).toBe(`|  |  |\n| --- | --- |\n${rows}`);
    expect(table(rows, ["[2]"])).toBe(rows);
    expect(table("| Ops | 5 | [2]", ["[1]", "[2]"], "| Ops | 5 |")).toBe("| Ops | 5 | [2]");
    expect(table("| Ops | 5 | [2]", ["[1]", "[2]"], "| Team | Open |\n|---|---|\n| Ops | 5 |")).toBe("| Team | Open |\n|---|---|\n| Ops | 5 | [2]");
    expect(table("Ops has 5 [1].", ["[1]"])).toBe("Ops has 5 [1].");
  });
});
