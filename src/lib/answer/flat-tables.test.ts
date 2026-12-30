import { describe, expect, it } from "vitest";

import {
  appendSearchHit,
  createLedger,
  markersValidForLedger,
  salvageVerbatimQuotes,
  withFlatTablesAsLines,
} from "../agent/host-grounding";
import { brightwellSeedDocuments } from "../eval/brightwell-seed";
import { chunkDocument } from "../ingest/chunker";
import { answerFromEvidence, flatTableLines, quotesFlatTable, type CitedRetrievalResult } from "./contract";
import { structuredJsonFromGroundedProse } from "./prose-to-structured";

const travel = brightwellSeedDocuments().find((document) => document.documentId === "bw_finance_travel_policy")!;
const chunks = chunkDocument({ documentId: travel.documentId, content: travel.body }).map((chunk) => chunk.content);
/** The chunk with the hotel caps and, ten lines below them, the per-diems under almost the same header. */
const HOTELS = chunks.find((text) => text.includes("Location Nightly cap"))!;

const table = (header: string, ...rows: string[]) =>
  [header, header.replace(/[^|]+/gu, "---"), ...rows].map((line) => `| ${line} |`).join("\n");

/** What the asker gets for a draft over these passages, cited [1], [2] and so on, or null for a refusal. */
function shown(draft: string, passages: string[]): string[] | null {
  const ledger = createLedger();
  const evidence = passages.map((text, at): CitedRetrievalResult => {
    // Ids that don't follow each other: no passage lends another its header.
    const chunkId = `doc${at}__body__007`;
    const citationLabel = appendSearchHit(ledger, { chunkId, documentId: `doc${at}`, version: null, section: "Body", text });
    return { rank: at + 1, score: 1, chunkId, source: "doc.pdf", section: "Body", text, tokenEstimate: 1, citationLabel, documentId: `doc${at}` };
  });
  const written = withFlatTablesAsLines(draft, ledger);
  const prose = markersValidForLedger(written, ledger) ? written : salvageVerbatimQuotes(written, ledger);
  if (!prose || !markersValidForLedger(prose, ledger)) return null;
  const answer = answerFromEvidence(structuredJsonFromGroundedProse(prose, evidence), evidence);
  return answer.answerType === "grounded" ? answer.paragraphs.map((paragraph) => paragraph.text) : null;
}

