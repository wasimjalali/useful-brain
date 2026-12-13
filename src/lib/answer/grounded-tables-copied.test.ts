import { describe, expect, it } from "vitest";

import { appendSearchHit, createLedger, markersValidForLedger } from "../agent/host-grounding";
import { addCitationLabels, answerFromEvidence, asMarkdownTable, structuredAnswerToText } from "./contract";
import { structuredAnswerFromGroundedProse } from "./prose-to-structured";

// Staging live QA after #202 (2026-12-13): told to cite each copied row in its own paragraph, the model copied table
// rows without their header, one small table per row, or the raw lines of an OCR'd table. Each draft grounded, and
// each showed as pipe text or as a stack of one-row tables.
const LEAVE = [
  "Annual leave depends on the office.",
  "",
  "| Office | Annual leave days |",
  "|---|---|",
  "| Denver, Colorado (USD) | 18 |",
  "| Dublin, Ireland (EUR) | 24 |",
  "| Toronto, Canada (CAD) | 20 |",
].join("\n");
// An OCR'd calendar chunked in two: the second chunk opens with the tail of a row the boundary cut.
const CLOSURES_HEAD = [
  "2027 Office Closure Calendar",
  "Date | Day | Occasion | Denver | Dublin | Toronto",
  "2027-01-01 | Fri | New Year's Day | Closed | Closed | Closed",
  "2027-03-17 | Wed | St. Patrick's Day | Open | Closed | Open",
  "2027-08-02 | Mon | August Bank Holiday",
].join("\n");
const CLOSURES_TAIL = [
  "/ Civic Holiday | Open | Closed | Closed",
  "2027-10-25 | Mon | October Bank Holiday | Open | Closed | Open",
  "2027-12-27 | Mon | Year-end shutdown | Closed | Closed | Closed",
].join("\n");

const evidence = addCitationLabels([
  { rank: 1, score: 1, chunkId: "leave__body__000", documentId: "leave", source: "leave.md", section: "Annual leave", text: LEAVE, tokenEstimate: 60 },
  { rank: 2, score: 1, chunkId: "closures__body__000--g-1", documentId: "closures", source: "closures.png", section: "", text: CLOSURES_HEAD, tokenEstimate: 60 },
  { rank: 3, score: 1, chunkId: "closures__body__001--g-1", documentId: "closures", source: "closures.png", section: "", text: CLOSURES_TAIL, tokenEstimate: 60 },
]);

function ledger() {
  const turn = createLedger();
  for (const item of evidence) {
    appendSearchHit(turn, { chunkId: item.chunkId, documentId: item.documentId ?? "", version: null, section: item.section, text: item.text });
  }
  return turn;
}

/** The answer as it is stored: grounded, structured, then validated again against the evidence. */
function stored(draft: string) {
  expect(markersValidForLedger(draft, ledger())).toBe(true);
  return answerFromEvidence(JSON.stringify(structuredAnswerFromGroundedProse(draft, evidence)), evidence);
}

describe("table rows copied without a whole table", () => {
  it("puts copied rows under their table's header", () => {
    const answer = stored("| Denver, Colorado (USD) | 18 |\n| Dublin, Ireland (EUR) | 24 |\n| Toronto, Canada (CAD) | 20 | [1]");
    expect(answer.paragraphs).toEqual([
      {
        text: [
          "| Office | Annual leave days |",
          "| --- | --- |",
          "| Denver, Colorado (USD) | 18 |",
          "| Dublin, Ireland (EUR) | 24 |",
          "| Toronto, Canada (CAD) | 20 |",
        ].join("\n"),
        citations: ["[1]"],
      },
    ]);
  });

  it("joins one-row tables under the same header into one table", () => {
    const row = (date: string, occasion: string) => `| Date | Occasion |\n| --- | --- |\n| ${date} | ${occasion} |\n[2]`;
    const draft = [row("2027-01-01", "New Year's Day"), row("2027-03-17", "St. Patrick's Day"), row("2027-01-01", "New Year's Day")].join("\n\n");
    const answer = stored(draft);
    expect(answer.paragraphs).toEqual([
      {
        text: "| Date | Occasion |\n| --- | --- |\n| 2027-01-01 | New Year's Day |\n| 2027-03-17 | St. Patrick's Day |",
        citations: ["[2]"],
      },
    ]);
    expect(structuredAnswerToText(answer)).toBe(`${answer.paragraphs[0].text}\n\n[2]`);
  });

  it("rebuilds an OCR'd table copied across the chunk boundary as one table", () => {
    const draft = [
      "Date | Day | Occasion | Denver | Dublin | Toronto\n2027-01-01 | Fri | New Year's Day | Closed | Closed | Closed [2]",
      "/ Civic Holiday | Open | Closed | Closed\n2027-10-25 | Mon | October Bank Holiday | Open | Closed | Open [3]",
    ].join("\n\n");
    expect(stored(draft).paragraphs).toEqual([
      {
        text: [
          "| Date | Day | Occasion | Denver | Dublin | Toronto |",
          "| --- | --- | --- | --- | --- | --- |",
          "| 2027-01-01 | Fri | New Year's Day | Closed | Closed | Closed |",
          "| 2027-10-25 | Mon | October Bank Holiday | Open | Closed | Open |",
        ].join("\n"),
        citations: ["[2]", "[3]"],
      },
    ]);
  });

  it("leaves lines that are not whole rows of one cited table as they were grounded", () => {
    // Rows of two different tables, a row cut short in the middle, and the header alone.
    const mixed = "| Dublin, Ireland (EUR) | 24 |\n2027-03-17 | Wed | St. Patrick's Day | Open | Closed | Open";
    expect(asMarkdownTable(mixed, [LEAVE, CLOSURES_HEAD])).toBeNull();
    expect(asMarkdownTable("2027-01-01 | Fri | New Year's Day | Closed | Closed | Closed\n2027-08-02 | Mon | August Bank Holiday", [CLOSURES_HEAD])).toBeNull();
    expect(asMarkdownTable("| Office | Annual leave days |", [LEAVE])).toBeNull();
    // A row no cited passage holds, and a whole table, are not this function's to change.
    expect(asMarkdownTable("| Denver, Colorado (USD) | 81 |", [LEAVE])).toBeNull();
    expect(asMarkdownTable("| Office | Annual leave days |\n|---|---|\n| Denver, Colorado (USD) | 18 |", [LEAVE])).toBeNull();
    // The tail chunk lends no header without the chunk before it.
    expect(asMarkdownTable("2027-10-25 | Mon | October Bank Holiday | Open | Closed | Open", [CLOSURES_TAIL])).toBeNull();
  });

  it("keeps apart one-row tables whose joined rows no cited passage supports", () => {
    const leave = "| Office | Annual leave days |\n| --- | --- |\n| Dublin, Ireland (EUR) | 24 |";
    const other = "| Office | Annual leave days |\n| --- | --- |\n| Lisbon, Portugal (EUR) | 22 |";
    const withLisbon = addCitationLabels([
      evidence[0],
      { ...evidence[0], rank: 2, chunkId: "leave2__body__000", documentId: "leave2", text: other },
    ]);
    const answer = answerFromEvidence(JSON.stringify(structuredAnswerFromGroundedProse(`${leave}\n[1]\n\n${other}\n[2]`, withLisbon)), withLisbon);
    expect(answer.paragraphs.map((paragraph) => paragraph.citations)).toEqual([["[1]"], ["[2]"]]);
  });
});
