// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { answerCopy } from "./answer-copy";
import { RecordAnswerText } from "./record-answer-text";
import { formatRecordRows } from "./record-rows";

const headcount = [
  "Headcount by office",
  "department: engineering; office: Denver; headcount: 92; open_roles: 6",
  "department: engineering; office: Dublin; headcount: 70; open_roles: 5",
  "department: support; office: Toronto; headcount: 33; open_roles: 4",
].join("\n");

const passages = (...texts: string[]) => new Map(texts.map((text, i) => [i + 1, text]));
const paragraph = (text: string) => ({ text, citations: [1] });
const format = (text: string, passage = headcount) => formatRecordRows([paragraph(text)], passages(passage), 0).paragraphs[0].text;
const DUBLIN = "department: engineering; office: Dublin; headcount: 70; open_roles: 5";

describe("formatRecordRows", () => {
  it("shows a whole record line as labels and values", () => {
    expect(format(`${DUBLIN} [1]`)).toBe("Department: engineering\nOffice: Dublin\nHeadcount: 70\nOpen roles: 5 [1]");
  });

  it("takes a full stop the answer added, and cites a row that had no marker", () => {
    expect(format(`${DUBLIN}.`)).toBe("Department: engineering\nOffice: Dublin\nHeadcount: 70\nOpen roles: 5 [1]");
  });

  it("joins rows with the same labels into one table, keeping each row's citation", () => {
    const other = "department: support; office: Toronto; headcount: 33; open_roles: 4";
    const result = formatRecordRows([paragraph(`${DUBLIN} [1]`), paragraph(`${other} [1]`), paragraph("Both are offices.")], passages(headcount), 2);
    expect(result.paragraphs.map((p) => p.text)).toEqual([
      "| Department | Office | Headcount | Open roles |\n| --- | --- | --- | --- |\n| engineering | Dublin | 70 | 5 [1] |\n| support | Toronto | 33 | 4 [1] |",
      "Both are offices.",
    ]);
    expect(result.paragraphs[0].citations).toEqual([1]);
    // Two paragraphs the person had read are now one.
    expect(result.seen).toBe(1);
  });

  it("escapes what Markdown would read as markup", () => {
    const passage = "name: a|b; note: *new*\nname: c; note: d";
    expect(format("name: a|b; note: *new* [1]", passage)).toBe("Name: a\\|b\nNote: \\*new\\* [1]");
  });

  it("leaves a PDF table shown as the document's own lines as it is", () => {
    const text = "Location Nightly cap\nUnited States $260 [1]";
    expect(format(text, "Location Nightly cap\nUnited States $260\nEurope $240")).toBe(text);
  });

  it.each([
    ["a sentence", "Dublin has 70 people; 5 roles are open: all in engineering. [1]"],
    ["a row the passage doesn't hold", "department: sales; office: Dublin; headcount: 1; open_roles: 1 [1]"],
    ["cells out of order", "office: Dublin; department: engineering [1]"],
    ["cells with a gap between them", "department: engineering; headcount: 70 [1]"],
    ["cells of two rows", "office: Denver; headcount: 70 [1]"],
    ["part of a cell", "department: engineering; office: Dub [1]"],
  ])("leaves %s as written", (_, text) => {
    expect(format(text)).toBe(text);
  });

  it.each([
    ["a cell that holds '; '", "team: Hub; note: call; then wait", "team: Relay; note: fine"],
    ["a cell that holds '; ' and ': '", "team: Hub; note: call; ext: 4", "team: Relay; note: fine"],
    ["a cell that holds ': '", "team: Hub; note: urgent: today", "team: Relay; note: fine"],
    ["a line no other line shares labels with", "Owner: Finance; Approver: CFO", "Some prose."],
  ])("leaves %s as written", (_, row, other) => {
    expect(format(`${row} [1]`, `${row}\n${other}`)).toBe(`${row} [1]`);
  });

  it("gives a row with no marker the citations whose passage holds it", () => {
    const dublin = "office: Dublin; headcount: 70";
    const toronto = "office: Toronto; headcount: 28";
    const two = passages(`${dublin}\noffice: Cork; headcount: 1`, `${toronto}\noffice: Galway; headcount: 2`);
    const text = (words: string) => formatRecordRows([{ text: words, citations: [1, 2] }], two, 0).paragraphs[0].text;
    expect(text(`${dublin}\n${toronto}`)).toContain("| Dublin | 70 [1] |\n| Toronto | 28 [2] |");
    expect(text(`${dublin}\n${toronto} [2]`)).toContain("| Dublin | 70 [1] |\n| Toronto | 28 [2] |");
  });

  it.each([
    ["the first cells of a row", "department: engineering; office: Dublin [1]", "Department: engineering\nOffice: Dublin [1]"],
    ["cells from the middle", "office: Dublin; headcount: 70.", "Office: Dublin\nHeadcount: 70 [1]"],
    ["one cell", "open_roles: 5 [1]", "Open roles: 5 [1]"],
  ])("reshapes %s", (_, text, shown) => {
    expect(format(text)).toBe(shown);
  });

  it("reshapes a row a chunk starts inside", () => {
    const passage = [
      "Product: Lantern Plus; Unit: per month; Price: 1350",
      "SKU: A; Product: B; Unit: per user; Price: 1",
      "SKU: C; Product: D; Unit: per user; Price: 2",
    ].join("\n");
    expect(format("Product: Lantern Plus; Unit: per month; Price: 1350 [1]", passage)).toBe(
      "Product: Lantern Plus\nUnit: per month\nPrice: 1350 [1]",
    );
  });

  it("keeps cells on lines when each row is one cell", () => {
    expect(format("open_roles: 5 [1]\nopen_roles: 6 [1]")).toBe("Open roles: 5 [1]\nOpen roles: 6 [1]");
  });
});

