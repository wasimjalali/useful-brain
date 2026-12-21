import { describe, expect, it } from "vitest";

import {
  appendSearchHit,
  completeProseCitations,
  createLedger,
  markersValidForLedger,
  salvageVerbatimQuotes,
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
  "| Office | Annual leave days | Source |",
  "|:---|---:|---|",
  "| Dublin, Ireland (EUR) | 24 | [1] |",
  "| Denver, Colorado (USD) | 18 | [1] |",
].join("\n");

// The closure calendar as chunking split it: the second chunk opens mid-row and has no header.
const CLOSURES_HEAD = [
  "2027 Office Closure Calendar",
  "Date | Day | Occasion | Denver | Dublin | Toronto",
  "2027-01-01 | Fri | New Year's Day | Closed | Closed | Closed",
  "2027-08-02 | Mon | August Bank Holiday",
].join("\n");
const CLOSURES_TAIL = [
  "/ Civic Holiday | Open | Closed | Closed",
  "2027-10-25 | Mon | October Bank Holiday | Open | Closed | Open",
  "2027-12-27 | Mon | Year-end shutdown | Closed | Closed | Closed",
].join("\n");
const TAIL_TABLE = "| Date | Occasion |\n|---|---|\n| 2027-10-25 | October Bank Holiday |\n| 2027-12-27 | Year-end shutdown |";

