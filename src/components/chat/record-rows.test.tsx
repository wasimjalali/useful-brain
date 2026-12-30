// @vitest-environment jsdom
import { render, screen, waitFor } from "@testing-library/react";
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
    ["part of a row", "department: engineering; office: Dublin [1]"],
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
});

describe("RecordAnswerText", () => {
  it("draws the pairs once its code is in, and Copy gives them too", async () => {
    const answer = { retrieval: { results: [{ citationLabel: "[1]", text: headcount }] } };
    const { container } = render(<RecordAnswerText answer={answer} paragraphs={[paragraph(`${DUBLIN} [1]`)]} />);
    await waitFor(() => expect(screen.getByText(/Department: engineering/)).toBeTruthy());
    expect(answerCopy(container, [])).toBe("Department: engineering\nOffice: Dublin\nHeadcount: 70\nOpen roles: 5 [1]");
  });
});
