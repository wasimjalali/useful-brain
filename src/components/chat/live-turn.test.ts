import { describe, expect, it } from "vitest";

import type { TurnEvent, TurnEventStep } from "@/lib/cf/turn-events";
import { seededRandom } from "@/test/seeded-random";

import { applyPolledProgress, applyTurnEvent, EMPTY_LIVE_TURN, statusWords, type LiveTurn } from "./live-turn";

function fold(steps: TurnEventStep[]): LiveTurn {
  return steps.reduce<LiveTurn>(
    (live, step, index) => applyTurnEvent(live, { ...step, seq: index + 1, at: 1000 + index } as TurnEvent),
    EMPTY_LIVE_TURN,
  );
}

describe("the status line rule", () => {
  it("says nothing before the server takes the send, then the newest step's words", () => {
    expect(statusWords(null)).toBeNull();
    expect(statusWords(EMPTY_LIVE_TURN)).toBeNull();
    const cases: Array<[TurnEventStep[], string]> = [
      [[{ kind: "started" }], "Starting"],
      [[{ kind: "started" }, { kind: "searching", documents: 42 }], "Searching 42 documents"],
      [[{ kind: "started" }, { kind: "file" }], "Reading your file"],
      [[{ kind: "file" }, { kind: "searching", documents: 42 }], "Searching 42 documents"],
      [[{ kind: "searching", documents: 1 }], "Searching 1 document"],
      [[{ kind: "searching", documents: 42 }, { kind: "sources", count: 6, titles: ["A"] }], "Found 6 sources"],
      [[{ kind: "sources", count: 1, titles: ["A"] }], "Found 1 source"],
      [[{ kind: "sources", count: 0, titles: [] }], "No sources found"],
      [[{ kind: "sources", count: 6, titles: ["A"] }, { kind: "reading", passages: 8 }], "Reading 8 passages"],
      [[{ kind: "reading", passages: 8 }, { kind: "writing" }], "Writing"],
      [[{ kind: "writing" }, { kind: "checking" }], "Checking citations"],
    ];
    for (const [steps, words] of cases) {
      expect(statusWords(fold(steps))).toBe(words);
    }
  });

  it("goes quiet once the turn ends: the answer takes the line's place", () => {
    for (const end of ["done", "failed", "cancelled"] as const) {
      expect(statusWords(fold([{ kind: "writing" }, { kind: end }]))).toBeNull();
    }
  });

  it("keeps the sources found while later steps show", () => {
    const live = fold([
      { kind: "sources", count: 2, titles: ["Support SLA Policy", "Leave Policy"] },
      { kind: "reading", passages: 5 },
      { kind: "writing" },
    ]);
    expect(live.sources).toEqual({ count: 2, titles: ["Support SLA Policy", "Leave Policy"] });
  });

  it("property: a replayed or reordered stream folds to the same line as the stream in order", () => {
    const pool: TurnEventStep[] = [
      { kind: "started" },
      { kind: "searching", documents: 9 },
      { kind: "sources", count: 3, titles: ["A", "B"] },
      { kind: "reading", passages: 4 },
      { kind: "writing" },
      { kind: "checking" },
    ];
    for (let seed = 1; seed <= 500; seed += 1) {
      const random = seededRandom(seed);
      const length = random.int(1, 8);
      const events: TurnEvent[] = Array.from({ length }, (_, index) => ({ ...random.pick(pool), seq: index + 1, at: index }) as TurnEvent);
      if (random.chance(0.3)) events.push({ kind: "done", seq: length + 1, at: length });
      const inOrder = events.reduce(applyTurnEvent, EMPTY_LIVE_TURN);
      // A reconnect replays from an earlier seq: duplicates arrive after the originals.
      const replayed = [...events, ...events.slice(random.int(0, events.length - 1))].reduce(applyTurnEvent, EMPTY_LIVE_TURN);
      expect(replayed).toEqual(inOrder);
    }
  });
});

describe("the polled fallback", () => {
  it("maps the poll's stages and moves only forward", () => {
    let live = applyPolledProgress(EMPTY_LIVE_TURN, { stage: "searching", readableDocuments: 12 });
    expect(statusWords(live)).toBe("Searching 12 documents");
    live = applyPolledProgress(live, { stage: "reading", passages: 6 });
    expect(statusWords(live)).toBe("Reading 6 passages");
    live = applyPolledProgress(live, { stage: "searching", readableDocuments: 12 });
    expect(statusWords(live)).toBe("Reading 6 passages");
    live = applyPolledProgress(live, { stage: "writing" });
    expect(statusWords(live)).toBe("Writing");
    expect(applyPolledProgress(live, { stage: "done" }).end).toBe("done");
    expect(applyPolledProgress(live, { stage: "failed", errorCode: "CANCELLED" }).end).toBe("cancelled");
    expect(applyPolledProgress(live, { stage: "failed", errorCode: "INTERNAL_ERROR" }).end).toBe("failed");
  });

  it("ignores anything that isn't progress", () => {
    for (const body of [null, "x", { stage: "token", text: "words" }, { stage: "reading", passages: -1 }]) {
      expect(applyPolledProgress(EMPTY_LIVE_TURN, body)).toBe(EMPTY_LIVE_TURN);
    }
  });
});

describe("early paragraphs", () => {
  it("holds back a spreadsheet row, and what follows it, for the whole answer", () => {
    const row = { kind: "paragraph" as const, index: 0, text: "office: Dublin; headcount: 70 [1]", citations: ["[1]"] };
    const after = { kind: "paragraph" as const, index: 1, text: "After.", citations: ["[1]"] };
    expect(fold([{ kind: "writing" }, row, after]).paragraphs).toEqual([]);
  });

  const paragraph = (index: number) => ({ kind: "paragraph" as const, index, text: `Paragraph ${index}.`, citations: ["[1]"] });

  it("join in order without moving the status line; one that got lost holds back the rest", () => {
    const live = fold([{ kind: "writing" }, paragraph(0), paragraph(1), paragraph(3)]);
    expect(live.paragraphs.map(({ text }) => text)).toEqual(["Paragraph 0.", "Paragraph 1."]);
    expect(statusWords(live)).toBe("Writing");
  });
});
