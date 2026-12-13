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
  it("reads a table's body rows as claims, and its header and delimiter as none", () => {
    expect(paragraphClaims(`Leave by office:\n${ANSWER_TABLE.replaceAll("[1]", "")}`)).toEqual([
      { kind: "sentence", text: "leave by office" },
      { kind: "row", cells: ["dublin ireland eur", "24"] },
      { kind: "row", cells: ["denver colorado usd", "18"] },
    ]);
  });

  it("supports a table whose rows each match one source row, in any order, with columns dropped or renamed", () => {
    expect(textSupportedByPassages(ANSWER_TABLE.replaceAll("[1]", ""), [LEAVE])).toBe(true);
    const closures = "| Date | Holiday |\n|---|---|\n| 2027-03-17 | St. Patrick's Day |";
    expect(textSupportedByPassages(closures, [CLOSURES])).toBe(true);
  });

  it("refuses a row that pairs a label with another row's value, a one-cell row and a number only the header holds", () => {
    expect(textSupportedByPassages("| Office | Days |\n|---|---|\n| Dublin, Ireland (EUR) | 18 |", [LEAVE])).toBe(false);
    expect(textSupportedByPassages("| Office |\n|---|\n| Dublin, Ireland (EUR) |", [LEAVE])).toBe(false);
    expect(textSupportedByPassages("| Office | Days in 2031 |\n|---|---|\n| Dublin, Ireland (EUR) | 24 |", [LEAVE])).toBe(
      false,
    );
    expect(textSupportedByPassages("| Date | Holiday |\n|---|---|\n| 2027-03-26 | St. Patrick's Day |", [CLOSURES])).toBe(
      false,
    );
  });

  it("still holds prose beside a table to the verbatim rule", () => {
    expect(textSupportedByPassages(`Annual leave depends on the office.\n${ANSWER_TABLE.replaceAll("[1]", "")}`, [LEAVE])).toBe(
      true,
    );
    expect(textSupportedByPassages(`Everyone gets more leave than before.\n${ANSWER_TABLE.replaceAll("[1]", "")}`, [LEAVE])).toBe(
      false,
    );
  });

  it("keeps a cited table as one paragraph with its header, delimiter and rows on their own lines", () => {
    const prose = `Annual leave depends on the office.[1]\n\n${ANSWER_TABLE}`;
    const structured = answerFromEvidence(JSON.stringify(structuredAnswerFromGroundedProse(prose, evidence)), evidence);
    expect(structured).toEqual({
      answerType: "grounded",
      paragraphs: [
        { text: "Annual leave depends on the office.", citations: ["[1]"] },
        {
          text: [
            "| Office | Days | Source |",
            "|:---|---:|---|",
            "| Dublin, Ireland (EUR) | 24 | |",
            "| Denver, Colorado (USD) | 18 | |",
          ].join("\n"),
          citations: ["[1]"],
        },
      ],
    });
    // The label goes under the table, apart, so it never reads as one more row.
    expect(structuredAnswerToText(structured).endsWith("| Denver, Colorado (USD) | 18 | |\n\n[1]")).toBe(true);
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