describe("Markdown tables in grounding", () => {
  it("reads a table as one claim: its header and its rows, cell by cell", () => {
    expect(paragraphClaims(`Leave by office:\n${ANSWER_TABLE}`)).toEqual([
      { kind: "sentence", text: "leave by office" },
      {
        kind: "table",
        header: ["office", "annual leave days", "source"],
        rows: [
          ["dublin, ireland (eur)", "24", ""],
          ["denver, colorado (usd)", "18", ""],
        ],
      },
    ]);
  });

  it("supports a table read from one source table, rows in any order, columns dropped or reordered", () => {
    expect(textSupportedByPassages(ANSWER_TABLE, [LEAVE])).toBe(true);
    const closures = "| Occasion | Dublin | Date |\n|-|-|-|\n| St. Patrick's Day | Closed | 2027-03-17 |\n| Good Friday | Open | 2027-03-26 |";
    expect(textSupportedByPassages(closures, [CLOSURES])).toBe(true);
  });

  // Each of these passed the first version of #202 (Opus and Sonnet review).
  it.each([
    ["a value from another row", "| Office | Days |\n|---|---|\n| Dublin, Ireland (EUR) | 18 |", LEAVE],
    ["one column", "| Office |\n|---|\n| Dublin, Ireland (EUR) |", LEAVE],
    ["a header the source doesn't have", "| Office | Parental leave days |\n|---|---|\n| Dublin, Ireland (EUR) | 24 |", LEAVE],
    ["a shortened header", "| Office | Days |\n|---|---|\n| Dublin, Ireland (EUR) | 24 |", LEAVE],
    ["one source column twice", "| Office | Annual leave days | Annual leave days |\n|---|---|---|\n| Dublin, Ireland (EUR) | 24 | 24 |", LEAVE],
    ["a header two source columns share", "| Name | Days |\n|---|---|\n| Alice | 5 |", "| Name | Days | Days |\n|---|---|---|\n| Alice | 10 | 5 |"],
    ["a line under the table that GFM draws as a row", "| Office | Annual leave days |\n|---|---|\n| Dublin, Ireland (EUR) | 24 |\nDenver Colorado USD 18", LEAVE],
    ["a table without outer pipes, columns shifted", "Office | Annual leave days\n---|---\n24 | Dublin, Ireland (EUR)", LEAVE],
    ["a value without its footnote mark", "| Plan | Price |\n|---|---|\n| Basic | 20 |", "| Plan | Price |\n|---|---|\n| Basic | 20* |\n\n* Pro-rated."],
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

  it("reads a chunk that opens inside a table under the header its document's previous chunk ends with", () => {
    expect(textSupportedByPassages(TAIL_TABLE, [CLOSURES_TAIL])).toBe(false);
    expect(textSupportedByPassages(TAIL_TABLE, [CLOSURES_TAIL], new Map([[CLOSURES_TAIL, [CLOSURES_HEAD]]]))).toBe(true);
    // The header lends names only: rows still come from the cited chunk, read through the right columns.
    expect(textSupportedByPassages("| Date | Occasion |\n|---|---|\n| 2027-01-01 | New Year's Day |", [CLOSURES_TAIL], new Map([[CLOSURES_TAIL, [CLOSURES_HEAD]]]))).toBe(false);
    expect(textSupportedByPassages("| Date | Toronto |\n|---|---|\n| 2027-10-25 | Closed |", [CLOSURES_TAIL], new Map([[CLOSURES_TAIL, [CLOSURES_HEAD]]]))).toBe(false);
    // A lender whose table stops before its end, or a cited chunk that opens with prose, borrows nothing.
    expect(textSupportedByPassages(TAIL_TABLE, [CLOSURES_TAIL], new Map([[CLOSURES_TAIL, [`${CLOSURES_HEAD}\nClosed days are paid.`]]]))).toBe(false);
    expect(textSupportedByPassages(TAIL_TABLE, [`Later dates:\n${CLOSURES_TAIL}`], new Map([[`Later dates:\n${CLOSURES_TAIL}`, [CLOSURES_HEAD]]]))).toBe(false);
  });

  it("reads one table across both chunks it was split into", () => {
    const both = "| Date | Occasion |\n|---|---|\n| 2027-01-01 | New Year's Day |\n| 2027-10-25 | October Bank Holiday |";
    expect(textSupportedByPassages(both, [CLOSURES_HEAD, CLOSURES_TAIL], new Map([[CLOSURES_TAIL, [CLOSURES_HEAD]]]))).toBe(true);
    expect(textSupportedByPassages(both, [CLOSURES_HEAD])).toBe(false);
  });

  it("never salvages a piece of a table line as a quote", () => {
    const ledger = createLedger();
    appendSearchHit(ledger, { chunkId: "c1", documentId: "closures", version: null, section: "", text: CLOSURES_TAIL });
    expect(salvageVerbatimQuotes("October Bank Holiday | Open | Closed | Open [1]", ledger)).toBeNull();
  });

  it("lends a header only from the same document's evidence this turn", () => {
    const ledger = createLedger();
    appendSearchHit(ledger, { chunkId: "closures__body__000", documentId: "closures", version: null, section: "", text: CLOSURES_HEAD });
    appendSearchHit(ledger, { chunkId: "closures__body__001", documentId: "closures", version: null, section: "", text: CLOSURES_TAIL });
    expect(markersValidForLedger(`${TAIL_TABLE}[2]`, ledger)).toBe(true);
    const other = createLedger();
    appendSearchHit(other, { chunkId: "closures__body__000", documentId: "another", version: null, section: "", text: CLOSURES_HEAD });
    appendSearchHit(other, { chunkId: "closures__body__001", documentId: "closures", version: null, section: "", text: CLOSURES_TAIL });
    expect(markersValidForLedger(`${TAIL_TABLE}[2]`, other)).toBe(false);
  });

  it("reads the line above a delimiter as its table's header, even right under another table", () => {
    const twoTables = "| Name | Days |\n|---|---|\n| Alice | 10 |\n| Dept | Budget |\n|---|---|\n| Eng | 5 |";
    expect(textSupportedByPassages("| Dept | Budget |\n|---|---|\n| Eng | 5 |", [twoTables])).toBe(true);
    expect(textSupportedByPassages("| Name | Days |\n|---|---|\n| Eng | 5 |", [twoTables])).toBe(false);
  });

  it("checks and shows a table inside a quote as the table it is", () => {
    const ledger = createLedger();
    appendSearchHit(ledger, { chunkId: "leave", documentId: "leave", version: null, section: "Annual leave", text: LEAVE });
    const quoted = (rows: string) => `> | Office | Annual leave days |\n> |---|---|\n${rows}`;
    const draft = quoted("> | Dublin, Ireland (EUR) | 24 |\n[1]");
    expect(markersValidForLedger(draft, ledger)).toBe(true);
    expect(structuredAnswerFromGroundedProse(draft, evidence).paragraphs).toEqual([
      { text: "| Office | Annual leave days |\n|---|---|\n| Dublin, Ireland (EUR) | 24 |", citations: ["[1]"] },
    ]);
    expect(markersValidForLedger(quoted("> | Dublin, Ireland (EUR) | 18 |[1]"), ledger)).toBe(false);
    // A cell that starts with ">" keeps it: only a paragraph quoted on every line loses its quote marks.
    const over = "| Size | Fee |\n|---|---|\n| Large | 5 |\n| > 5 | 9 |";
    expect(textSupportedByPassages("Size | Fee\n---|---\n> 5 | 9", [over])).toBe(true);
    expect(textSupportedByPassages("Size | Fee\n---|---\n5 | 9", [over])).toBe(false);
  });

  it("drops only a citation column from the stored table", () => {
    const notes = "| Office | Annual leave days | Notes |\n|---|---|---|\n| Dublin, Ireland (EUR) | 24 | |[1]";
    const structured = structuredAnswerFromGroundedProse(notes, evidence);
    expect(structured.paragraphs[0]?.text.split("\n")[0]).toBe("| Office | Annual leave days | Notes |");
    const listed = "| Office | Annual leave days | Source |\n|---|---|---|\n| Dublin, Ireland (EUR) | 24 | [1], [2] |";
    expect(structuredAnswerFromGroundedProse(listed, evidence).paragraphs[0]?.text.split("\n")[0]).toBe("| Office | Annual leave days |");
  });

  it("binds no column under a header the source repeats, so no column orders are tried", () => {
    const header = Array.from({ length: 12 }, () => "Amount");
    const source = [header, header.map(() => "---"), ...Array.from({ length: 200 }, (_, row) => header.map((_, c) => `${row * c}`))]
      .map((cells) => `| ${cells.join(" | ")} |`)
      .join("\n");
    const answer = `| ${header.slice(0, 10).join(" | ")} |\n|${"---|".repeat(10)}\n| ${header.slice(0, 10).map(() => "x").join(" | ")} |`;
    expect(textSupportedByPassages(answer, [source])).toBe(false);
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
            "| Office | Annual leave days |",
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
