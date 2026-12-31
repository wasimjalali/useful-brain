import { describe, expect, it } from "vitest";

import { seededRandom } from "../../test/seeded-random";
import {
  MAX_EARLY_PARAGRAPHS,
  MAX_PARAGRAPH_CHARS,
  MAX_TURN_EVENTS,
  MAX_SOURCE_TITLE_CHARS,
  MAX_SOURCE_TITLES,
  isTerminalTurnEvent,
  parseTurnEvent,
  parseTurnEventStep,
  sourceTitle,
  turnChannelName,
} from "./turn-events";

describe("turn event steps", () => {
  it("accepts each closed shape exactly", () => {
    const valid = [
      { kind: "started" },
      { kind: "started", conversationId: "conv-1" },
      { kind: "file" },
      { kind: "searching", documents: 42 },
      { kind: "sources", count: 6, titles: ["Support SLA Policy", "Parental Leave Policy"] },
      { kind: "sources", count: 0, titles: [] },
      { kind: "reading", passages: 8 },
      { kind: "writing" },
      { kind: "checking" },
      { kind: "done" },
      { kind: "failed" },
      { kind: "cancelled" },
    ];
    for (const step of valid) {
      expect(parseTurnEventStep(step)).toEqual(step);
    }
  });

  it("refuses anything outside the union instead of repairing it", () => {
    const invalid: unknown[] = [
      null,
      "done",
      [],
      { kind: "token", text: "Leave accrues" },
      { kind: "writing", text: "a draft" },
      { kind: "done", answer: "x" },
      { kind: "file", name: "contract.pdf" },
      { kind: "searching", documents: -1 },
      { kind: "searching", documents: 1.5 },
      { kind: "searching", documents: "7" },
      { kind: "searching" },
      { kind: "reading", passages: 100_001 },
      { kind: "sources", count: 1, titles: ["a", "b"] },
      { kind: "sources", count: 20, titles: Array.from({ length: MAX_SOURCE_TITLES + 1 }, (_, i) => `T${i}`) },
      { kind: "sources", count: 1, titles: [""] },
      { kind: "sources", count: 1, titles: ["two\nlines"] },
      { kind: "sources", count: 1, titles: [" padded"] },
      { kind: "sources", count: 1, titles: ["x".repeat(MAX_SOURCE_TITLE_CHARS + 1)] },
      { kind: "sources", count: 1, titles: [7] },
      { kind: "sources", count: 1, titles: ["A"], text: "passage" },
      { kind: "started", conversationId: "has space" },
      { kind: "started", conversationId: 7 },
    ];
    for (const step of invalid) {
      expect(parseTurnEventStep(step)).toBeNull();
    }
  });

  it("property: a random record parses only to one of the closed shapes, with nothing extra", () => {
    const kinds = ["started", "file", "searching", "sources", "reading", "writing", "checking", "done", "failed", "cancelled", "token", "answer"];
    const values: unknown[] = [0, 1, 42, -3, 2.5, 100_000, 100_001, "", "x", "Leave policy", null, [], ["A"], ["A", "B"], {}, true];
    const fields = ["documents", "passages", "count", "titles", "conversationId", "text", "question", "content"];
    const allowed: Record<string, string[]> = {
      started: ["kind", "conversationId"],
      file: ["kind"],
      searching: ["kind", "documents"],
      sources: ["kind", "count", "titles"],
      reading: ["kind", "passages"],
      writing: ["kind"],
      checking: ["kind"],
      done: ["kind"],
      failed: ["kind"],
      cancelled: ["kind"],
    };
    for (let seed = 1; seed <= 3000; seed += 1) {
      const random = seededRandom(seed);
      const candidate: Record<string, unknown> = { kind: random.pick(kinds) };
      for (const field of fields) {
        if (random.chance(0.3)) candidate[field] = random.pick(values);
      }
      const parsed = parseTurnEventStep(candidate);
      if (!parsed) continue;
      expect(Object.keys(parsed).every((key) => allowed[parsed.kind].includes(key))).toBe(true);
      expect(JSON.stringify(parsed)).not.toMatch(/"(text|question|content)"/);
    }
  });

  it("cleans a title for display and keeps it within the cap", () => {
    expect(sourceTitle("  Support\tSLA\n Policy ")).toBe("Support SLA Policy");
    const long = sourceTitle("y".repeat(500));
    expect(long).toHaveLength(MAX_SOURCE_TITLE_CHARS);
    expect(parseTurnEventStep({ kind: "sources", count: 1, titles: [long] })).not.toBeNull();
  });
});

describe("published turn events", () => {
  it("need a positive seq and a time", () => {
    expect(parseTurnEvent({ kind: "writing", seq: 3, at: 1000 })).toEqual({ kind: "writing", seq: 3, at: 1000 });
    expect(parseTurnEvent({ kind: "writing", seq: 0, at: 1000 })).toBeNull();
    expect(parseTurnEvent({ kind: "writing", seq: 2 })).toBeNull();
    expect(parseTurnEvent({ kind: "writing", seq: 1.5, at: 1 })).toBeNull();
  });

  it("mark only done, failed and cancelled as terminal", () => {
    expect(["done", "failed", "cancelled"].every((kind) => isTerminalTurnEvent({ kind } as never))).toBe(true);
    expect(["started", "file", "searching", "sources", "reading", "writing", "checking"].some((kind) => isTerminalTurnEvent({ kind } as never))).toBe(false);
  });

  it("name a channel by asker and request", () => {
    expect(turnChannelName("member-maya", "req-1")).toBe("turn:member-maya:req-1");
    expect(turnChannelName("member-maya", "req-1")).not.toBe(turnChannelName("member-priya", "req-1"));
  });
});

describe("a paragraph step", () => {
  const good = { kind: "paragraph", index: 0, text: "Leave lasts sixteen weeks.", citations: ["[1]", "[12]"] };

  it("carries a cited paragraph and nothing else", () => {
    expect(parseTurnEventStep(good)).toEqual(good);
    expect(parseTurnEvent({ ...good, seq: 4, at: 1 })).toEqual({ ...good, seq: 4, at: 1 });
    for (const bad of [
      { ...good, citations: [] },
      { ...good, citations: ["1"] },
      { ...good, citations: "[1]" },
      { ...good, text: "  " },
      { ...good, text: "a".repeat(MAX_PARAGRAPH_CHARS + 1) },
      { ...good, index: -1 },
      { ...good, index: MAX_EARLY_PARAGRAPHS },
      { ...good, passage: "the whole chunk" },
    ]) {
      expect(parseTurnEventStep(bad)).toBeNull();
    }
  });

  it("leaves room for every other step of a turn, its end included", () => {
    expect(MAX_EARLY_PARAGRAPHS).toBeLessThanOrEqual(MAX_TURN_EVENTS / 2);
  });
});
