import { describe, expect, it } from "vitest";

import type { ToFixConflict, ToFixOverdue, ToFixQuestion } from "@/lib/contracts/to-fix";

import { mapCheck, mapToFix } from "./mappers";

const NOW = Date.UTC(2026, 11, 23, 9);
const DAY = 86_400_000;
const document = { id: "d-1", title: "Travel Policy", fileName: "travel.md", synced: false, inDraft: false };
const question = (over: Partial<ToFixQuestion> = {}): ToFixQuestion => ({
  kind: "question", id: "q-1", wordings: ["Is there parking?"], askedAfter: [], people: 1, noAnswer: 1, requestIds: [],
  withFile: 0, votes: [], lastAt: NOW, document: null, rewritten: false, waiting: false, answeredSince: false, ...over,
});
const overdue = (over: Partial<ToFixOverdue> = {}): ToFixOverdue => ({
  kind: "overdue", id: "d-1", document, reviewBy: "2026-11-30", people: 0, ...over,
});
const side = (title: string, inDraft = false) => ({
  document: { ...document, id: title, title, inDraft }, effectiveDate: null, section: "S", text: "t", start: 0, end: 1,
});
const conflict = (over: Partial<ToFixConflict> = {}): ToFixConflict => ({
  kind: "conflict", id: "cf-1", difference: "Laptops after 3 or 4 years", a: side("IT Handbook"), b: side("Budget"), people: 0, foundAt: NOW, ...over,
});
const map = (item: ToFixQuestion | ToFixOverdue | ToFixConflict) => {
  const view = mapToFix({ generatedAt: NOW, items: [item], draftOpen: false, canAct: true, check: null });
  return [...view.rows, ...view.waiting][0];
};

describe("mapToFix", () => {
  it.each([
    [question(), "No answer", "1 person · today"],
    [question({ people: 6, noAnswer: 6, requestIds: ["a", "b"], lastAt: NOW - DAY }), "No answer", "6 people · 2 requests · yesterday"],
    // Yesterday by the calendar, not by the hour.
    [question({ lastAt: Date.UTC(2026, 11, 22, 23) }), "No answer", "1 person · yesterday"],
    [question({ people: 4, noAnswer: 0, votes: [{ reason: null, people: 3 }, { reason: "outdated", people: 1 }], document }), "Marked outdated", "4 people · Travel Policy · today"],
    [question({ noAnswer: 0, votes: [{ reason: null, people: 1 }] }), "Voted down", "1 person · today"],
    [question({ people: 2, votes: [{ reason: "wrong", people: 1 }] }), "No answer", "2 people · today"],
    [question({ people: 3, votes: [{ reason: "wrong", people: 2 }], lastAt: NOW - 5 * DAY }), "Marked wrong", "3 people · 5 days ago"],
    [question({ withFile: 1 }), "No answer", "1 person · asked about a file of their own · today"],
    [question({ people: 3, noAnswer: 3, withFile: 2 }), "No answer", "3 people · 2 asked about a file of their own · today"],
    [overdue(), "Review overdue", "Review by 30 Nov 2026"],
    [conflict(), "Documents disagree", "IT Handbook and Budget"],
    [conflict({ people: 1 }), "Documents disagree", "IT Handbook and Budget · cited to 1 person"],
    [overdue({ people: 12 }), "Review overdue", "Review by 30 Nov 2026 · cited to 12 people"],
    [overdue({ document: { ...document, synced: true } }), "Review overdue", "Review by 30 Nov 2026 · change it at its source, then sync"],
  ])("%#: says what's wrong and who it affects", (item, problem, meta) => {
    expect(map(item)).toMatchObject({ problem, meta });
  });

  it("suggests a fix only for a bad answer whose document this admin can see, unless more people got no answer", () => {
    const bad = { noAnswer: 0, votes: [{ reason: "wrong" as const, people: 1 }] };
    expect(map(question({ ...bad, document }))).toMatchObject({ step: "fix", document: { id: "d-1", title: "Travel Policy" } });
    expect(map(question({ ...bad, document: { ...document, inDraft: true }, rewritten: true }))).toMatchObject({ step: "fixed" });
    // New dates or readers aren't a fix.
    expect(map(question({ ...bad, document: { ...document, inDraft: true } }))).toMatchObject({ step: "fix" });
    expect(map(question(bad))).toMatchObject({ step: "answer", document: null });
    expect(map(question({ ...bad, noAnswer: 1, document }))).toMatchObject({ step: "answer", document: { id: "d-1" } });
  });

  it("offers Still correct only for a document whose dates can be changed here", () => {
    expect(map(overdue())).toMatchObject({ canConfirm: true });
    expect(map(overdue({ document: { ...document, synced: true } }))).toMatchObject({ canConfirm: false });
  });

  it("keeps what waits in the draft apart", () => {
    const view = mapToFix({
      generatedAt: NOW,
      items: [question(), question({ id: "q-2", waiting: true }), overdue({ document: { ...document, inDraft: true } }), conflict({ b: side("Budget", true) })],
      draftOpen: true,
      canAct: false,
      check: null,
    });
    expect(view.rows.map((row) => row.id)).toEqual(["q-1"]);
    expect(view.waiting.map((row) => row.id)).toEqual(["q-2", "d-1", "cf-1"]);
    expect(view).toMatchObject({ draftOpen: true, canAct: false });
  });
});

describe("mapCheck", () => {
  it.each([
    [null, false, null],
    [{ status: "running", at: NOW, partial: false }, true, "This takes a few minutes"],
    [{ status: "done", at: NOW - DAY, partial: false }, false, "Checked yesterday"],
    [{ status: "done", at: NOW, partial: true }, false, "Checked today · some passages couldn't be compared"],
    [{ status: "failed", at: NOW, partial: false }, false, "The last check didn't finish"],
  ] as const)("%o", (check, running, label) => {
    expect(mapCheck(check, NOW)).toEqual({ running, label });
  });
});
