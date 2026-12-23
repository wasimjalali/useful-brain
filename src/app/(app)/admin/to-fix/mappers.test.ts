import { describe, expect, it } from "vitest";

import type { ToFixOverdue, ToFixQuestion } from "@/lib/contracts/to-fix";

import { mapToFix } from "./mappers";

const NOW = Date.UTC(2026, 11, 23, 9);
const DAY = 86_400_000;
const document = { id: "d-1", title: "Travel Policy", fileName: "travel.md", synced: false, inDraft: false };
const question = (over: Partial<ToFixQuestion> = {}): ToFixQuestion => ({
  kind: "question", id: "q-1", wordings: ["Is there parking?"], askedAfter: [], people: 1, noAnswer: 1, requestIds: [],
  votes: [], lastAt: NOW, document: null, waiting: false, ...over,
});
const overdue = (over: Partial<ToFixOverdue> = {}): ToFixOverdue => ({
  kind: "overdue", id: "d-1", document, reviewBy: "2026-11-30", people: 0, ...over,
});
const map = (item: ToFixQuestion | ToFixOverdue) => {
  const view = mapToFix({ generatedAt: NOW, items: [item], draftOpen: false, canAct: true });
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
    [overdue(), "Review overdue", "Review by 30 Nov 2026"],
    [overdue({ people: 12 }), "Review overdue", "Review by 30 Nov 2026 · cited to 12 people"],
  ])("%#: says what's wrong and who it affects", (item, problem, meta) => {
    expect(map(item)).toMatchObject({ problem, meta });
  });

  it("suggests a fix only for a bad answer whose document this admin can see, unless more people got no answer", () => {
    const bad = { noAnswer: 0, votes: [{ reason: "wrong" as const, people: 1 }] };
    expect(map(question({ ...bad, document }))).toMatchObject({ step: "fix", document: { id: "d-1", title: "Travel Policy" } });
    expect(map(question(bad))).toMatchObject({ step: "answer", document: null });
    expect(map(question({ ...bad, noAnswer: 1, document }))).toMatchObject({ step: "answer", document: { id: "d-1" } });
  });

  it("keeps what waits in the draft apart", () => {
    const view = mapToFix({
      generatedAt: NOW,
      items: [question(), question({ id: "q-2", waiting: true }), overdue({ document: { ...document, inDraft: true } })],
      draftOpen: true,
      canAct: false,
    });
    expect(view.rows.map((row) => row.id)).toEqual(["q-1"]);
    expect(view.waiting.map((row) => row.id)).toEqual(["q-2", "d-1"]);
    expect(view).toMatchObject({ draftOpen: true, canAct: false });
  });
});
