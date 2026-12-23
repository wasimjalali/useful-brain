import { describe, expect, it } from "vitest";

import type { ConflictDocument } from "../../src/lib/conflicts/types";
import { scoreFlags, type FlagSide } from "./score";
import type { LabelledPair } from "./sets";

const documents: ConflictDocument[] = ["one", "two"].map((documentId) => ({
  documentId,
  title: documentId,
  effectiveDate: null,
  body: "Alpha rule here. Beta rule here. Gamma rule here.",
}));
const pair = (id: string, label: "conflict" | "clear", kind: string, a: string, b: string): LabelledPair => ({
  id,
  label,
  kind,
  a: { document_id: "one", quote: a },
  b: { document_id: "two", quote: b },
});
const pairs = [
  pair("c1", "conflict", "numerical", "Alpha rule here.", "Alpha rule here."),
  pair("c2", "conflict", "deadline", "Gamma rule here.", "Gamma rule here."),
  pair("n1", "clear", "other_office", "Beta rule here.", "Beta rule here."),
];
const at = (documentId: string, start: number, end: number, chunk: [number, number] = [start, end]): FlagSide => ({
  documentId,
  chunk,
  quote: [start, end],
});

describe("scoreFlags", () => {
  it("counts a labelled conflict once, in either order, by quote overlap or by its chunk", () => {
    const score = scoreFlags(
      [
        { a: at("one", 0, 5), b: at("two", 6, 10) },
        { a: at("two", 17, 21, [0, 32]), b: at("one", 0, 16) },
      ],
      pairs,
      documents,
    );
    expect(score).toMatchObject({ found: ["c1"], missed: ["c2"], repeats: 1, falsePositives: 0, precision: 1, recall: 0.5 });
  });

  it("counts near misses and unlabelled pairs as false positives by kind", () => {
    const score = scoreFlags(
      [
        { a: at("one", 0, 5), b: at("two", 0, 5) },
        { a: at("one", 17, 21), b: at("two", 17, 21) },
        { a: at("one", 0, 5), b: at("two", 17, 21) },
      ],
      pairs,
      documents,
    );
    expect(score.falsePositivesByKind).toEqual({ other_office: 1, unlabelled: 1 });
    expect(score.precision).toBeCloseTo(1 / 3);
  });

  it("has no precision without a flag", () => {
    expect(scoreFlags([], pairs, documents)).toMatchObject({ precision: null, recall: 0 });
  });
});
