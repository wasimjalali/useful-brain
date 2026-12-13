import { describe, expect, it } from "vitest";

import { loadBrightwellCorpus, type BrightwellDocument } from "./brightwell-corpus";

const documents = loadBrightwellCorpus();
const byId = new Map(documents.map((document) => [document.documentId, document]));
/** Documents a model wrote: markdown, and the PDFs and DOCX files rendered from markdown. */
const writtenText = documents.filter((document) => ["md", "pdf", "docx"].includes(document.format));

function hits(pattern: RegExp, pool: BrightwellDocument[]): string[] {
  return pool.filter((document) => pattern.test(document.text)).map((document) => document.documentId);
}

/**
 * Facts the fact sheet puts only inside an image, a scan or a table (fact sheet section 7). Each must
 * appear in its own file and in no other document, so a question about it can only be answered from
 * that format.
 */
const FORMAT_ONLY_FACTS: Array<[string, RegExp]> = [
  ["bw_hr_org_chart", /Saoirse Kavanagh/],
  ["bw_hr_org_chart", /Amara Nwosu/],
  ["bw_hr_org_chart", /Bianca Rossi/],
  ["bw_hr_office_closure_calendar_2027", /Brightwell Day/],
  ["bw_hr_office_closure_calendar_2027", /2027-12-24/],
  ["bw_hr_headcount_2026_11", /\b463\b/],
  ["bw_finance_fy2027_budget", /38400/],
  ["bw_finance_fy2027_budget", /118\.0/],
  ["bw_sales_price_list_2027", /HUB-PRO/],
  ["bw_engineering_on_call_schedule_2027_q1", /Niamh Doyle/],
  ["bw_engineering_relay_5_launch_whiteboard", /Mar 8, 2027/],
  ["bw_engineering_relay_5_launch_whiteboard", /14 customers/],
  ["bw_finance_vendor_exception_ex_2026_0147", /Larkspur Acoustic Interiors/],
  ["bw_finance_vendor_exception_ex_2026_0147", /38,900/],
  ["bw_operations_toronto_lease_summary", /Harborview Properties/],
  ["bw_operations_toronto_lease_summary", /61,400/],
];

/** Northwind leftovers and the topics no document may mention (fact sheet section 8). */
const FORBIDDEN_IN_WRITTEN_TEXT: RegExp[] = [
  /northwind/i,
  /\b(Austin|London|Singapore|Meridian|Atlas)\b/,
  /401\(k\)|\bpension|retirement plan|stock purchase|\bESPP\b/i,
  /childcare|\bgym\b|company cars?\b|holiday party|\bpets?\b|standing desk|dress code/i,
  /moonlight|second job|notar(y|ies|ized)|phone plan|tuition|health insurance/i,
  /\b(HUB|RLY|LTN|INS|SVC)-[A-Z]{3}\b/,
];

describe("Brightwell corpus", () => {
  it("lists every corpus file in the manifest with valid access metadata", () => {
    // loadBrightwellCorpus throws on manifest drift, unknown roles or departments and front matter mismatch.
    expect(documents.length).toBeGreaterThanOrEqual(85);
    expect(new Set(documents.map((document) => document.format))).toEqual(
      new Set(["md", "pdf", "docx", "png", "jpg", "csv", "xlsx", "pdf-scan"]),
    );
  });

  it.each(FORMAT_ONLY_FACTS)("keeps %s's fact %s in that file only", (documentId, fact) => {
    expect(byId.get(documentId)?.text).toMatch(fact);
    expect(hits(fact, documents)).toEqual([documentId]);
  });

  it.each(FORBIDDEN_IN_WRITTEN_TEXT)("has no written document matching %s", (pattern) => {
    expect(hits(pattern, writtenText)).toEqual([]);
  });
});
