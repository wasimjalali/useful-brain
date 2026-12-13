import { describe, expect, it } from "vitest";

import {
  appendSearchHit,
  completeProseCitations,
  createLedger,
  markersValidForLedger,
} from "../agent/host-grounding";
import {
  addCitationLabels,
  answerFromEvidence,
  paragraphClaims,
  structuredAnswerToText,
  textSupportedByPassages,
} from "./contract";
import { structuredAnswerFromGroundedProse } from "./prose-to-structured";

// #198: a Markdown table in an answer was split into one paragraph per row, losing its header and delimiter.
const LEAVE = [
  "Annual leave depends on the office.",
  "",
  "| Office | Annual leave days |",
  "|---|---|",
  "| Denver, Colorado (USD) | 18 |",
  "| Dublin, Ireland (EUR) | 24 |",
  "| Toronto, Canada (CAD) | 20 |",
].join("\n");

// An OCR'd image: pipe-separated lines, no leading pipe, no delimiter row.
const CLOSURES = [
  "2027 Office Closure Calendar",
  "Date | Day | Occasion | Denver | Dublin | Toronto",
  "2027-03-17 | Wed | St. Patrick's Day | Open | Closed | Open",
  "2027-03-26 | Fri | Good Friday | Open | Open | Closed",
].join("\n");

const evidence = addCitationLabels([
  { rank: 1, score: 1, chunkId: "leave", source: "leave.md", section: "Annual leave", text: LEAVE, tokenEstimate: 60 },
  { rank: 2, score: 1, chunkId: "closures", source: "closures.png", section: "", text: CLOSURES, tokenEstimate: 60 },
]);

const ANSWER_TABLE = [
  "| Office | Days | Source |",
  "|:---|---:|---|",
  "| Dublin, Ireland (EUR) | 24 | [1] |",
  "| Denver, Colorado (USD) | 18 | [1] |",
].join("\n");

describe("Markdown tables in grounding", () => {
  it("reads a table as one claim: its header and its rows, cell by cell", () => {
    expect(paragraphClaims(`Leave by office:\n${ANSWER_TABLE}`)).toEqual([
      { kind: "sentence", text: "leave by office" },
      {
        kind: "table",
        header: ["office", "days", "source"],
        rows: [
          ["dublin, ireland (eur)", "24", ""],
          ["denver, colorado (usd)", "18", ""],
        ],
      },
    ]);
  });

  it("supports a table read from one source table, rows in any order, columns dropped, reordered or named by part of their header", () => {
    expect(textSupportedByPassages(ANSWER_TABLE, [LEAVE])).toBe(true);
    const closures = "| Occasion | Dublin | Date |\n|-|-|-|\n| St. Patrick's Day | Closed | 2027-03-17 |\n| Good Friday | Open | 2027-03-26 |";
    expect(textSupportedByPassages(closures, [CLOSURES])).toBe(true);
  });

  // Each of these passed the first version of #202 (Opus and Sonnet review).
  it.each([
    ["a value from another row", "| Office | Days |\n|---|---|\n| Dublin, Ireland (EUR) | 18 |", LEAVE],
    ["one column", "| Office |\n|---|\n| Dublin, Ireland (EUR) |", LEAVE],
    ["a header the source doesn't have", "| Office | Parental leave days |\n|---|---|\n| Dublin, Ireland (EUR) | 24 |", LEAVE],
    ["a renamed header", "| Date | Holiday |\n|---|---|\n| 2027-03-17 | St. Patrick's Day |", CLOSURES],
    ["prose as a header", "| Dublin has unlimited sick leave | Days |\n|---|---|\n| Dublin, Ireland (EUR) | 24 |", LEAVE],
    ["a header with no rows", "| All Dublin staff will be laid off this spring | Days |\n|---|---|", LEAVE],
    ["values under the wrong office", "| Date | Dublin | Denver |\n|---|---|---|\n| 2027-03-17 | Open | Closed |", CLOSURES],
    ["one value in two columns", "| Date | Denver | Toronto |\n|---|---|---|\n| 2027-03-17 | Closed | Closed |", CLOSURES],
    ["a signed number", "| Office | Days |\n|---|---|\n| Dublin, Ireland (EUR) | -24 |", LEAVE],
    ["a percentage", "| Office | Days |\n|---|---|\n| Dublin, Ireland (EUR) | 24% |", LEAVE],
    ["a symbol in an extra column", "| Office | Days | Approved |\n|---|---|---|\n| Dublin, Ireland (EUR) | 24 | ✅ |", LEAVE],
    ["a row with an extra cell", "| Office | Days |\n|---|---|\n| Dublin, Ireland (EUR) | 24 | 30 |", LEAVE],
  ])("refuses %s", (_, table, passage) => {
    expect(textSupportedByPassages(table, [passage])).toBe(false);
  });

  it("reads a header whose delimiter doesn't match it as prose, held to the verbatim rule", () => {
    expect(textSupportedByPassages("| Dublin staff will all be laid off | x |\n|---|\n| Dublin, Ireland (EUR) | 24 |", [LEAVE])).toBe(
      false,
    );
  });

  it("still holds prose beside a table to the verbatim rule", () => {
    expect(textSupportedByPassages(`Annual leave depends on the office.\n${ANSWER_TABLE}`, [LEAVE])).toBe(true);
    expect(textSupportedByPassages(`Everyone gets more leave than before.\n${ANSWER_TABLE}`, [LEAVE])).toBe(false);
  });

  it("keeps a cited table as one paragraph on its own lines, without its citation column", () => {
    const prose = `Annual leave depends on the office.[1]\n\n${ANSWER_TABLE}`;
    const structured = answerFromEvidence(JSON.stringify(structuredAnswerFromGroundedProse(prose, evidence)), evidence);
    expect(structured).toEqual({
      answerType: "grounded",
      paragraphs: [
        { text: "Annual leave depends on the office.", citations: ["[1]"] },
        {
          text: [
            "| Office | Days |",
            "| :--- | ---: |",
            "| Dublin, Ireland (EUR) | 24 |",
            "| Denver, Colorado (USD) | 18 |",
          ].join("\n"),
          citations: ["[1]"],
        },
      ],
    });
    // The label goes under the table, apart, so it never reads as one more row.
    expect(structuredAnswerToText(structured).endsWith("| Denver, Colorado (USD) | 18 |\n\n[1]")).toBe(true);
  });

  it("validates a cited table against the turn's ledger and cites an uncited one from its rows", () => {
    const ledger = createLedger();
    appendSearchHit(ledger, { chunkId: "leave", documentId: "leave", version: null, section: "Annual leave", text: LEAVE });
    appendSearchHit(ledger, { chunkId: "closures", documentId: "closures", version: null, section: "", text: CLOSURES });
    expect(markersValidForLedger(ANSWER_TABLE, ledger)).toBe(true);
    const uncited = ANSWER_TABLE.replaceAll("[1]", "");
    expect(markersValidForLedger(uncited, ledger)).toBe(false);
    const completed = completeProseCitations(uncited, ledger);
    expect(completed).toBe(`${uncited}[1]`);
    expect(markersValidForLedger(completed, ledger)).toBe(true);
  });
});