describe("rows of a hidden source", () => {
  const TORONTO = "department: support; office: Toronto; headcount: 33; open_roles: 4";
  const hidden = { 1: "You can't read this source any more" };
  const lost = (text: string, citations = [1], readable = "", also = {}) =>
    formatRecordRows([{ text, citations, hidden: { ...hidden, ...also } }], new Map([[1, ""], [2, readable]]), 0).paragraphs[0].text;

  it("look as they did, from the answer's own words", () => {
    expect(lost(`${DUBLIN} [1]`)).toBe(format(`${DUBLIN} [1]`));
    expect(lost(DUBLIN)).toBe(format(DUBLIN));
    expect(lost(`${DUBLIN}\n${TORONTO} [1]`)).toBe(format(`${DUBLIN}\n${TORONTO} [1]`));
    const two = [DUBLIN, TORONTO].map((text) => ({ text: `${text} [1]`, citations: [1], hidden }));
    expect(formatRecordRows(two, new Map([[1, ""]]), 0).paragraphs).toHaveLength(1);
  });

  it("stand in one table with a readable source's, each under its own number", () => {
    expect(lost(`${DUBLIN}\n${TORONTO}`, [1, 2], headcount.replace(DUBLIN, ""))).toMatch(/Dublin \| 70 \| 5 \[1\] \|\n.*Toronto \| 33 \| 4 \[2\] \|$/);
  });

  it("with no marker and several hidden sources, keep the numbers after the last row", () => {
    expect(lost(`${DUBLIN}\n${TORONTO}`, [1, 2], "", { 2: hidden[1] })).toMatch(/Dublin \| 70 \| 5 {2}\|\n.*Toronto \| 33 \| 4 {2}\[1\] \[2\] \|$/);
  });

  it.each([
    ["a sentence", "Dublin has 70 people; 5 roles are open: all in engineering. [1]"],
    ["one pair", "Owner: Finance [1]"],
    ["lines of two shapes", `${DUBLIN}\nteam: Hub; note: fine [1]`],
  ])("leave %s as written", (_, text) => {
    expect(lost(text)).toBe(text);
  });

  it("leave a line that a readable passage has as written", () => {
    const line = "Owner: Finance; Approver: CFO";
    expect(lost(`${line} [2]`, [1, 2], line)).toBe(`${line} [2]`);
  });
});

describe("RecordAnswerText", () => {
  const draw = (rows: string[], passage: string) =>
    render(
      <RecordAnswerText
        answer={{ retrieval: { results: [{ citationLabel: "[1]", text: passage }] } }}
        paragraphs={rows.map((row) => paragraph(`${row} [1]`))}
      />,
    ).container;

  it("draws the pairs at once, and Copy gives them too", () => {
    expect(answerCopy(draw([DUBLIN], headcount), [])).toBe("Department: engineering\nOffice: Dublin\nHeadcount: 70\nOpen roles: 5 [1]");
  });

  const CELLS = [
    "https://intra.example.com/on_call/run_book",
    "https://example.com/a?b=1&c=~d#e_f",
    "www.example.com/x_y&z",
    "jo_doe+hr@example.co.uk",
    "R&D #4 ~5 *new* [draft] <b> a|b `x` c_d",
    "Acme Inc.",
  ];

  it.each(CELLS)("shows and copies %s exactly", (cell) => {
    const row = (name: string) => `name: ${name}; note: ${cell}`;
    const passage = `${row("a")}\n${row("b")}`;
    expect(answerCopy(draw([row("a")], passage), [])).toBe(`Name: a\nNote: ${cell} [1]`);
    expect(answerCopy(draw([row("a"), row("b")], passage), [])).toBe(`Name | Note\na | ${cell} [1]\nb | ${cell} [1]`);
  });
});
