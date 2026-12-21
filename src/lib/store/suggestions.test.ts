import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { normalizeForEvidenceMatch } from "../answer/sentence-match";
import { brightwellSeedDocuments } from "../eval/brightwell-seed";
import { CURATED_SUGGESTIONS } from "./suggestions";

/** The passage of its own document that answers each starter question. */
const ANSWERED_BY: Record<string, string> = {
  "How much parental leave do I get, and when am I eligible?":
    "Each eligible parent receives 18 weeks of parental leave at full base pay.",
  "What is the first-response target for a P1 ticket?": "A P1 has a first response target of 2 hours",
  "How long are system logs kept?": "The retention job removes application logs older than 30 days",
  "Can I keep my laptop when I leave the company?":
    "IT sends a prepaid return box to the leaver's home address before the last working day.",
  "How many days of annual leave do I get each year?": "Annual leave depends on the office where you are employed.",
  "Can I work remotely, and what are the core hours?": "Core working hours are 09:30 to 14:30 local time.",
  "What expenses can I claim, and by when?": "Submit each expense report within 45 days of the expense date.",
  "How does the on-call rotation work?": "The rotation is weekly.",
  "How long is customer data kept after a contract ends?":
    "Customer data, including data stored in Brightwell products | 60 days | End of the contract",
  "Which holidays and closure days do we have in 2027?": "2027-06-11 | Fri | Brightwell Day | Closed | Closed | Closed",
  "Which perks and allowances can I claim?": "Each perk has its own claim route",
  "Who reports to the CTO?": "Ravi Menon, VP Engineering (Dublin), reports to Daniel Okafor",
  "How can customers contact support?": "Brightwell offers four ways to get help.",
  "What makes a good knowledge base article?": "Titles describe the task, not the feature.",
  "How do I get access to a production system?": "Open a request in the IT portal and choose \"Production access\".",
  "When can a normal change go to production?": "Normal changes run in the change window",
  "How do I book a desk or a meeting room?": "Desks are booked in PeopleDesk",
  "What do I do when the fire alarm sounds?": "Leave by the nearest safe exit.",
  "When is payday in my office?": "Each office pays on its own schedule, in its own currency.",
  "Which flight class can I book for a work trip?": "Flight class depends on the flight time.",
  "What can't I paste into an AI tool?":
    "The following information must never be put into a tool that is not on the approved list.",
  "Which vendors process our customers' data?":
    "The table lists each subprocessor, what it does for Brightwell and the region where the customer data it handles is processed.",
  "What do I earn for referring a new customer?": "Referrals earn a flat payout of $2,500 for each new customer.",
  "Who approves a discount on a deal?": "The approval level depends on the total discount on the deal.",
  "What does each Hub plan cost?": "Product: Hub Essentials; Unit: per user per month; List price USD (annual billing): 29",
  "What are our three priorities for 2027?": "Next year we will focus on three priorities.",
};

describe("curated starter questions", () => {
  const documents = new Map(brightwellSeedDocuments().map((doc) => [doc.documentId, doc]));

  it.each(CURATED_SUGGESTIONS.map((item) => [item.text, item] as const))(
    "%s is answered by its own document and filed under its department",
    (text, item) => {
      const doc = documents.get(item.documentId);
      expect(ANSWERED_BY[text]).toBeDefined();
      expect(normalizeForEvidenceMatch(doc!.body)).toContain(normalizeForEvidenceMatch(ANSWERED_BY[text]));
      expect(item.documentId).toMatch(new RegExp(`^bw_${item.department.toLowerCase()}_`));
    },
  );

  it("asks each question and each document once, across every department and several formats", () => {
    expect(new Set(CURATED_SUGGESTIONS.map((item) => item.text)).size).toBe(CURATED_SUGGESTIONS.length);
    expect(new Set(CURATED_SUGGESTIONS.map((item) => item.documentId)).size).toBe(CURATED_SUGGESTIONS.length);
    expect(new Set(CURATED_SUGGESTIONS.map((item) => item.department)).size).toBe(8);
    const formats = CURATED_SUGGESTIONS.map((item) => documents.get(item.documentId)!.sourceName.split(".").pop());
    expect(new Set(formats).size).toBeGreaterThanOrEqual(5);
  });

  it("never uses a locked evaluation question", () => {
    const words = (text: string) => text.toLowerCase().match(/[a-z0-9]+/g)!.join(" ");
    const locked = new Set(
      (JSON.parse(readFileSync("content/brightwell/questions.json", "utf8")) as { questions: Array<{ query: string }> })
        .questions.map((item) => words(item.query)),
    );
    expect(locked.size).toBe(120);
    expect(CURATED_SUGGESTIONS.filter((item) => locked.has(words(item.text)))).toEqual([]);
  });
});