describe("a table a PDF wrote as bare lines", () => {
  it("shows as the document's own lines, header first", () => {
    const draft = `${table("Location | Nightly cap", "United States | $260", "Dublin and Ireland | €320", "Toronto and Canada | CA$330")}\n[1]`;
    expect(shown(draft, [HOTELS])).toEqual([
      "Location Nightly cap\nUnited States $260\nDublin and Ireland €320\nToronto and Canada CA$330",
    ]);
  });

  it("may leave rows out, hold its labels in a column or in a paragraph of their own, and survives a bad neighbour", () => {
    const lines = ["Location Nightly cap\nUnited States $260\nToronto and Canada CA$330"];
    const rows = ["United States | $260", "Toronto and Canada | CA$330"];
    expect(shown(`${table("Location | Nightly cap", ...rows)}\n\n[1]`, [HOTELS])).toEqual(lines);
    expect(shown(table("Location | Nightly cap | Source", ...rows.map((row) => `${row} | [1]`)), [HOTELS])).toEqual(lines);
    expect(shown(`Hotels are never capped at all.[1]\n\n${table("Location | Nightly cap", ...rows)}\n[1]`, [HOTELS])).toEqual(lines);
  });

  const block = (...lines: string[]) => ["Rates for this year.", ...lines, "", "The end."].join("\n");
  const CAPS = ["Location Nightly cap", "United States $260", "Dublin and Ireland €320"];
  const US_CAP = table("Location | Nightly cap", "United States | $260");

  it.each<[string, string, string[]]>([
    ["a row of the table below it", table("Location | Nightly cap", "United States | $70", "Dublin and Europe | €80"), [HOTELS]],
    ["columns split inside a name", table("Location Nightly | cap", "United | States $260"), [HOTELS]],
    ["a title as a row", table("Location | Nightly cap", "Per-Diem | Meals"), [HOTELS]],
    ["a sentence as a row", table("Location | Daily per-diem", "The per-diem | covers meals for a full travel day."), [HOTELS]],
    ["values swapped between rows", table("Location | Nightly cap", "United States | €320", "Dublin and Ireland | $260"), [HOTELS]],
    ["columns swapped", table("Nightly cap | Location", "$260 | United States"), [HOTELS]],
    ["rows in another order", table("Location | Nightly cap", "Dublin and Ireland | €320", "United States | $260"), [HOTELS]],
    ["one right row and one from the table below", table("Location | Nightly cap", "United States | $260", "United States | $70"), [HOTELS]],
    ["another currency", table("Location | Nightly cap", "United States | €260"), [HOTELS]],
    ["a column left out", table("Office | Assembly point", "Denver | Alder Street plaza"), [block("Office Address Assembly point", "Denver 14 Alder Street Alder Street plaza")]],
    ["a second table with the same header", US_CAP, [block(...CAPS, "", "Rates for next year.", "Location Nightly cap", "United States $280")]],
    ["the same header with other rows in another cited passage", `${US_CAP}\n[1][2]`, [block(...CAPS), block("Location Nightly cap", "United States $280")]],
    ["a table cut across two passages", `${table("Location | Nightly cap", "United States | $260", "Dublin and Ireland | €320")}\n[1][2]`, [["Rates.", ...CAPS.slice(0, 2)].join("\n"), [CAPS[2], "", "The end."].join("\n")]],
    ["a row the passage stops in", US_CAP, ["Rates for this year.\nLocation Nightly cap\nUnited States $260"]],
    ["a header that may be the end of a longer line", US_CAP, [[...CAPS, "", "The end."].join("\n")]],
    ["the next table's header right below, without a title", table("Location | Nightly cap", "Berlin | €80"), [block(...CAPS, "Country Meal rate", "Berlin €80")]],
    ["the next table's header, with a year in it", table("Location | Nightly cap", "Berlin | €80"), [block(...CAPS, "Country Rate 2027", "Berlin €80")]],
    ["the next table's header, with a number in it", table("Location | Nightly cap", "Berlin | €80"), [block(...CAPS, "Country Tier 1", "Berlin €80")]],
    ["the next table's header, with a number inside it", table("Location | Class", "Zone 9 | Business"), [block("Location Class", "Zone 1 Economy", "Location 2 Class", "Zone 9 Business")]],
    ["a row in the header's place", table("United States | $260", "Dublin and Ireland | €320"), [HOTELS]],
    ["the end of a sentence as a row", table("Location | Nightly cap", "Ask Finance above $400. Berlin | €80"), [block(...CAPS, "Ask Finance above $400. Berlin €80")]],
    ["a wrapped sentence as a row", table("Location | Nightly cap", "Any hotel that a guest of the Dublin sales team books in TripLane | €80"), [block(...CAPS, "Any hotel that a guest of the Dublin sales team books in TripLane €80")]],
    ["stars Markdown would hide", table("Location | Nightly cap", "United States | $260*", "Dublin and Ireland | €320*"), [block(CAPS[0], `${CAPS[1]}*`, `${CAPS[2]}*`)]],
    ["numbers Markdown would count again", table("Plan | Price", "1) Basic | $5", "3) Team | $9"), [block("Plan Price", "1) Basic $5", "2) Solo $7", "3) Team $9")]],
    ["a row that goes on in the next line", table("Location | Nightly cap", "Dublin and Ireland | €320"), [block(...CAPS, "only with approval")]],
    ["a condition under it that starts with a capital", US_CAP, [block(...CAPS.slice(0, 2), "Manager approval only", CAPS[2])]],
    ["a condition under it that starts with a number", US_CAP, [block(...CAPS.slice(0, 2), "2 nights at most", CAPS[2])]],
    ["a condition under it that is a short sentence", US_CAP, [block(...CAPS.slice(0, 2), "Manager approval only.", CAPS[2])]],
    ["a long condition under it", US_CAP, [block(...CAPS.slice(0, 2), "and only when your manager has approved the trip in TripLane before you book")]],
    ["a condition under it as a bullet", US_CAP, [block(...CAPS.slice(0, 2), "• Manager approval only")]],
    ["a condition under the header", US_CAP, [block(CAPS[0], "(4 nights or more)", ...CAPS.slice(1))]],
    ["a row Markdown would change", table("Flight time | Class", "> 9 hours | Business"), [block("Flight time Class", "> 9 hours Business", "5 to 9 hours Economy")]],
    ["rows without a figure, which look like a header", table("Severity | Owner", "Critical | Duty lead"), [block("Severity Owner", "Critical Duty lead")]],
    ["no citation", US_CAP.concat("\n"), []],
  ])("is refused with %s", (_, draft, passages) => {
    const cited = /\[\d\]/u.test(draft) || passages.length === 0 ? draft : `${draft}\n[1]`;
    expect(shown(cited, passages.length > 0 ? passages : [HOTELS])).toBeNull();
  });

  it("may have a year in its header", () => {
    const draft = `${table("Location | Cap 2027", "United States | $260")}\n[1]`;
    expect(shown(draft, [block("Location Cap 2027", ...CAPS.slice(1))])).toEqual(["Location Cap 2027\nUnited States $260"]);
  });

  const US_LINES = "Location Nightly cap\nUnited States $260";

  it.each<[string, string, string[]]>([
    ["a lead-in of the model's own", `Here are the hotel limits:\n${US_CAP}\n[1]`, [US_LINES]],
    ["a lead-in that holds the label", `Here are the hotel limits [1]:\n${US_CAP}`, [US_LINES]],
    ["a numbered heading", `3.2 Hotels\n${US_CAP}\n\n[1]`, [US_LINES]],
    ["a Markdown heading", `### **Hotels**\n${US_CAP}\n[1]`, [US_LINES]],
    ["the document's own sentence", `Hotel rates are capped per night.\n${US_CAP}\n[1]`, ["Hotel rates are capped per night.", US_LINES]],
  ])("stands without a blank line under %s, which is checked by itself", (_, draft, paragraphs) => {
    expect(shown(draft, [HOTELS])).toEqual(paragraphs);
  });

  it.each([
    ["in the table", `Hotel rates are capped per night.\n${US_CAP}\n[1]`],
    ["above it", `Hotel rates are capped per night. [1]\n${US_CAP}`],
    ["below both", `Hotel rates are capped per night.\n${US_CAP}\n\n[1]`],
  ])("passes the first check whole with its sentence, with the label %s", (_, draft) => {
    const ledger = createLedger();
    appendSearchHit(ledger, { chunkId: "a", documentId: "a", version: null, section: "Body", text: HOTELS });
    expect(markersValidForLedger(withFlatTablesAsLines(draft, ledger), ledger)).toBe(true);
  });

  it.each([
    ["a lead-in that says it isn't the answer", `I don't have enough evidence for London. The closest is:\n${US_CAP}\n[1]`],
    ["a lead-in, when a row is wrong", `Hotel rates are capped per night.\n${table("Location | Nightly cap", "United States | $70")}\n[1]`],
  ])("gives nothing under %s", (_, draft) => {
    expect((shown(draft, [HOTELS]) ?? []).join()).not.toContain("United States");
  });

  it("may stand under a numbered heading in the document, but not under what may be a row", () => {
    const under = (...above: string[]) => shown(`${US_CAP}\n[1]`, [[...above, ...CAPS, "", "The end."].join("\n")]);
    expect(under("Book early.", "3.2 Hotels")).toEqual([US_LINES]);
    expect(under("Book early.", "", "3.2 Hotels")).toEqual([US_LINES]);
    expect(under("Version Headline", "9.4 Insight")).toBeNull();
    expect(under("Book early.", "Berlin 80")).toBeNull();
  });

  it("shows when its lines came in bold", () => {
    const draft = "**Location Nightly cap**\nUnited States $260\nToronto and Canada CA$330 [1]";
    expect(shown(draft, [HOTELS])).toEqual(["**Location Nightly cap**\nUnited States $260\nToronto and Canada CA$330"]);
    expect(shown(`${table("**Location** | **Nightly cap**", "**United States** | $260")}\n[1]`, [HOTELS])).toEqual([US_LINES]);
  });

  it("isn't mistaken for one that has columns", () => {
    const piped = "Rates.\n\n| Location | Nightly cap |\n|---|---|\n| United States | $260 |\n\nThe end.";
    expect(flatTableLines(US_CAP, [piped])).toBeNull();
    expect(shown(`${US_CAP}\n\n[1]`, [piped])).toEqual([US_CAP]);
  });
});

describe("the lines that count as a flat table", () => {
  it("are, in every PDF of the corpus, only lines of a real table", () => {
    const found = new Map<string, Set<string>>();
    for (const document of brightwellSeedDocuments().filter(({ sourcePath }) => sourcePath.endsWith(".pdf"))) {
      for (const { content } of chunkDocument({ documentId: document.documentId, content: document.body })) {
        const lines = content.split("\n").map((line) => line.trim()).filter(Boolean);
        lines.forEach((header, at) => {
          for (const row of lines.slice(at + 1).filter((line) => quotesFlatTable(`${header}\n${line}`, [content]))) {
            found.set(header, (found.get(header) ?? new Set()).add(row));
          }
        });
      }
    }
    expect(Object.fromEntries([...found].map(([header, rows]) => [header, [...rows]]))).toEqual({
      "Setting Menu Added or changed Default": [
        "Reservation model Settings, then Inventory Added in 9.0.0 On",
        "Barcode formats Settings, then Inventory Added in 9.1.0 Code 128 and QR",
      ],
      "Meeting Date Focus": [
        "Q1 2027 March 11, 2027 Quarterly review",
        "Q2 2027 June 10, 2027 Quarterly review and compensation items",
        "Q3 2027 September 9, 2027 Quarterly review",
        "Q4 2027 December 9, 2027 Budget and annual plan",
      ],
      "Flight time Class": ["Under 5 hours Economy", "5 to 9 hours Premium economy", "Over 9 hours Business class"],
      "Location Nightly cap": ["United States $260", "Dublin and Ireland €320", "Toronto and Canada CA$330"],
      "Location Daily per-diem": ["United States $70", "Dublin and Europe €80", "Toronto and Canada CA$90"],
      "Office Address Assembly point": [
        "Denver 1450 Alder Street Alder Street plaza",
        "Dublin 22 Harbour Lane Harbour Lane car park",
        "Toronto 88 Larkspur Avenue Larkspur Avenue parkette",
      ],
    });
  });

  it.each([
    ["the rest of a row", "Set by an admin\nInvoices Finance 30 days"],
    ["a piece of a cell", "Record Owner Kept for\n9.2.2"],
  ])("leave out %s, when cells take more than one line", (_, lines) => {
    const source = "Records.\nRecord Owner Kept for\n9.2.2\n\nLogs.\nRecord Owner\nSite logs Support 90 days\nSet by an admin\nInvoices Finance 30 days\nThe end.";
    expect(quotesFlatTable(lines, [source])).toBe(false);
  });
});

describe("lines copied from a document", () => {
  const LEVELS = "Who approves a discount:\n- up to 10%: account executive\n- 10% to 20%: sales manager\n- above 25%: the CFO";
  const SIGNERS = "Contract value\nSigner\nAbove $2 million\nChief Executive Officer (CEO)\nUp to $2 million\nVP Sales";
  const WRAPPED = "A request is answered within 30 days. A complex request can be extended\nonce, by up to 60 days, with notice to the\nRequester Portal.";

  it.each([
    ["a list", LEVELS.split("\n").slice(1, 3).join("\n"), LEVELS, null],
    ["a list with its lead-in", LEVELS, `Discounts.\n${LEVELS}`, null],
    ["short lines that stand by themselves", "Above $2 million\nChief Executive Officer (CEO)", SIGNERS, null],
    ["a wrapped sentence", WRAPPED, WRAPPED, WRAPPED.replace(/\n/gu, " ")],
    ["lines the model cut itself", "- up to 10%: account\n- executive", LEVELS.replace(/\n/gu, " "), "- up to 10%: account - executive"],
  ])("%s", (_, draft, passage, joined) => {
    // Null: the lines stay as they are.
    expect(shown(`${draft} [1]`, [passage])).toEqual([joined ?? draft]);
  });
});
